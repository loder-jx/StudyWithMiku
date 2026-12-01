import { test, expect } from '@playwright/test'
import { createHash } from 'node:crypto'

async function invite(request) {
  const response = await request.post('http://127.0.0.1:8787/api/admin/invites', {
    headers: { Authorization: 'Bearer test-only-admin-secret-not-for-production-32' }, data: { hours: 1 },
  })
  expect(response.ok()).toBeTruthy()
  return (await response.json()).token
}
async function enter(page, token, name) {
  await page.goto(`/#invite=${token}`)
  await page.getByLabel('你的昵称').fill(name)
  await page.getByRole('button', { name: '进入自习室 →' }).click()
  await expect(page.getByRole('button', { name: '离开', exact: true })).toBeVisible()
  await expect(page).not.toHaveURL(/invite=/)
}
async function revoke(request, token) {
  const response = await request.post('http://127.0.0.1:8787/api/admin/revoke', {
    headers: { Authorization: 'Bearer test-only-admin-secret-not-for-production-32' }, data: { id: createHash('sha256').update(token).digest('hex') },
  })
  expect(response.ok()).toBeTruthy()
}

test('local tools preserve records; initial visit loads no external services or media', async ({ page }) => {
  const requested = []
  page.on('request', req => requested.push(req.url()))
  await page.addInitScript(() => {
    localStorage.setItem('study_todos', JSON.stringify([{ id: 'old', text: '旧的学习计划', completed: false }]))
    localStorage.setItem('study_stats', JSON.stringify({ totalStudyTime: 600, totalPomodoros: 2 }))
  })
  await page.goto('/')
  await expect(page.getByText('旧的学习计划')).toBeVisible()
  await expect(page.getByText('累计 10 分钟 · 2 个番茄')).toBeVisible()
  await page.getByLabel('新待办').fill('新的学习计划')
  await page.getByRole('button', { name: '添加', exact: true }).click()
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('study_todos')).length)).toBe(2)
  expect(requested.filter(url => /mikumod|\.mp[34](?:$|\?)/.test(url))).toEqual([])
  await page.screenshot({ path: 'test-results/lobby-desktop.png', fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.screenshot({ path: 'test-results/lobby-mobile.png', fullPage: true })
})

test('two users negotiate media, chat, pure audio and release capture', async ({ browser, request }) => {
  const token = await invite(request)
  const contextA = await browser.newContext({ permissions: ['camera', 'microphone'], baseURL: 'http://localhost:3000' })
  const contextB = await browser.newContext({ permissions: ['camera', 'microphone'], baseURL: 'http://localhost:3000' })
  const a = await contextA.newPage(), b = await contextB.newPage()
  const errors = []
  for (const page of [a, b]) {
    page.on('pageerror', error => errors.push(error.message))
    await page.addInitScript(() => {
      window.__pcs = []; window.__tracks = []; window.__sockets = []
      const Socket = window.WebSocket
      window.WebSocket = class extends Socket { constructor(...args) { super(...args); window.__sockets.push(this) } }
      const Original = window.RTCPeerConnection
      window.RTCPeerConnection = class extends Original { constructor(config) { super(config); window.__pcs.push(this) } }
      const get = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
      navigator.mediaDevices.getUserMedia = async constraints => { const stream = await get(constraints); window.__tracks.push(...stream.getTracks()); return stream }
    })
  }
  try {
    await enter(a, token, '小葱'); await enter(b, token, '小葵')
    await expect(a.getByText('小葵', { exact: false }).first()).toBeVisible()
    await a.getByRole('button', { name: '麦克风：关' }).click()
    await a.getByRole('button', { name: '摄像头：关' }).click()
    await expect(a.getByRole('button', { name: '摄像头：开' })).toBeVisible()
    await b.getByRole('button', { name: '麦克风：关' }).click()
    await b.getByRole('button', { name: '摄像头：关' }).click()
    await expect(b.getByRole('button', { name: '摄像头：开' })).toBeVisible()
    await expect.poll(() => a.evaluate(() => window.__pcs.length >= 2 && window.__pcs.every(pc => pc.connectionState === 'connected')), { timeout: 25000 }).toBe(true)
    await expect.poll(() => b.evaluate(async () => {
      for (const pc of window.__pcs) for (const stat of (await pc.getStats()).values()) if (stat.type === 'inbound-rtp' && stat.kind === 'video' && stat.framesDecoded > 0) return true
      return false
    }), { timeout: 20000 }).toBe(true)
    await b.getByRole('button', { name: '放大小葱' }).click()
    await expect.poll(() => b.evaluate(async () => {
      for (const pc of window.__pcs) for (const stat of (await pc.getStats()).values()) if (stat.type === 'inbound-rtp' && stat.kind === 'video' && stat.frameWidth === 1920 && stat.frameHeight === 1080 && stat.framesPerSecond >= 25) return true
      return false
    }), { timeout: 15000 }).toBe(true)
    await b.screenshot({ path: 'test-results/meeting-desktop.png', fullPage: true })
    await a.getByLabel('房间消息').fill('一起加油')
    await a.getByRole('button', { name: '发送', exact: true }).click()
    await expect(b.getByText('一起加油', { exact: true })).toBeVisible()
    await b.getByRole('button', { name: '纯音频：关' }).click()
    await expect.poll(() => b.evaluate(() => window.__pcs.every(pc => pc.getTransceivers().every(t => t.receiver.track.kind !== 'video' || t.currentDirection === 'inactive')))).toBe(true)
    await expect.poll(() => a.evaluate(() => window.__pcs.every(pc => pc.getSenders().every(s => s.track?.kind !== 'video')))).toBe(true)
    await b.getByRole('button', { name: '纯音频：开' }).click()
    await expect.poll(() => a.evaluate(() => window.__pcs.some(pc => pc.getSenders().some(s => s.track?.kind === 'video')))).toBe(true)
    await a.evaluate(() => window.__sockets.filter(socket => socket.url.includes('/api/room/ws')).at(-1).close())
    await expect.poll(() => a.evaluate(() => window.__pcs.length >= 4 && window.__pcs.filter(pc => pc.connectionState === 'connected').length === 2), { timeout: 15000 }).toBe(true)
    await expect(a.locator('.participant')).toHaveCount(2)
    await a.getByRole('button', { name: '离开', exact: true }).click()
    await expect.poll(() => a.evaluate(() => window.__tracks.every(track => track.readyState === 'ended') && window.__pcs.every(pc => pc.connectionState === 'closed'))).toBe(true)
    expect(errors).toEqual([])
  } catch (error) {
    console.log('Room alerts:', await a.getByRole('alert').allTextContents(), await b.getByRole('alert').allTextContents())
    for (const page of [a, b]) console.log('Media diagnostics:', JSON.stringify(await page.evaluate(async () => Promise.all(window.__pcs.map(async pc => ({
      state: pc.connectionState,
      transceivers: pc.getTransceivers().map(t => ({ direction: t.direction, current: t.currentDirection, kind: t.receiver.track.kind, track: t.sender.track?.getSettings(), ready: t.sender.track?.readyState, encoding: t.sender.getParameters().encodings })),
      stats: [...(await pc.getStats()).values()].filter(s => ['outbound-rtp', 'inbound-rtp'].includes(s.type)),
    }))))))
    throw error
  } finally {
    for (const page of [a, b]) if (await page.getByRole('button', { name: '离开', exact: true }).count()) await page.getByRole('button', { name: '离开', exact: true }).click()
    await revoke(request, token)
    await contextA.close(); await contextB.close()
  }
})

test('six audio-only members connect without video capture; seventh is rejected', async ({ browser, request }) => {
  const token = await invite(request), contexts = [], pages = []
  try {
    for (let i = 0; i < 7; i++) {
      const context = await browser.newContext({ permissions: ['microphone'], baseURL: 'http://localhost:3000' })
      contexts.push(context)
      const page = await context.newPage(); pages.push(page)
      await page.addInitScript(() => {
        window.__pcs = []
        const Original = window.RTCPeerConnection
        window.RTCPeerConnection = class extends Original { constructor(config) { super(config); window.__pcs.push(this) } }
      })
      await page.goto(`/#invite=${token}`)
      await page.getByLabel('你的昵称').fill(`朋友${i}`)
      await page.getByRole('checkbox', { name: '纯音频省流，不发送也不接收视频' }).check()
      await page.getByRole('button', { name: '进入自习室 →' }).click()
      if (i < 6) {
        await expect(page.getByRole('button', { name: '离开', exact: true })).toBeVisible()
        await page.getByRole('button', { name: '麦克风：关' }).click()
      } else await expect(page.getByRole('alert')).toContainText('房间已满')
    }
    for (const page of pages.slice(0, 6)) {
      await expect(page.locator('.participant')).toHaveCount(6)
      await expect.poll(() => page.evaluate(() => {
        const audio = window.__pcs.filter(pc => pc.getTransceivers().some(t => t.receiver.track.kind === 'audio'))
        return audio.length === 5 && audio.every(pc => pc.connectionState === 'connected') && window.__pcs.every(pc => pc.getSenders().every(s => s.track?.kind !== 'video'))
      }), { timeout: 20000 }).toBe(true)
    }
    await pages[0].setViewportSize({ width: 390, height: 844 })
    await expect.poll(() => pages[0].evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await pages[0].screenshot({ path: 'test-results/meeting-mobile.png', fullPage: true })
  } finally {
    for (const page of pages) if (await page.getByRole('button', { name: '离开', exact: true }).count()) await page.getByRole('button', { name: '离开', exact: true }).click()
    await revoke(request, token)
    for (const context of contexts) await context.close()
  }
})
