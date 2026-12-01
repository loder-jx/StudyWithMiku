import { emptyState, cleanState, createInvite, createSession, sessionFor, join, disconnect, message, turnCredentials, requireValue } from './room.js'

export class RoomService {
  constructor(env, storage, sockets) {
    this.env = env; this.storage = storage; this.sockets = sockets; this.queue = Promise.resolve()
  }
  run(fn) {
    const next = this.queue.then(async () => {
      const state = structuredClone(await this.storage.load() || emptyState())
      cleanState(state)
      this.effects = []
      try {
        const result = await fn(state)
        await this.storage.save(state)
        for (const effect of this.effects) effect()
        return result
      } finally { this.effects = null }
    })
    this.queue = next.catch(() => {})
    return next
  }
  broadcast(data) { for (const ws of this.sockets()) if (ws.meta.id) this.send(ws, data) }
  send(ws, data) {
    const text = JSON.stringify(data)
    const deliver = () => { try { ws.send(text) } catch { /* close event releases the seat */ } }
    if (this.effects) this.effects.push(deliver)
    else deliver()
  }
  async http(request) {
    return this.run(async state => {
      if (!this.httpWindow || Date.now() - this.httpWindow > 60000) { this.httpWindow = Date.now(); this.httpCount = 0 }
      requireValue(++this.httpCount <= 300, 'RATE_LIMIT', 429)
      const path = new URL(request.url).pathname
      const bearer = request.headers.get('authorization')?.replace(/^Bearer /, '')
      if (path === '/api/health' && request.method === 'GET') return { ok: true }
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
      if (path === '/api/admin/invites' || path === '/api/admin/revoke') {
        requireValue(this.env.ADMIN_SECRET?.length >= 32 && bearer === this.env.ADMIN_SECRET, 'UNAUTHORIZED', 401)
        if (path.endsWith('/invites')) return createInvite(state, body.hours)
        requireValue(typeof body.id === 'string' && /^[a-f0-9]{64}$/.test(body.id), 'INVALID_INVITE_ID')
        delete state.invites[body.id]
        for (const [hash, session] of Object.entries(state.sessions)) if (session.invite === body.id) {
          delete state.sessions[hash]; disconnect(state, session.id, true)
          for (const ws of this.sockets()) if (ws.meta.id === session.id) ws.close(4001, 'Invite revoked')
        }
        this.broadcast({ type: 'members', members: Object.values(state.members) })
        return { ok: true }
      }
      if (path === '/api/session') return createSession(state, body)
      if (path === '/api/rtc/credentials') {
        const session = await sessionFor(state, bearer)
        requireValue(state.members[session.id], 'NOT_JOINED', 403)
        return turnCredentials(this.env, session.id)
      }
      requireValue(false, 'NOT_FOUND', 404)
    })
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
          for (const old of this.sockets()) if (old !== ws && old.meta.id === session.id) { old.meta = { replaced: true }; old.close(4002, 'Session replaced') }
          Object.assign(meta, { id: session.id, exp: session.exp, invite: session.invite })
          ws.meta = meta
          this.send(ws, { type: 'welcome', id: session.id, members: Object.values(state.members), chat: state.chat })
          this.broadcast({ type: 'members', members: Object.values(state.members) })
          return
        }
        requireValue(meta.exp > now && state.invites[meta.invite]?.exp > now, 'SESSION_EXPIRED', 401)
        ws.meta = meta
        if (data.type === 'ping') { this.send(ws, { type: 'pong' }); return }
        if (data.type === 'leave') {
          disconnect(state, meta.id, true); ws.meta = {}; ws.close(1000, 'Left')
          this.broadcast({ type: 'members', members: Object.values(state.members) }); return
        }
        const result = message(state, meta.id, data)
        if (result.broadcast) this.broadcast(result.broadcast)
        else for (const target of this.sockets()) if (target.meta.id === result.to) this.send(target, result.payload)
      })
    } catch (error) {
      try { ws.send(JSON.stringify({ type: 'error', code: error.status ? error.message : 'INVALID_MESSAGE' })) } catch { /* disconnected */ }
      if (!error.status) ws.close(1011, 'Service unavailable')
      else if (!ws.meta.id || error.status === 401 || error.status === 429) ws.close(4001, 'Rejected')
    }
  }
  async close(ws) {
    return this.run(state => {
      if (ws.meta.id && !this.sockets().some(other => other !== ws && other.meta.id === ws.meta.id)) disconnect(state, ws.meta.id)
      this.broadcast({ type: 'members', members: Object.values(state.members) })
    })
  }
  async sweep() {
    return this.run(state => {
      for (const member of Object.values(state.members)) if (!member.until && !this.sockets().some(ws => ws.meta.id === member.id)) disconnect(state, member.id)
      for (const ws of this.sockets()) if ((!ws.meta.id && ws.meta.opened < Date.now() - 10000) || ws.meta.exp <= Date.now()) ws.close(4001, 'Expired')
      this.broadcast({ type: 'members', members: Object.values(state.members) })
    })
  }
}

export function allowedOrigin(request, env) {
  const origin = request.headers.get('origin')
  return !origin || (env.ALLOWED_ORIGINS || '').split(',').map(x => x.trim()).includes(origin)
}
export function jsonResponse(body, status = 200, origin = '') {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': origin, Vary: 'Origin', 'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' } })
}
