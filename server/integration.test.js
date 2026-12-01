import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { WebSocket } from 'ws'

test('Room adapter: HTTP invitation, six concurrent sockets, chat, revoke', { timeout: 20000 }, async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'miku-protocol-'))
  const secret = 'test-secret-used-only-by-integration-test'
  const external = process.env.TEST_ROOM_API
  const child = external ? null : spawn(process.execPath, ['server/index.js'], { env: { ...process.env, PORT: '0', HOST: '127.0.0.1', ROOM_STATE_FILE: path.join(dir, 'room.json'), ADMIN_SECRET: secret }, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = '', stderr = ''
  child?.stderr.on('data', data => { stderr += data })
  const sockets = []
  try {
    const port = external ? null : await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Server startup timeout: ' + stderr)), 5000)
      child.once('exit', code => { clearTimeout(timer); reject(new Error(`Server exited ${code}: ${stderr}`)) })
      child.stdout.on('data', data => { output += data; const match = output.match(/port: (\d+)/); if (match) { clearTimeout(timer); resolve(Number(match[1])) } })
    })
    const origin = external || `http://127.0.0.1:${port}`
    async function post(url, body) {
      const response = await fetch(origin + url, { method: 'POST', headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      assert.equal(response.status, 200)
      return response.json()
    }
    const invite = await post('/api/admin/invites', {})
    const sessions = await Promise.all(Array.from({ length: 7 }, (_, i) => post('/api/session', { invite: invite.token, nickname: `测试${i}` })))
    const results = await Promise.all(sessions.map(session => new Promise((resolve, reject) => {
      const ws = new WebSocket(origin.replace('http:', 'ws:') + '/api/room/ws')
      sockets.push(ws)
      ws.on('error', reject)
      ws.on('open', () => ws.send(JSON.stringify({ type: 'auth', token: session.token })))
      ws.on('message', raw => { const message = JSON.parse(raw); if (['welcome', 'error'].includes(message.type)) resolve({ ws, message }) })
    })))
    const admitted = results.filter(r => r.message.type === 'welcome')
    assert.equal(admitted.length, 6)
    assert.equal(results.find(r => r.message.type === 'error').message.code, 'ROOM_FULL')
    const received = new Promise(resolve => admitted[1].ws.on('message', raw => { const data = JSON.parse(raw); if (data.type === 'chat') resolve(data.message) }))
    admitted[0].ws.send(JSON.stringify({ type: 'chat', text: '协议测试' }))
    assert.equal((await received).text, '协议测试')
    const closed = Promise.all(admitted.map(({ ws }) => new Promise(resolve => ws.once('close', resolve))))
    await post('/api/admin/revoke', { id: invite.id })
    await closed
    assert.ok(admitted.every(({ ws }) => ws.readyState === WebSocket.CLOSED))
  } finally {
    for (const ws of sockets) ws.terminate()
    child?.kill()
  }
})
