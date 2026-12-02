import { digest, emptyState, requireValue } from './room.js'

export const ROOM_IDLE_MS = 7 * 86400000
export const validRoomNumber = value => typeof value === 'string' && /^\d{8}$/.test(value)
export const validSecret = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)

export function roomSummary(state) {
  const { number, name, visibility, createdAt, lastActiveAt } = state.config
  return { number, name, visibility, createdAt, lastActiveAt, expiresAt: lastActiveAt + ROOM_IDLE_MS, memberCount: Object.values(state.members).filter(member => !member.until).length }
}

export async function ownerHash(token) {
  requireValue(validSecret(token), 'INVALID_OWNER', 401)
  return digest(token)
}

export function ownedRoom(root, hash) {
  return Object.values(root.rooms).find(state => state.config.ownerHash === hash)
}

export async function createRoom(root, hash, body) {
  // Retrying a request after a lost response must recover the same room.
  const existing = ownedRoom(root, hash)
  if (existing) return roomSummary(existing)
  requireValue(Object.keys(root.rooms).length < 1000, 'ROOM_LIMIT', 429)
  requireValue(typeof body.name === 'string' && body.name.trim().length > 0 && body.name.trim().length <= 40, 'INVALID_ROOM_NAME')
  requireValue(['public', 'private'].includes(body.visibility), 'INVALID_VISIBILITY')
  requireValue(validSecret(body.invite), 'INVALID_INVITE')
  let number
  do { number = String(10000000 + crypto.getRandomValues(new Uint32Array(1))[0] % 90000000) } while (root.rooms[number])
  const state = emptyState(), now = Date.now()
  state.config = { number, name: body.name.trim(), visibility: body.visibility, ownerHash: hash, inviteHash: await digest(body.invite), createdAt: now, lastActiveAt: now }
  root.rooms[number] = state
  return roomSummary(state)
}
