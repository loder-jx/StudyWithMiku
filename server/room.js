// Runtime-neutral room logic. Adapters serialize all calls and persist state before replies.
import { CHAT_RETENTION_MS, CHAT_MESSAGE_LIMIT } from '../shared/chatPolicy.js'
export const ROOM_ID = 'friends'
export const MAX_MEMBERS = 6
const DAY = 86400000
export const emptyState = () => ({ invites: {}, sessions: {}, members: {}, chat: [] })
const bytes = new TextEncoder()
export const randomToken = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), n => n.toString(16).padStart(2, '0')).join('')
export async function digest(value) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes.encode(value))), n => n.toString(16).padStart(2, '0')).join('')
}
export class RoomError extends Error {
  constructor(code, status = 400) { super(code); this.status = status }
}
export function requireValue(ok, code, status) { if (!ok) throw new RoomError(code, status) }
export function cleanState(state, now = Date.now()) {
  for (const [id, member] of Object.entries(state.members)) if (member.until && member.until <= now) delete state.members[id]
  for (const [hash, session] of Object.entries(state.sessions)) if (session.exp <= now) delete state.sessions[hash]
  for (const [hash, invite] of Object.entries(state.invites)) if (invite.exp <= now) delete state.invites[hash]
  state.chat = state.chat.filter(m => m.at > now - CHAT_RETENTION_MS).slice(-CHAT_MESSAGE_LIMIT)
}
export function validSession(state, session, now = Date.now()) {
  if (!session || session.exp <= now) return false
  if (state.config) return session.invite === state.config.inviteHash || (!session.invite && state.config.visibility === 'public')
  return state.invites[session.invite]?.exp > now
}
export async function sessionFor(state, token) {
  requireValue(typeof token === 'string' && token.length === 64, 'UNAUTHORIZED', 401)
  const session = state.sessions[await digest(token)]
  requireValue(validSession(state, session), 'SESSION_EXPIRED', 401)
  return session
}
export async function createInvite(state, hours = 168) {
  requireValue(Number.isFinite(hours) && hours >= 1 && hours <= 720, 'INVALID_EXPIRY')
  const token = randomToken(), hash = await digest(token)
  requireValue(Object.keys(state.invites).length < 100, 'INVITE_LIMIT', 429)
  state.invites[hash] = { exp: Date.now() + hours * 3600000 }
  return { token, id: hash, expiresAt: state.invites[hash].exp }
}
export async function createSession(state, { invite, nickname, resume }) {
  requireValue(typeof nickname === 'string' && nickname.trim().length > 0 && nickname.trim().length <= 24, 'INVALID_NICKNAME')
  if (resume) {
    const session = await sessionFor(state, resume)
    session.nickname = nickname.trim()
    return { token: resume, memberId: session.id, expiresAt: session.exp }
  }
  let hash = null
  if (state.config) {
    if (invite) {
      requireValue(typeof invite === 'string' && invite.length === 64, 'INVALID_INVITE', 403)
      hash = await digest(invite)
      requireValue(hash === state.config.inviteHash, 'INVALID_INVITE', 403)
    } else requireValue(state.config.visibility === 'public', 'PRIVATE_ROOM', 403)
  } else {
    requireValue(typeof invite === 'string' && invite.length === 64, 'INVALID_INVITE', 403)
    hash = await digest(invite)
    requireValue(state.invites[hash]?.exp > Date.now(), 'INVALID_INVITE', 403)
  }
  requireValue(Object.keys(state.sessions).length < 100, 'SESSION_LIMIT', 429)
  const token = randomToken(), id = crypto.randomUUID()
  const exp = state.config ? Date.now() + DAY : Math.min(Date.now() + DAY, state.invites[hash].exp)
  state.sessions[await digest(token)] = { id, nickname: nickname.trim(), exp, invite: hash }
  return { token, memberId: id, expiresAt: exp }
}
export function join(state, session) {
  cleanState(state)
  requireValue(state.members[session.id] || Object.keys(state.members).length < MAX_MEMBERS, 'ROOM_FULL', 409)
  const member = state.members[session.id] ||= { id: session.id, mic: false, camera: false, audioOnly: false }
  Object.assign(member, { nickname: session.nickname, until: null })
  return member
}
export function disconnect(state, id, leave = false) {
  if (leave) delete state.members[id]
  else if (state.members[id]) state.members[id].until = Date.now() + 60000
}
export function message(state, memberId, data) {
  requireValue(state.members[memberId], 'NOT_JOINED', 401)
  if (data.type === 'state') {
    const member = state.members[memberId]
    for (const key of ['mic', 'camera', 'audioOnly']) if (typeof data[key] === 'boolean') member[key] = data[key]
    return { broadcast: { type: 'members', members: Object.values(state.members) } }
  }
  if (data.type === 'chat') {
    requireValue(typeof data.text === 'string' && data.text.trim().length > 0 && data.text.length <= 1000, 'INVALID_CHAT')
    const entry = { id: crypto.randomUUID(), memberId, nickname: state.members[memberId].nickname, text: data.text.trim(), at: Date.now() }
    state.chat.push(entry); cleanState(state)
    return { broadcast: { type: 'chat', message: entry } }
  }
  if (data.type === 'signal' || data.type === 'quality') {
    requireValue(typeof data.to === 'string' && data.to !== memberId && state.members[data.to] && !state.members[data.to].until, 'INVALID_TARGET')
    if (data.type === 'signal') {
      requireValue(['audio', 'video'].includes(data.kind), 'INVALID_MEDIA')
      requireValue(data.description || data.candidate, 'INVALID_SIGNAL')
      if (data.description) requireValue(['offer', 'answer'].includes(data.description.type) && typeof data.description.sdp === 'string', 'INVALID_SDP')
      return { to: data.to, payload: { type: 'signal', from: memberId, kind: data.kind, description: data.description, candidate: data.candidate } }
    }
    requireValue(['off', 'low', 'high'].includes(data.level), 'INVALID_QUALITY')
    return { to: data.to, payload: { type: 'quality', from: memberId, level: data.level } }
  }
  throw new RoomError('INVALID_MESSAGE')
}
export async function turnCredentials(env, memberId) {
  const stun = [{ urls: env.STUN_URL || 'stun:stun.cloudflare.com:3478' }]
  if (!env.TURN_SECRET || !env.TURN_URLS || !env.RELAY_STATUS_URL) return { iceServers: stun, relayAvailable: false }
  // Fail closed if the VPS quota agent is unavailable or its status is stale.
  try {
    const response = await fetch(env.RELAY_STATUS_URL, { signal: AbortSignal.timeout(3000), headers: { Authorization: `Bearer ${env.RELAY_STATUS_SECRET}` }, cache: 'no-store' })
    const status = await response.json()
    if (!response.ok || !status.enabled || Math.abs(Date.now() - status.at) > 120000) return { iceServers: stun, relayAvailable: false }
  } catch { return { iceServers: stun, relayAvailable: false } }
  const expiresAt = Date.now() + 3600000
  const username = `${Math.floor(expiresAt / 1000)}:${memberId}`
  const key = await crypto.subtle.importKey('raw', bytes.encode(env.TURN_SECRET), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign'])
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, bytes.encode(username)))
  const credential = btoa(String.fromCharCode(...signature))
  return { iceServers: [...stun, { urls: env.TURN_URLS.split(',').map(v => v.trim()), username, credential }], relayAvailable: true, expiresAt }
}
