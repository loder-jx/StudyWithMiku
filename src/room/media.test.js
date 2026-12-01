import test from 'node:test'
import assert from 'node:assert/strict'
import { iceFor, videoPolicy } from './media.js'
test('video cannot get TURN credentials, including mixed URL arrays', () => {
  const servers = [{ urls: ['stun:stun.example', 'turn:relay.example', 'turns:relay.example'], username: 'u', credential: 'secret' }]
  assert.deepEqual(iceFor('video', servers), [{ urls: ['stun:stun.example'] }])
  assert.deepEqual(iceFor('audio', servers), servers)
})
test('one HD plus four low streams remains below the 4 Mbps sender budget', () => {
  assert.ok(videoPolicy('high').maxBitrate + 4 * videoPolicy('low').maxBitrate <= 4000000)
  assert.equal(videoPolicy('high').maxFramerate, 30)
  assert.equal(videoPolicy('off').active, false)
  assert.equal(videoPolicy('high', 3).active, false)
  assert.ok(videoPolicy('high', 1).maxBitrate < videoPolicy('high').maxBitrate)
})
