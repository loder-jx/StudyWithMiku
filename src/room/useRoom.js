import { ref, shallowRef, reactive, onBeforeUnmount } from 'vue'
import { MediaRoom } from './media.js'
import { CHAT_RETENTION_MS, CHAT_MESSAGE_LIMIT } from '../../shared/chatPolicy.js'
import { normalizeVideoSettings, captureConstraints } from './videoSettings.js'
import { roomApi, roomRequest, roomError } from './api.js'
import { initClarity } from '../services/clarity.js'

export function useRoom() {
  const api = roomApi
  const hashParams = new URLSearchParams(location.hash.slice(1))
  const nickname = ref(localStorage.getItem('room_nickname') || '')
  const invite = ref(hashParams.get('invite') || '')
  const roomNumber = ref(hashParams.get('room') || (invite.value ? '' : sessionStorage.getItem(`room_last_number:${api}`)) || '')
  const currentRoom = ref(null)
  const members = ref([]), chat = ref([]), status = ref('未加入'), error = ref(''), id = ref('')
  const streams = reactive({}), diagnostics = reactive({}), localStream = shallowRef(null)
  const mic = ref(false), camera = ref(false), audioOnly = ref(false), muted = ref(false), joined = ref(false), connecting = ref(false), focus = ref(null)
  const devices = ref([]), micDevice = ref(''), cameraDevice = ref(''), relay = ref(false)
  let savedVideo = {}
  try { savedVideo = JSON.parse(localStorage.getItem('room_video_settings') || '{}') } catch { /* defaults */ }
  const videoSettings = reactive(normalizeVideoSettings(savedVideo))
  const videoSettingsBusy = ref(false)
  let ws, media, reconnect, heartbeat, refresh, lastPong = 0, attempts = 0, active = false, generation = 0
  let connectionNumber = roomNumber.value.trim() || 'friends'
  const sessionKey = number => number === 'friends' ? 'room_session' : `room_session:${api}:${number}`
  let token = sessionStorage.getItem(sessionKey(connectionNumber)) || ''
  let deviceOperation = Promise.resolve()
  function showError(e) { error.value = roomError(e) }
  async function post(path, body = {}) {
    return roomRequest(`${path}?room=${encodeURIComponent(connectionNumber)}`, body, token)
  }
  function send(data) {
    if (ws?.readyState !== WebSocket.OPEN) return false
    ws.send(JSON.stringify(data)); return true
  }
  function publish() { send({ type: 'state', mic: mic.value, camera: camera.value, audioOnly: audioOnly.value }) }
  async function credentials() {
    const current = generation, target = media
    const result = await post('/api/rtc/credentials')
    if (current !== generation || target !== media) return
    if (target) target.setIce(result.iceServers)
    relay.value = result.relayAvailable
  }
  function syncMembers(list) {
    members.value = list
    for (const member of list) if (member.id !== id.value && !member.until) media?.add(member.id)
    for (const key of Object.keys(streams)) if (!list.some(m => m.id === key && !m.until)) { delete streams[key]; delete diagnostics[key] }
    if (media) for (const key of media.peers.keys()) if (!list.some(m => m.id === key && !m.until)) media.remove(key)
  }
  function connect() {
    if (!active) return
    const current = ++generation
    status.value = '连接中'; connecting.value = true
    const url = new URL(`${api}/api/room/ws`); url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
    url.searchParams.set('room', connectionNumber)
    const socket = ws = new WebSocket(url)
    let incoming = Promise.resolve()
    socket.onopen = () => {
      if (current !== generation || !active) { socket.close(); return }
      lastPong = Date.now(); socket.send(JSON.stringify({ type: 'auth', token }))
    }
    socket.onmessage = event => {
      incoming = incoming.then(async () => {
        if (current !== generation || !active) return
        if (event.data === 'pong') { lastPong = Date.now(); return }
        const data = JSON.parse(event.data)
        if (data.type === 'welcome') {
          currentRoom.value = data.room || null
          id.value = data.id; chat.value = data.chat; joined.value = true; connecting.value = false; attempts = 0; status.value = '已连接'
          if (!media) media = new MediaRoom({ id: data.id, send, onStreams: (key, value) => { streams[key] = value }, onStatus: (key, value) => { diagnostics[key] = { ...diagnostics[key], ...value } }, onLocal: value => { localStream.value = value }, onError: showError })
          await media.setVideoSettings(videoSettings)
          if (current !== generation || !active) return
          await credentials()
          if (current !== generation || !active) return
          // Local preview tracks transfer into the established media session.
          for (const track of localStream.value?.getTracks() || []) if (media.tracks[track.kind] !== track) await media.setTrack(track.kind, track)
          await media.setAudioOnly(audioOnly.value)
          if (current !== generation || !active) return
          syncMembers(data.members); media.setFocus(focus.value); media.recover(); publish()
          clearInterval(refresh); refresh = setInterval(() => void credentials().catch(showError), 40 * 60000)
        } else if (data.type === 'room') currentRoom.value = data.room
        else if (data.type === 'members') syncMembers(data.members)
        else if (data.type === 'signal') await media?.signal(data)
        else if (data.type === 'quality') await media?.quality(data.from, data.level)
        else if (data.type === 'chat') chat.value = [...chat.value.filter(m => m.at > Date.now() - CHAT_RETENTION_MS), data.message].slice(-CHAT_MESSAGE_LIMIT)
        else if (data.type === 'error') {
          showError(new Error(data.code))
          if (['ROOM_FULL', 'SESSION_EXPIRED', 'UNAUTHORIZED', 'ROOM_NOT_FOUND', 'ROOM_DESTROYED', 'ROOM_EXPIRED', 'ROOM_ACCESS_CHANGED'].includes(data.code)) {
            sessionStorage.removeItem(sessionKey(connectionNumber)); token = ''; leave()
          }
        }
      }).catch(showError)
    }
    socket.onclose = event => {
      if (current !== generation) return
      clearInterval(heartbeat); clearInterval(refresh); connecting.value = false
      if ([4001, 4002].includes(event.code)) { if (!error.value) error.value = event.code === 4002 ? '此会话已在另一个页面连接。' : '会话失效，请重新进入。'; sessionStorage.removeItem(sessionKey(connectionNumber)); token = ''; leave(); return }
      if (active) {
        // Other members discard this connection when the reserved seat becomes
        // offline. Rebuild both sides on welcome rather than waiting for ICE timeout.
        if (media) for (const key of media.peers.keys()) media.remove(key)
        for (const key of Object.keys(streams)) delete streams[key]
        status.value = '连接中断，正在重连'
        reconnect = setTimeout(connect, Math.min(15000, 1000 * 2 ** attempts++))
      }
    }
    socket.onerror = () => { status.value = '网络连接异常' }
    clearInterval(heartbeat)
    heartbeat = setInterval(() => {
      if (Date.now() - lastPong > 60000) socket.close()
      else if (socket.readyState === WebSocket.OPEN) socket.send('ping')
      chat.value = chat.value.filter(m => m.at > Date.now() - CHAT_RETENTION_MS)
    }, 20000)
  }
  async function enter() {
    if (active || connecting.value) return
    connecting.value = true; error.value = ''
    const current = ++generation
    try {
      const number = roomNumber.value.trim()
      if (number && !/^\d{8}$/.test(number)) throw new Error('INVALID_ROOM_NUMBER')
      connectionNumber = number || 'friends'
      token = sessionStorage.getItem(sessionKey(connectionNumber)) || ''
      if (!number && !invite.value && !token) throw new Error('INVALID_ROOM_NUMBER')
      const payload = { nickname: nickname.value, ...(invite.value ? { invite: invite.value.trim() } : { resume: token }) }
      let result
      try { result = await post('/api/session', payload) }
      catch (e) {
        if (e.message !== 'SESSION_EXPIRED' || !token || current !== generation) throw e
        sessionStorage.removeItem(sessionKey(connectionNumber)); token = ''
        result = await post('/api/session', { nickname: nickname.value })
      }
      if (current !== generation) return
      token = result.token; currentRoom.value = result.room || null
      sessionStorage.setItem(sessionKey(connectionNumber), token); sessionStorage.setItem(`room_last_number:${api}`, number); localStorage.setItem('room_nickname', nickname.value)
      const hash = new URLSearchParams(location.hash.slice(1)); hash.delete('invite')
      if (number) hash.set('room', number)
      else hash.delete('room')
      history.replaceState(null, '', location.pathname + location.search + (hash.size ? `#${hash}` : '')); invite.value = ''
      initClarity()
      active = true; connect()
    } catch (e) { if (current === generation) { connecting.value = false; showError(e) } }
  }
  function selectRoom(number, credential = '') {
    if ((active || connecting.value) && connectionNumber === number) return
    leave(); roomNumber.value = number; invite.value = credential; error.value = ''
  }
  async function enumerate() { devices.value = await navigator.mediaDevices?.enumerateDevices() || [] }
  async function device(kind, enable) {
    deviceOperation = deviceOperation.catch(() => {}).then(async () => {
      try {
        error.value = ''
        if (kind === 'video' && audioOnly.value) return
        const operationGeneration = generation
        let track = null
        if (enable) {
          if (!navigator.mediaDevices?.getUserMedia) throw new Error('设备访问需要 HTTPS 或 localhost。')
          const selected = kind === 'audio' ? micDevice.value : cameraDevice.value
          const constraints = kind === 'audio' ? { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } : captureConstraints(videoSettings)
          if (selected) constraints.deviceId = { exact: selected }
          track = (await navigator.mediaDevices.getUserMedia({ [kind]: constraints })).getTracks()[0]
          if (operationGeneration !== generation || (kind === 'video' && audioOnly.value)) { track.stop(); return }
          track.onended = () => { void device(kind, false).then(() => { error.value = kind === 'audio' ? '麦克风采集中断，请检查设备后重新开启。' : '摄像头采集中断，请检查设备后重新开启。' }) }
        }
        if (media) await media.setTrack(kind, track)
        else {
          const remaining = (localStream.value?.getTracks() || []).filter(old => { if (old.kind === kind) { old.stop(); return false } return true })
          localStream.value = new MediaStream([...remaining, ...(track ? [track] : [])])
        }
        if (kind === 'audio') mic.value = !!track
        else camera.value = !!track
        await enumerate(); publish()
      } catch (e) { showError(e) }
    })
    return deviceOperation
  }
  async function setAudioOnly(value) {
    audioOnly.value = value
    if (value) { if (media) await media.setAudioOnly(true); else for (const track of localStream.value?.getVideoTracks() || []) { track.stop(); localStream.value.removeTrack(track) }; camera.value = false }
    else await media?.setAudioOnly(false)
    publish()
  }
  async function setVideoSettings(patch) {
    if (videoSettingsBusy.value) return
    videoSettingsBusy.value = true
    const next = normalizeVideoSettings({ ...videoSettings, ...patch })
    deviceOperation = deviceOperation.catch(() => {}).then(async () => {
      const track = localStream.value?.getVideoTracks().find(item => item.readyState === 'live')
      const previous = { ...videoSettings }
      try {
        if (track) await track.applyConstraints(captureConstraints(next))
        if (media) await media.setVideoSettings(next)
        Object.assign(videoSettings, next)
        try { localStorage.setItem('room_video_settings', JSON.stringify(next)) } catch { /* session still works */ }
      } catch (e) {
        if (track) await track.applyConstraints(captureConstraints(previous)).catch(() => {})
        if (media) await media.setVideoSettings(previous).catch(() => {})
        error.value = '设备暂不支持该清晰度或帧率，已保留原设置。'
      } finally { videoSettingsBusy.value = false }
    })
    return deviceOperation
  }
  function setFocus(value) { focus.value = value; media?.setFocus(value) }
  function leave() {
    active = false; ++generation; send({ type: 'leave' }); ws?.close(); ws = null
    clearTimeout(reconnect); clearInterval(heartbeat); clearInterval(refresh)
    media?.close(); media = null
    for (const track of localStream.value?.getTracks() || []) track.stop()
    localStream.value = null; mic.value = false; camera.value = false; joined.value = false; connecting.value = false
    members.value = []; chat.value = []; currentRoom.value = null; status.value = '未加入'
    for (const key of Object.keys(streams)) delete streams[key]
    for (const key of Object.keys(diagnostics)) delete diagnostics[key]
  }
  function recover() {
    if (document.visibilityState !== 'visible' || !active) return
    if (!ws || ws.readyState === WebSocket.CLOSED) { clearTimeout(reconnect); connect() }
    else if (ws.readyState === WebSocket.OPEN) { lastPong = Date.now(); ws.send('ping'); media?.recover() }
  }
  navigator.mediaDevices?.addEventListener('devicechange', enumerate)
  document.addEventListener('visibilitychange', recover); window.addEventListener('online', recover)
  onBeforeUnmount(() => { leave(); navigator.mediaDevices?.removeEventListener('devicechange', enumerate); document.removeEventListener('visibilitychange', recover); window.removeEventListener('online', recover) })
  void enumerate().catch(() => {})
  return { nickname, invite, roomNumber, currentRoom, selectRoom, members, chat, status, error, id, streams, diagnostics, localStream, mic, camera, audioOnly, muted, joined, connecting, focus, devices, micDevice, cameraDevice, relay, videoSettings, videoSettingsBusy, setVideoSettings, enter, leave, device, setAudioOnly, setFocus, send, recover }
}
