import { RoomService, allowedOrigin, jsonResponse } from '../server/service.js'
import { validRoomNumber } from '../server/directory.js'

export class StudyRoom {
  constructor(ctx, env) {
    this.ctx = ctx
    this.wrappers = new WeakMap()
    // Separate SQLite rows avoid Durable Object KV's per-value size limit as rooms grow.
    // The existing binding already uses SQLite; no new binding or migration tag is needed.
    ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS room_states (number TEXT PRIMARY KEY, payload TEXT NOT NULL)')
    let migrateLegacy = false
    this.service = new RoomService(env, {
      load: async () => {
        const rows = [...ctx.storage.sql.exec('SELECT number, payload FROM room_states')]
        if (!rows.length) {
          const legacy = await ctx.storage.get('room')
          migrateLegacy = !!legacy
          return legacy
        }
        const root = JSON.parse(rows.find(row => row.number === 'friends').payload)
        root.rooms = Object.fromEntries(rows.filter(row => row.number !== 'friends').map(row => [row.number, JSON.parse(row.payload)]))
        return root
      },
      save: async state => {
        const { rooms = {}, ...legacy } = state
        ctx.storage.transactionSync(() => {
          for (const row of [...ctx.storage.sql.exec('SELECT number FROM room_states')]) {
            if (row.number !== 'friends' && !rooms[row.number]) ctx.storage.sql.exec('DELETE FROM room_states WHERE number = ?', row.number)
          }
          for (const [number, room] of [['friends', legacy], ...Object.entries(rooms)]) {
            ctx.storage.sql.exec('INSERT INTO room_states (number, payload) VALUES (?, ?) ON CONFLICT(number) DO UPDATE SET payload = excluded.payload WHERE payload != excluded.payload', number, JSON.stringify(room))
          }
        })
        if (migrateLegacy) { await ctx.storage.delete('room'); migrateLegacy = false }
        if (!await ctx.storage.getAlarm()) await ctx.storage.setAlarm(Date.now() + 60000)
      },
    }, () => ctx.getWebSockets().filter(ws => ws.readyState === 1).map(ws => this.wrap(ws)))
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
  }
  wrap(ws) {
    if (!this.wrappers.has(ws)) this.wrappers.set(ws, {
      get meta() { return ws.deserializeAttachment() || {} },
      set meta(value) { ws.serializeAttachment(value) },
      send: value => ws.send(value), close: (code, reason) => ws.close(code, reason),
    })
    return this.wrappers.get(ws)
  }
  async fetch(request) {
    if (new URL(request.url).pathname === '/api/room/ws') {
      if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response('WebSocket required', { status: 426 })
      const roomNumber = new URL(request.url).searchParams.get('room') || 'friends'
      if (roomNumber !== 'friends' && !validRoomNumber(roomNumber)) return new Response('Invalid room number', { status: 400 })
      if (this.ctx.getWebSockets().filter(ws => (ws.deserializeAttachment()?.roomNumber || 'friends') === roomNumber).length >= 24 || this.ctx.getWebSockets().length >= 2400) return new Response('Busy', { status: 429 })
      const [client, server] = Object.values(new WebSocketPair())
      this.ctx.acceptWebSocket(server)
      server.serializeAttachment({ opened: Date.now(), roomNumber })
      await this.ctx.storage.setAlarm(Date.now() + 10000)
      return new Response(null, { status: 101, webSocket: client })
    }
    try { return jsonResponse(await this.service.http(request), 200, request.headers.get('origin') || '') }
    catch (e) { return jsonResponse({ error: e.status ? e.message : 'INTERNAL_ERROR' }, e.status || 500, request.headers.get('origin') || '') }
  }
  webSocketMessage(ws, message) { return this.service.receive(this.wrap(ws), message) }
  webSocketClose(ws) { return this.service.close(this.wrap(ws)) }
  webSocketError(ws) { ws.close(1011, 'Connection error'); return this.webSocketClose(ws) }
  async alarm() { await this.service.sweep() }
}
export default {
  async fetch(request, env) {
    if (!allowedOrigin(request, env)) return jsonResponse({ error: 'ORIGIN_DENIED' }, 403)
    if (request.method === 'OPTIONS') return jsonResponse({}, 200, request.headers.get('origin') || '')
    return env.STUDY_ROOM.get(env.STUDY_ROOM.idFromName('friends')).fetch(request)
  },
}
