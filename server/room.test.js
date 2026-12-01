import test from 'node:test'
import assert from 'node:assert/strict'
import { emptyState, createInvite, createSession, sessionFor, join, disconnect, cleanState, message, turnCredentials } from './room.js'
import { RoomService, allowedOrigin } from './service.js'

async function fixture() {
  const state = emptyState(), invite = await createInvite(state)
  const newSession = async nickname => {
    const response = await createSession(state, { invite: invite.token, nickname })
    return { ...response, session: await sessionFor(state, response.token) }
  }
  return { state, invite, newSession }
}
test('invites are hashed; expiry/revocation also invalidates sessions', async () => {
  const { state, invite, newSession } = await fixture()
  assert.equal(JSON.stringify(state).includes(invite.token), false)
  const session = await newSession('小葱')
  assert.equal((await sessionFor(state, session.token)).nickname, '小葱')
  delete state.invites[invite.id]
  await assert.rejects(sessionFor(state, session.token), /SESSION_EXPIRED/)
  await assert.rejects(createSession(state, { invite: invite.token, nickname: 'a' }), /INVALID_INVITE/)
})
test('six seats, same-session resume, 60-second reserve and explicit leave', async () => {
  const { state, newSession } = await fixture()
  const sessions = await Promise.all(Array.from({ length: 7 }, (_, i) => newSession(`member${i}`)))
  for (const s of sessions.slice(0, 6)) join(state, s.session)
  join(state, sessions[0].session)
  assert.equal(Object.keys(state.members).length, 6)
  assert.throws(() => join(state, sessions[6].session), /ROOM_FULL/)
  disconnect(state, sessions[0].memberId)
  assert.throws(() => join(state, sessions[6].session), /ROOM_FULL/)
  cleanState(state, Date.now() + 61000)
  join(state, sessions[6].session)
  disconnect(state, sessions[1].memberId, true)
  assert.equal(Object.keys(state.members).length, 5)
})
test('signal isolation, server-assigned sender and bounded ephemeral chat', async () => {
  const { state, newSession } = await fixture()
  const a = await newSession('A'), b = await newSession('B')
  join(state, a.session); join(state, b.session)
  assert.throws(() => message(state, a.memberId, { type: 'signal', to: 'outside', kind: 'audio', candidate: {} }), /INVALID_TARGET/)
  const signal = message(state, a.memberId, { type: 'signal', from: 'forged', to: b.memberId, kind: 'audio', candidate: { candidate: 'test' } })
  assert.equal(signal.payload.from, a.memberId)
  assert.throws(() => message(state, a.memberId, { type: 'chat', text: 'a'.repeat(1001) }), /INVALID_CHAT/)
  for (let i = 0; i < 120; i++) message(state, a.memberId, { type: 'chat', text: String(i) })
  assert.equal(state.chat.length, 100)
  cleanState(state, Date.now() + 7 * 86400000 + 1)
  assert.equal(state.chat.length, 0)
})
test('service serializes competing joins and rejects unauthenticated messages', async () => {
  const fixtureData = await fixture()
  let state = fixtureData.state
  const sessions = await Promise.all(Array.from({ length: 7 }, (_, i) => fixtureData.newSession(`m${i}`)))
  const sockets = sessions.map(() => ({ meta: {}, sent: [], send(text) { this.sent.push(JSON.parse(text)) }, close() { this.closed = true } }))
  const service = new RoomService({}, { load: async () => state, save: async value => { state = value } }, () => sockets.filter(s => !s.closed))
  await Promise.all(sockets.map((ws, i) => service.receive(ws, JSON.stringify({ type: 'auth', token: sessions[i].token }))))
  assert.equal(Object.keys(state.members).length, 6)
  assert.equal(sockets.filter(s => s.closed).length, 1)
  const stranger = { meta: {}, send() {}, close() { this.closed = true } }
  await service.receive(stranger, JSON.stringify({ type: 'chat', text: 'bad' }))
  assert.equal(stranger.closed, true)
  assert.equal(state.chat.length, 0)
})
test('TURN fails closed; valid status yields short-lived HMAC credentials', async () => {
  assert.equal((await turnCredentials({}, 'member')).relayAvailable, false)
  const original = globalThis.fetch
  const env = { TURN_SECRET: 'secret', TURN_URLS: 'turn:relay.example:3478', RELAY_STATUS_URL: 'https://status.example', RELAY_STATUS_SECRET: 'status-secret' }
  try {
    globalThis.fetch = async () => Response.json({ enabled: true, at: Date.now() - 180000 })
    assert.equal((await turnCredentials(env, 'member')).relayAvailable, false)
    globalThis.fetch = async () => Response.json({ enabled: true, at: Date.now() })
    const result = await turnCredentials(env, 'member')
    assert.equal(result.relayAvailable, true)
    assert.match(result.iceServers[1].username, /^\d+:member$/)
    assert.ok(result.iceServers[1].credential)
    assert.ok(result.expiresAt <= Date.now() + 3600000)
  } finally { globalThis.fetch = original }
})
test('origins are exact matches', () => {
  const env = { ALLOWED_ORIGINS: 'https://study.example' }
  assert.equal(allowedOrigin(new Request('https://api.example', { headers: { Origin: 'https://study.example' } }), env), true)
  assert.equal(allowedOrigin(new Request('https://api.example', { headers: { Origin: 'https://study.example.evil' } }), env), false)
})
test('failed persistence never acknowledges admission or chat', async () => {
  const { state, newSession } = await fixture()
  const a = await newSession('A')
  const socket = { meta: {}, sent: [], send(text) { this.sent.push(JSON.parse(text)) }, close(code) { this.code = code } }
  const service = new RoomService({}, { load: async () => state, save: async () => { throw new Error('disk full') } }, () => [socket])
  await service.receive(socket, JSON.stringify({ type: 'auth', token: a.token }))
  assert.equal(socket.sent.some(m => m.type === 'welcome'), false)
  assert.equal(socket.code, 1011)
  assert.equal(Object.keys(state.members).length, 0)
})
