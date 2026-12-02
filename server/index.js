import http from 'node:http'
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises'
import path from 'node:path'
import { WebSocketServer } from 'ws'
import { RoomService, allowedOrigin, jsonResponse } from './service.js'
import { disconnect } from './room.js'
import { validRoomNumber } from './directory.js'

const env = process.env
const file = path.resolve(env.ROOM_STATE_FILE || './data/room.json')
await mkdir(path.dirname(file), { recursive: true })
let state
try { state = JSON.parse(await readFile(file, 'utf8')) } catch (e) { if (e.code !== 'ENOENT') throw e }
if (state) for (const room of [state, ...Object.values(state.rooms || {})]) for (const id of Object.keys(room.members)) disconnect(room, id)
const sockets = new Set()
const service = new RoomService(env, {
  load: async () => state,
  save: async next => { await writeFile(`${file}.tmp`, JSON.stringify(next), { mode: 0o600 }); await rename(`${file}.tmp`, file); state = next },
}, () => [...sockets].filter(ws => ws.readyState === 1))
const server = http.createServer(async (req, res) => {
  try {
    let size = 0; const chunks = []
    for await (const chunk of req) { size += chunk.length; if (size > 4096) { res.writeHead(413).end(); return } chunks.push(chunk) }
    const request = new Request(`http://localhost${req.url}`, { method: req.method, headers: req.headers, ...(req.method === 'POST' ? { body: Buffer.concat(chunks) } : {}) })
    let response
    if (!allowedOrigin(request, env)) response = jsonResponse({ error: 'ORIGIN_DENIED' }, 403)
    else if (req.method === 'OPTIONS') response = jsonResponse({}, 200, req.headers.origin || '')
    else {
      try { response = jsonResponse(await service.http(request), 200, req.headers.origin || '') }
      catch (e) { response = jsonResponse({ error: e.status ? e.message : 'INTERNAL_ERROR' }, e.status || 500, req.headers.origin || '') }
    }
    res.writeHead(response.status, Object.fromEntries(response.headers)); res.end(await response.text())
  } catch { res.writeHead(400).end() }
})
const wss = new WebSocketServer({ noServer: true, maxPayload: 32768 })
server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url, 'http://localhost'), roomNumber = url.searchParams.get('room') || 'friends'
  if (url.pathname !== '/api/room/ws' || (roomNumber !== 'friends' && !validRoomNumber(roomNumber)) || !allowedOrigin(new Request('http://localhost', { headers: req.headers }), env) || sockets.size >= 2400 || [...sockets].filter(ws => ws.meta.roomNumber === roomNumber).length >= 24) { socket.destroy(); return }
  wss.handleUpgrade(req, socket, head, ws => {
    ws.meta = { opened: Date.now(), roomNumber }; ws.alive = true; sockets.add(ws)
    ws.on('pong', () => { ws.alive = true })
    ws.on('message', (data, binary) => {
      if (binary) { ws.close(1003); return }
      if (data.toString() === 'ping' && ws.meta.id) { ws.send('pong'); return }
      void service.receive(ws, data.toString())
    })
    ws.on('error', () => ws.terminate())
    ws.on('close', () => { sockets.delete(ws); void service.close(ws) })
  })
})
const sweep = setInterval(() => {
  for (const ws of sockets) { if (!ws.alive) ws.terminate(); else { ws.alive = false; ws.ping() } }
  void service.sweep()
}, 10000)
server.listen(Number(env.PORT || 8787), env.HOST || '127.0.0.1', () => console.log('Study room listening on', server.address()))
const stop = () => { clearInterval(sweep); for (const ws of sockets) ws.close(1001); server.close() }
process.on('SIGTERM', stop); process.on('SIGINT', stop)
