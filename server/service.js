import { emptyState, cleanState, createInvite, createSession, sessionFor, validSession, digest, join, disconnect, message, turnCredentials, requireValue } from './room.js'
import { ROOM_IDLE_MS, validRoomNumber, roomSummary, ownerHash, ownedRoom, createRoom, ensurePublicRoom } from './directory.js'

export class RoomService {
  constructor(env, storage, sockets) {
    this.env = env; this.storage = storage; this.sockets = sockets; this.queue = Promise.resolve()
  }
  roomSockets(number = this.roomNumber) { return this.sockets().filter(ws => (ws.meta.roomNumber || 'friends') === number) }
  endRoom(number, code) {
    for (const ws of this.roomSockets(number)) {
      this.send(ws, { type: 'error', code })
      this.effects.push(() => ws.close(4001, code))
    }
  }
  run(fn, number = 'friends') {
    const next = this.queue.then(async () => {
      const root = structuredClone(await this.storage.load() || emptyState())
      root.rooms ||= {}
      ensurePublicRoom(root)
      this.effects = []
      this.roomNumber = number
      cleanState(root)
      const now = Date.now()
      for (const [key, room] of Object.entries(root.rooms)) {
        cleanState(room, now)
        // An authenticated, connected member keeps a room alive, even without chat.
        if (this.roomSockets(key).some(ws => ws.meta.id && validSession(room, room.sessions[ws.meta.sessionHash], now))) room.config.lastActiveAt = now
        // The permanent public room never expires; every other idle room is swept.
        if (!room.config.permanent && room.config.lastActiveAt + ROOM_IDLE_MS <= now) {
          delete root.rooms[key]
          this.endRoom(key, 'ROOM_EXPIRED')
        }
      }
      const cleaned = structuredClone(root), cleanupEffects = [...this.effects]
      try {
        const state = number === null ? root : number === 'friends' ? root : root.rooms[number]
        requireValue(state, 'ROOM_NOT_FOUND', 404)
        const result = await fn(state, root)
        await this.storage.save(root)
        for (const effect of this.effects) { try { effect() } catch { /* socket already closed */ } }
        return result
      } catch (error) {
        await this.storage.save(cleaned)
        for (const effect of cleanupEffects) { try { effect() } catch { /* socket already closed */ } }
        throw error
      } finally { this.effects = null }
    })
    this.queue = next.catch(() => {})
    return next
  }
  broadcast(data) { for (const ws of this.roomSockets()) if (ws.meta.id) this.send(ws, data) }
  send(ws, data) {
    const text = JSON.stringify(data)
    const deliver = () => { try { ws.send(text) } catch { /* close event releases the seat */ } }
    if (this.effects) this.effects.push(deliver)
    else deliver()
  }
  async http(request) {
    const url = new URL(request.url), directory = url.pathname.startsWith('/api/rooms/')
    const number = url.searchParams.get('room') || 'friends'
    requireValue(number === 'friends' || validRoomNumber(number), 'INVALID_ROOM_NUMBER')
    return this.run(async state => {
      if (!this.httpWindow || Date.now() - this.httpWindow > 60000) { this.httpWindow = Date.now(); this.httpCount = 0 }
      requireValue(++this.httpCount <= 300, 'RATE_LIMIT', 429)
      const path = new URL(request.url).pathname
      const bearer = request.headers.get('authorization')?.replace(/^Bearer /, '')
      if (path === '/api/health' && request.method === 'GET') return { ok: true }
      if (path === '/api/rooms/list' && request.method === 'GET') {
        const offset = Math.max(0, Number.parseInt(url.searchParams.get('offset'), 10) || 0)
        // The permanent public room is pinned first so it is always easy to find.
        const rooms = Object.values(state.rooms).filter(room => room.config.visibility === 'public').map(roomSummary).sort((a, b) => Number(b.permanent) - Number(a.permanent) || b.createdAt - a.createdAt || a.number.localeCompare(b.number))
        return { rooms: rooms.slice(offset, offset + 50), nextOffset: offset + 50 < rooms.length ? offset + 50 : null }
      }
      requireValue(request.method === 'POST', 'NOT_FOUND', 404)
      const reader = request.body?.getReader()
      const chunks = []; let length = 0
      if (reader) while (true) {
        const { done, value } = await reader.read()
        if (done) break
        length += value.byteLength
        if (length > 4096) { await reader.cancel(); requireValue(false, 'BODY_TOO_LARGE', 413) }
        chunks.push(value)
      }
      const all = new Uint8Array(length); let offset = 0
      for (const chunk of chunks) { all.set(chunk, offset); offset += chunk.byteLength }
      const text = new TextDecoder().decode(all)
      let body; try { body = JSON.parse(text || '{}') } catch { requireValue(false, 'INVALID_JSON') }
      requireValue(body && typeof body === 'object' && !Array.isArray(body), 'INVALID_JSON')
      if (directory) {
        const hash = await ownerHash(bearer)
        if (path === '/api/rooms/create') return { room: await createRoom(state, hash, body) }
        const room = ownedRoom(state, hash)
        if (path === '/api/rooms/owned') return { room: room ? roomSummary(room) : null }
        requireValue(room && room.config.number === body.number, 'ROOM_NOT_FOUND', 404)
        if (path === '/api/rooms/update') {
          requireValue(['public', 'private'].includes(body.visibility), 'INVALID_VISIBILITY')
          room.config.visibility = body.visibility
          this.roomNumber = room.config.number
          // Public admission is not an invitation: those sessions lose access on privatization.
          for (const [key, session] of Object.entries(room.sessions)) if (!validSession(room, session)) {
            delete room.sessions[key]; disconnect(room, session.id, true)
            for (const ws of this.roomSockets()) if (ws.meta.id === session.id) {
              this.send(ws, { type: 'error', code: 'ROOM_ACCESS_CHANGED' })
              this.effects.push(() => ws.close(4001, 'Room access changed'))
            }
          }
          this.broadcast({ type: 'room', room: roomSummary(room) })
          this.broadcast({ type: 'members', members: Object.values(room.members) })
          return { room: roomSummary(room) }
        }
        if (path === '/api/rooms/destroy') {
          delete state.rooms[room.config.number]
          this.endRoom(room.config.number, 'ROOM_DESTROYED')
          return { ok: true }
        }
        requireValue(false, 'NOT_FOUND', 404)
      }
      if (path === '/api/admin/invites' || path === '/api/admin/revoke') {
        requireValue(number === 'friends', 'NOT_FOUND', 404)
        requireValue(this.env.ADMIN_SECRET?.length >= 32 && bearer === this.env.ADMIN_SECRET, 'UNAUTHORIZED', 401)
        if (path.endsWith('/invites')) return createInvite(state, body.hours)
        requireValue(typeof body.id === 'string' && /^[a-f0-9]{64}$/.test(body.id), 'INVALID_INVITE_ID')
        delete state.invites[body.id]
        for (const [hash, session] of Object.entries(state.sessions)) if (session.invite === body.id) {
          delete state.sessions[hash]; disconnect(state, session.id, true)
          for (const ws of this.roomSockets()) if (ws.meta.id === session.id) this.effects.push(() => ws.close(4001, 'Invite revoked'))
        }
        this.broadcast({ type: 'members', members: Object.values(state.members) })
        return { ok: true }
      }
      if (path === '/api/session') return { ...await createSession(state, body), room: state.config ? roomSummary(state) : null }
      if (path === '/api/rtc/credentials') {
        const session = await sessionFor(state, bearer)
        requireValue(state.members[session.id], 'NOT_JOINED', 403)
        return turnCredentials(this.env, session.id)
      }
      requireValue(false, 'NOT_FOUND', 404)
    }, directory ? null : number)
  }
  async receive(ws, text) {
    try {
      await this.run(async state => {
        requireValue(typeof text === 'string' && new TextEncoder().encode(text).length <= 32768, 'MESSAGE_TOO_LARGE')
        const now = Date.now(), meta = ws.meta
        if (!meta.window || now - meta.window > 10000) { meta.window = now; meta.count = 0 }
        requireValue(++meta.count <= 150, 'RATE_LIMIT', 429)
        let data
        try { data = JSON.parse(text) } catch { requireValue(false, 'INVALID_JSON') }
        requireValue(data && typeof data === 'object' && !Array.isArray(data), 'INVALID_MESSAGE')
        if (!meta.id) {
          requireValue(data.type === 'auth', 'AUTH_REQUIRED', 401)
          const session = await sessionFor(state, data.token)
          join(state, session)
          for (const old of this.roomSockets()) if (old !== ws && old.meta.id === session.id) { old.meta = { replaced: true, roomNumber: meta.roomNumber }; old.close(4002, 'Session replaced') }
          Object.assign(meta, { id: session.id, exp: session.exp, invite: session.invite, sessionHash: await digest(data.token) })
          ws.meta = meta
          if (state.config) state.config.lastActiveAt = now
          this.send(ws, { type: 'welcome', id: session.id, members: Object.values(state.members), chat: state.chat, room: state.config ? roomSummary(state) : null })
          this.broadcast({ type: 'members', members: Object.values(state.members) })
          return
        }
        // WebSockets hibernating across the upgrade may still have the legacy attachment.
        const session = meta.sessionHash ? state.sessions[meta.sessionHash] : !state.config && Object.values(state.sessions).find(value => value.id === meta.id)
        requireValue(validSession(state, session), 'SESSION_EXPIRED', 401)
        if (state.config) state.config.lastActiveAt = now
        ws.meta = meta
        if (data.type === 'ping') { this.send(ws, { type: 'pong' }); return }
        if (data.type === 'leave') {
          disconnect(state, meta.id, true); ws.meta = { roomNumber: meta.roomNumber }; ws.close(1000, 'Left')
          this.broadcast({ type: 'members', members: Object.values(state.members) }); return
        }
        const result = message(state, meta.id, data)
        if (result.broadcast) this.broadcast(result.broadcast)
        else for (const target of this.roomSockets()) if (target.meta.id === result.to) this.send(target, result.payload)
      }, ws.meta.roomNumber || 'friends')
    } catch (error) {
      try { ws.send(JSON.stringify({ type: 'error', code: error.status ? error.message : 'INVALID_MESSAGE' })) } catch { /* disconnected */ }
      if (!error.status) ws.close(1011, 'Service unavailable')
      else if (!ws.meta.id || error.status === 401 || error.status === 429) ws.close(4001, 'Rejected')
    }
  }
  async close(ws) {
    return this.run(root => {
      this.roomNumber = ws.meta.roomNumber || 'friends'
      const state = this.roomNumber === 'friends' ? root : root.rooms[this.roomNumber]
      if (!state) return
      if (ws.meta.id && !this.roomSockets().some(other => other !== ws && other.meta.id === ws.meta.id)) {
        disconnect(state, ws.meta.id)
        if (state.config && validSession(state, state.sessions[ws.meta.sessionHash])) state.config.lastActiveAt = Date.now()
      }
      this.broadcast({ type: 'members', members: Object.values(state.members) })
    }, null)
  }
  async sweep() {
    return this.run(root => {
      for (const [number, state] of [['friends', root], ...Object.entries(root.rooms)]) {
        this.roomNumber = number
        for (const member of Object.values(state.members)) if (!member.until && !this.roomSockets().some(ws => ws.meta.id === member.id)) disconnect(state, member.id)
        for (const ws of this.roomSockets()) if ((!ws.meta.id && ws.meta.opened < Date.now() - 10000) || ws.meta.exp <= Date.now()) this.effects.push(() => ws.close(4001, 'Expired'))
        this.broadcast({ type: 'members', members: Object.values(state.members) })
      }
    }, null)
  }
}

export function allowedOrigin(request, env) {
  const origin = request.headers.get('origin')
  return !origin || (env.ALLOWED_ORIGINS || '').split(',').map(x => x.trim()).includes(origin)
}
export function jsonResponse(body, status = 200, origin = '') {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': origin, Vary: 'Origin', 'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' } })
}
