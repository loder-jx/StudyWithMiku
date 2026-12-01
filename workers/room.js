import { RoomService, allowedOrigin, jsonResponse } from '../server/service.js'

export class StudyRoom {
  constructor(ctx, env) {
    this.ctx = ctx
    this.wrappers = new WeakMap()
    this.service = new RoomService(env, {
      load: () => ctx.storage.get('room'),
      save: async state => {
        await ctx.storage.put('room', state)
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
      if (this.ctx.getWebSockets().length >= 24) return new Response('Busy', { status: 429 })
      const [client, server] = Object.values(new WebSocketPair())
      this.ctx.acceptWebSocket(server)
      server.serializeAttachment({ opened: Date.now() })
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
