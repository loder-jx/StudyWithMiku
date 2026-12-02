<template>
  <div class="app-container" @mousemove="onMouseMove" @mouseleave="onMouseLeave">
    <div class="static-background" aria-hidden="true"></div>
    <div v-if="bingUrl && backgroundMode === 'bing'" class="bing-background" :style="{ backgroundImage: `url('${bingUrl}')` }" aria-hidden="true"></div>
    <video v-if="backgroundActive" ref="backgroundEl" class="video-background show" :class="{ 'video-background-focus-left-mobile': currentVideoIndex === 0 }"
      :src="videos[currentVideoIndex]" autoplay muted loop playsinline preload="none" aria-hidden="true" @error="onBackgroundError"></video>
    <div class="overlay" :style="{ background: `rgba(0, 0, 0, ${overlayOpacity})` }"></div>
    <div class="content" :class="{ hidden: !showControls }">
      <h1 class="title">Study With Miku</h1>
      <p class="subtitle">Love by SHSHOUSE</p>
    </div>
    <button class="switch-video-btn" @click="backgroundMenu = !backgroundMenu" :aria-expanded="backgroundMenu" aria-label="选择背景" :class="{ hidden: !showControls }" @mouseenter="onUIMouseEnter" @mouseleave="onUIMouseLeave" @touchstart="onUITouchStart" @touchend="onUITouchEnd">
      切换背景
    </button>
    <div v-if="backgroundMenu" class="background-menu" @mouseenter="onUIMouseEnter" @mouseleave="onUIMouseLeave">
      <button type="button" :class="{ selected: backgroundMode === 'bing' }" @click="chooseBackground('bing')">Bing 每日一图</button>
      <button type="button" :class="{ selected: backgroundMode === 'static' }" @click="chooseBackground(null)">静态背景 · 省流</button>
      <button v-for="(_, i) in videos" :key="i" type="button" :class="{ selected: backgroundMode === 'video' && currentVideoIndex === i }" @click="chooseBackground(i)">Miku 动态背景 {{ i + 1 }}</button>
      <p v-if="mobileMeeting">手机通话时会暂停动态背景</p>
    </div>
    
    <button class="fullscreen-btn" @click="toggleFullscreen" :class="{ hidden: !showControls }" @mouseenter="onUIMouseEnter" @mouseleave="onUIMouseLeave" @touchstart="onUITouchStart" @touchend="onUITouchEnd">
      {{ isFullscreen ? '退出全屏' : '全屏' }}
    </button>
    
    <!-- 番茄钟！＞﹏＜ -->
    <PomodoroTimer ref="timerPanel" :showControls="showControls" :room-count="room.members.length" :room-joined="room.joined" :room-connected="room.status === '已连接'" :microphone-active="room.mic" @open-room="openRoom" @settings-change="settingsOpen = $event">
      <template #room-chat="{ openRoom: showRoom }"><RoomChat :room="room" @join="showRoom" /></template>
      <template #room-settings="{ openRoom: showRoom }"><RoomSettings :directory="directory" :room="room" @select="(number, invite) => { room.selectRoom(number, invite); showRoom() }" /></template>
      <template #room-lobby="{ openRoom: showRoom }"><RoomLobby :directory="directory" :room="room" @select="number => { room.selectRoom(number); showRoom() }" /></template>
    </PomodoroTimer>

    <button type="button" ref="roomLauncher" class="room-launcher" :class="{ joined: room.joined }" :aria-expanded="roomVisible" @click="roomVisible ? closeRoom() : openRoom()" @mouseenter="onUIMouseEnter" @mouseleave="onUIMouseLeave" title="打开多人自习室">
      <UsersRound :size="18" :stroke-width="1.6" /><span>{{ room.joined ? `自习室 ${room.members.length}/6` : '多人自习' }}</span><span v-if="room.joined" class="launcher-status" :class="{ connected: room.status === '已连接' }"></span>
    </button>
    <PrivateStudyRoom :room="room" :directory="directory" :visible="roomVisible" @close="closeRoom" @settings="openRoomSettings" @ui-enter="onUIMouseEnter" @ui-leave="onUIMouseLeave" />
    
    <!-- APlayer 播放器 -->
    <div id="aplayer" class="aplayer-container"></div>

    <transition name="fade">
      <div v-if="audioErrorToast" class="audio-error-toast">{{ audioErrorToast }}</div>
    </transition>
  </div>
</template>

<script setup>
import { computed, ref, reactive, nextTick, onMounted, onUnmounted, watch } from 'vue'
import { useFullscreen } from '@vueuse/core'
import 'aplayer/dist/APlayer.min.css'
import { UsersRound } from 'lucide-vue-next'
import { useRoom } from './room/useRoom.js'
import { useRoomDirectory } from './room/useRoomDirectory.js'
import PrivateStudyRoom from './components/PrivateStudyRoom.vue'
import RoomChat from './components/RoomChat.vue'
import RoomSettings from './components/RoomSettings.vue'
import RoomLobby from './components/RoomLobby.vue'
import { setAPlayerInstance, setHoveringUI, isHoveringUI } from './utils/eventBus.js'
import { useMusic } from './composables/useMusic.js'
import { useCrossfade } from './composables/useCrossfade.js'
import { getVideoIndex, saveVideoIndex, getMusicIndex, saveMusicIndex, getOverlayOpacity } from './utils/userSettings.js'
import PomodoroTimer from './components/PomodoroTimer.vue'

const room = reactive(useRoom())
const directory = reactive(useRoomDirectory())
const timerPanel = ref(null)
const roomVisible = ref(!!room.invite || new URLSearchParams(location.hash.slice(1)).has('room'))
const roomLauncher = ref(null)
const settingsOpen = ref(false)
const overlayOpacity = ref(getOverlayOpacity())
const openRoom = () => { roomVisible.value = true; showControls.value = true; document.body.style.cursor = 'default' }
const openRoomSettings = () => { roomVisible.value = false; timerPanel.value?.openRoomSettings() }
const closeRoom = async () => {
  roomVisible.value = false
  room.setFocus(null)
  if (!room.joined && !room.connecting) room.leave()
  setHoveringUI(false)
  await nextTick()
  roomLauncher.value?.focus({ preventScroll: true })
}

const APLAYER_SETTINGS_KEY = 'aplayer_settings'

const defaultAPlayerSettings = {
  volume: 1,
  loop: 'all',
  order: 'random',
  listFolded: false,
  lrcShow: true
}

const getAPlayerSettings = () => {
  try {
    const saved = localStorage.getItem(APLAYER_SETTINGS_KEY)
    if (saved) {
      return { ...defaultAPlayerSettings, ...JSON.parse(saved) }
    }
  } catch (e) {
    console.error('读取 APlayer 设置失败:', e)
  }
  return defaultAPlayerSettings
}

const saveAPlayerSettings = (settings) => {
  try {
    localStorage.setItem(APLAYER_SETTINGS_KEY, JSON.stringify(settings))
  } catch (e) {
    console.error('保存 APlayer 设置失败:', e)
  }
}

const { isFullscreen, toggle: useFullscreenToggle } = useFullscreen()

const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)

const toggleFullscreen = async () => {
  await useFullscreenToggle()
}
const showControls = ref(true)
const inactivityTimer = ref(null)

const startHideTimer = () => {
  if (inactivityTimer.value) {
    clearTimeout(inactivityTimer.value)
  }
  inactivityTimer.value = setTimeout(() => {
    if (!isHoveringUI.value && !roomVisible.value && !settingsOpen.value && !backgroundMenu.value) {
      showControls.value = false
      document.body.style.cursor = 'none'
    }
  }, 3000)
}

const onMouseMove = () => {
  showControls.value = true
  document.body.style.cursor = 'default'
  startHideTimer()
}

const onMouseLeave = () => {
  if (!isHoveringUI.value && !roomVisible.value && !settingsOpen.value && !backgroundMenu.value) {
    showControls.value = false
    document.body.style.cursor = 'none'
  }
}

const onUIMouseEnter = () => {
  isHoveringUI.value = true
  if (inactivityTimer.value) {
    clearTimeout(inactivityTimer.value)
  }
}

const onUIMouseLeave = () => {
  isHoveringUI.value = false
  startHideTimer()
}

const onUITouchStart = () => {
  isHoveringUI.value = true
  if (inactivityTimer.value) {
    clearTimeout(inactivityTimer.value)
  }
}

const onUITouchEnd = () => {
  isHoveringUI.value = false
  startHideTimer()
}

// Preserve the original full-screen background, but load only the selected video.
const videos = [
  'https://study.mikumod.com/1.mp4',
  'https://study.mikumod.com/2.mp4',
  'https://study.mikumod.com/3.mp4',
]
const savedVideoIndex = getVideoIndex()
const currentVideoIndex = ref(savedVideoIndex >= 0 && savedVideoIndex < videos.length ? savedVideoIndex : 0)
const storedBackgroundMode = localStorage.getItem('private_room_background_mode')
const legacyDynamic = localStorage.getItem('private_room_dynamic_background')
const initialBackgroundMode = ['bing', 'static', 'video'].includes(storedBackgroundMode)
  ? storedBackgroundMode
  : legacyDynamic === 'true' ? 'video' : legacyDynamic === 'false' ? 'static' : 'bing'
const backgroundMode = ref(initialBackgroundMode)
const bingUrl = ref('')
const loadBingWallpaper = async () => {
  const today = new Date().toDateString()
  try {
    const cached = JSON.parse(localStorage.getItem('bing_wallpaper_cache') || 'null')
    if (cached && cached.date === today && cached.url) { bingUrl.value = cached.url; return }
  } catch { /* ignore corrupted cache */ }
  try {
    const res = await fetch('https://v2.xxapi.cn/api/bing')
    const json = await res.json()
    if (json.code !== 200 || !json.data) throw new Error(json.msg || 'bing api error')
    // 接口返回 http 链接，升级为 https 避免混合内容被浏览器拦截
    const url = String(json.data).replace(/^http:\/\//i, 'https://')
    await new Promise((resolve, reject) => { const img = new Image(); img.onload = resolve; img.onerror = reject; img.src = url })
    bingUrl.value = url
    localStorage.setItem('bing_wallpaper_cache', JSON.stringify({ date: today, url }))
  } catch {
    if (backgroundMode.value === 'bing') showAudioErrorToast('Bing 壁纸暂时无法加载，已显示默认背景。')
  }
}
const backgroundMenu = ref(false)
const backgroundEl = ref(null)
const mobileMeeting = computed(() => isMobile && room.joined)
const pageVisible = ref(document.visibilityState === 'visible')
const backgroundActive = computed(() => backgroundMode.value === 'video' && !mobileMeeting.value && pageVisible.value)
const chooseBackground = (choice) => {
  if (choice === 'bing') {
    backgroundMode.value = 'bing'
    if (!bingUrl.value) loadBingWallpaper()
  } else if (choice === null) {
    backgroundMode.value = 'static'
  } else {
    backgroundMode.value = 'video'
    currentVideoIndex.value = choice; saveVideoIndex(choice)
  }
  localStorage.setItem('private_room_background_mode', backgroundMode.value)
  backgroundMenu.value = false
}
const onBackgroundError = () => {
  backgroundMode.value = 'static'
  localStorage.setItem('private_room_background_mode', 'static')
  showAudioErrorToast('背景视频暂时无法加载，已切换为静态背景。')
}
if (backgroundMode.value === 'bing') loadBingWallpaper()

const aplayer = ref(null)
const aplayerInitialized = ref(false)
const { songs, loadSongs, loading } = useMusic()
const { setupCrossfade, cleanup: cleanupCrossfade } = useCrossfade()

const audioErrorToast = ref('')
let audioErrorToastTimer = null
let disposed = false
let handleMediaKeys = null
const showAudioErrorToast = (text) => {
  audioErrorToast.value = text
  if (audioErrorToastTimer) clearTimeout(audioErrorToastTimer)
  audioErrorToastTimer = setTimeout(() => { audioErrorToast.value = '' }, 4000)
}

const getCurrentAudio = () => {
  const ap = aplayer.value
  if (!ap) return null
  const index = ap.list?.index ?? 0
  return ap.list?.audios?.[index] || songs.value[index] || null
}

const getArtworkType = (src) => {
  if (!src) return undefined
  const pathname = src.split('?')[0].toLowerCase()
  if (pathname.endsWith('.png')) return 'image/png'
  if (pathname.endsWith('.webp')) return 'image/webp'
  return 'image/jpeg'
}

const getAbsoluteUrl = (relativeUrl) => {
  if (!relativeUrl) return ''
  if (relativeUrl.startsWith('http://') || relativeUrl.startsWith('https://')) {
    return relativeUrl
  }
  try {
    return new URL(relativeUrl, window.location.origin).href
  } catch (e) {
    return relativeUrl
  }
}

const updateMediaSessionMetadata = () => {
  if (!('mediaSession' in navigator) || !('MediaMetadata' in window)) return
  const audio = getCurrentAudio()
  if (!audio) return
  
  const artwork = []
  if (audio.cover) {
    const absoluteCoverUrl = getAbsoluteUrl(audio.cover)
    const artworkType = getArtworkType(absoluteCoverUrl)
    artwork.push(
      { src: absoluteCoverUrl, sizes: '96x96', type: artworkType },
      { src: absoluteCoverUrl, sizes: '128x128', type: artworkType },
      { src: absoluteCoverUrl, sizes: '256x256', type: artworkType },
      { src: absoluteCoverUrl, sizes: '512x512', type: artworkType }
    )
  }
  
  navigator.mediaSession.metadata = new MediaMetadata({
    title: audio.name || 'Study With Miku',
    artist: audio.artist || 'Miku',
    album: 'Study With Miku',
    artwork
  })
}

const updateMediaSessionPlaybackState = () => {
  if (!('mediaSession' in navigator) || !aplayer.value?.audio) return
  navigator.mediaSession.playbackState = aplayer.value.audio.paused ? 'paused' : 'playing'
}

const updateMediaSessionPositionState = () => {
  if (!('mediaSession' in navigator) || typeof navigator.mediaSession.setPositionState !== 'function') return
  const audio = aplayer.value?.audio
  if (!audio || !Number.isFinite(audio.duration) || audio.duration <= 0) return
  const position = Math.min(Math.max(audio.currentTime || 0, 0), audio.duration)
  try {
    navigator.mediaSession.setPositionState({
      duration: audio.duration,
      playbackRate: audio.playbackRate || 1,
      position
    })
  } catch (e) { }
}

const syncMediaSession = (includeMetadata = false) => {
  if (includeMetadata) updateMediaSessionMetadata()
  updateMediaSessionPlaybackState()
  updateMediaSessionPositionState()
}

let lastMediaSessionSyncAt = 0
const syncMediaSessionThrottled = () => {
  const now = Date.now()
  if (now - lastMediaSessionSyncAt < 15000) return
  lastMediaSessionSyncAt = now
  syncMediaSession()
}

const handleMediaSessionVisibilityChange = () => {
  pageVisible.value = document.visibilityState === 'visible'
  if (pageVisible.value) syncMediaSession(true)
}

watch(() => room.mic, value => { if (value) aplayer.value?.pause() })
watch([roomVisible, settingsOpen], ([roomOpen, settings]) => {
  if (roomOpen || settings) { showControls.value = true; document.body.style.cursor = 'default' }
  else startHideTimer()
})

// 监听显示/隐藏状态变化
watch(showControls, (newValue) => {
  if (aplayer.value && aplayerInitialized.value) {
    const playerElement = document.getElementById('aplayer')
    if (playerElement) {
      if (newValue) {
        playerElement.classList.remove('lrc-only')
        playerElement.style.pointerEvents = 'auto'
      } else {
        if (isMobile) {
          try { aplayer.value.list.hide() } catch (e) {}
        }
        playerElement.classList.add('lrc-only')
        playerElement.style.pointerEvents = 'none'
      }
    }
  }
})

onMounted(() => {
  let APlayerCtor = null
  const loadAPlayer = async () => {
    try {
      if (!APlayerCtor) {
        const mod = await import('aplayer')
        APlayerCtor = mod.default
      }
      if (!disposed) await initAPlayer()
    } catch (error) {
      console.error('加载 APlayer 资源失败:', error)
    }
  }
  
  const initAPlayer = async () => {
    const savedMusicIndex = getMusicIndex()
    const savedSettings = getAPlayerSettings()
    
    aplayer.value = new APlayerCtor({
      container: document.getElementById('aplayer'),
      fixed: true,
      autoplay: false,
      audio: [],
      lrcType: 3,
      theme: '#2980b9',
      loop: savedSettings.loop,
      order: savedSettings.order,
      preload: 'none',
      volume: savedSettings.volume,
      mutex: false,
      listFolded: savedSettings.listFolded,
      listMaxHeight: '200px',
      width: '300px'
    })

    aplayer.value.on('listswitch', (e) => {
      saveMusicIndex(e.index)
      syncMediaSession(true)
    })
    aplayer.value.on('error', () => {
      const ap = aplayer.value
      if (!ap) return
      showAudioErrorToast('当前歌曲加载失败，正在尝试下一首…')
    })
    aplayer.value.on('noticeshow', () => {
      const noticeEl = document.querySelector('#aplayer .aplayer-notice')
      if (noticeEl && (noticeEl.textContent || '').includes('audio error')) {
        noticeEl.textContent = '音频加载失败…'
      }
    })
    aplayer.value.on('play', () => {
      syncMediaSession(true)
    })
    aplayer.value.on('pause', () => {
      syncMediaSession()
    })
    aplayer.value.on('timeupdate', syncMediaSessionThrottled)
    
    const currentSettings = { ...savedSettings }
    aplayer.value.on('volumechange', () => {
      if (Date.now() < (aplayer.value._mikuSuppressVolumeSaveUntil || 0)) return
      currentSettings.volume = aplayer.value.audio.volume
      saveAPlayerSettings(currentSettings)
    })
   aplayer.value.on('listshow', () => {
      currentSettings.listFolded = false
      saveAPlayerSettings(currentSettings)
    })
    aplayer.value.on('listhide', () => {
      currentSettings.listFolded = true
      saveAPlayerSettings(currentSettings)
    })
    const saveModesAfterTick = () => {
      setTimeout(() => {
        if (!aplayer.value || !aplayer.value.options) return
        currentSettings.loop = aplayer.value.options.loop
        currentSettings.order = aplayer.value.options.order
        saveAPlayerSettings(currentSettings)
      }, 50)
    }
    const saveLrcState = () => {
      setTimeout(() => {
        if (!aplayer.value) return
        const lrcWrap = document.querySelector('.aplayer-lrc')
        const lrcButton = document.querySelector('.aplayer-icon-lrc')
        const isHidden = lrcWrap?.classList.contains('aplayer-lrc-hide') || lrcButton?.classList.contains('aplayer-icon-lrc-inactivity')
        currentSettings.lrcShow = !isHidden
        saveAPlayerSettings(currentSettings)
      }, 50)
    }
    
    // 设置播放器样式（opacity 等 loadSongs 完成后再显示，避免空壳）
    const playerElement = document.getElementById('aplayer')
    if (playerElement) {
      playerElement.style.transition = 'opacity 0.3s ease'
      playerElement.style.pointerEvents = 'auto'
      playerElement.addEventListener('mouseenter', onUIMouseEnter)
      playerElement.addEventListener('mouseleave', onUIMouseLeave)
      playerElement.addEventListener('touchstart', onUITouchStart)
      playerElement.addEventListener('touchend', onUITouchEnd)

      const loopBtn = playerElement.querySelector('.aplayer-icon-loop')
      const orderBtn = playerElement.querySelector('.aplayer-icon-order')
      const lrcBtn = playerElement.querySelector('.aplayer-icon-lrc')
      if (loopBtn) loopBtn.addEventListener('click', saveModesAfterTick)
      if (orderBtn) orderBtn.addEventListener('click', saveModesAfterTick)
      if (lrcBtn) lrcBtn.addEventListener('click', saveLrcState)
    }
    aplayerInitialized.value = true
    setAPlayerInstance(aplayer.value)
    setupCrossfade(aplayer.value, () => syncMediaSession(true))
    syncMediaSession(true)

    loadSongs().then(() => {
      if (!aplayer.value) return
      if (songs.value.length > 0) {
        aplayer.value.list.add(songs.value)
        if (savedMusicIndex > 0 && savedMusicIndex < songs.value.length) {
          aplayer.value.list.switch(savedMusicIndex)
        }
        syncMediaSession(true)
      }
      // 歌单加载完成（含失败/空）后再显示 APlayer，避免空壳
      if (playerElement) playerElement.style.opacity = '1'
    })

    if (!savedSettings.lrcShow) {
      const lrcButton = document.querySelector('.aplayer-icon-lrc')
      if (lrcButton) {
        lrcButton.classList.add('aplayer-icon-lrc-inactivity')
      }
      if (aplayer.value.lrc) {
        aplayer.value.lrc.hide()
      }
    }
    
    handleMediaKeys = (e) => {
      if (!aplayer.value) return
      const activeElement = document.activeElement
      const isInput = activeElement.tagName === 'INPUT' || activeElement.tagName === 'TEXTAREA' || activeElement.isContentEditable
      if (e.key === 'MediaTrackNext' || e.code === 'MediaTrackNext') {
        e.preventDefault()
        aplayer.value.skipForward()
      } else if (e.key === 'MediaTrackPrevious' || e.code === 'MediaTrackPrevious') {
        e.preventDefault()
        aplayer.value.skipBack()
      } else if (e.key === 'MediaPlayPause' || e.code === 'MediaPlayPause') {
        e.preventDefault()
        aplayer.value.toggle()
      } else if (e.code === 'Space' && !isInput) {
        e.preventDefault()
        aplayer.value.toggle()
      }
    }
    window.addEventListener('keydown', handleMediaKeys)
    
    if ('mediaSession' in navigator) {
      navigator.mediaSession.setActionHandler('nexttrack', () => {
        aplayer.value?.skipForward()
        setTimeout(() => syncMediaSession(true), 0)
      })
      navigator.mediaSession.setActionHandler('previoustrack', () => {
        aplayer.value?.skipBack()
        setTimeout(() => syncMediaSession(true), 0)
      })
      navigator.mediaSession.setActionHandler('play', () => {
        aplayer.value?.play()
        setTimeout(() => syncMediaSession(true), 0)
      })
      navigator.mediaSession.setActionHandler('pause', () => {
        aplayer.value?.pause()
        setTimeout(() => syncMediaSession(), 0)
      })
    }
  }
  document.addEventListener('visibilitychange', handleMediaSessionVisibilityChange)
  loadAPlayer()
})

onUnmounted(() => {
  disposed = true
  clearTimeout(inactivityTimer.value)
  clearTimeout(audioErrorToastTimer)
  if (handleMediaKeys) window.removeEventListener('keydown', handleMediaKeys)
  setAPlayerInstance(null)
  setHoveringUI(false)
  document.body.style.cursor = ''
  document.removeEventListener('visibilitychange', handleMediaSessionVisibilityChange)
  if (aplayer.value) {
    cleanupCrossfade(aplayer.value)
    aplayer.value.destroy()
    aplayer.value = null
  }
})
</script>

<style scoped>
.static-background { position: absolute; inset: 0; background: #263636 url('/kawaii.jpg') center / cover no-repeat; z-index: 1; }
.bing-background { position: absolute; inset: 0; background-position: center; background-size: cover; background-repeat: no-repeat; z-index: 1; animation: bing-fade-in .6s ease; }
@keyframes bing-fade-in { from { opacity: 0; } to { opacity: 1; } }
.background-menu { position: fixed; top: 65px; left: 20px; z-index: 1501; width: 200px; padding: 7px; background: rgba(25,27,34,.7); border: 1px solid rgba(255,255,255,.2); border-radius: 10px; backdrop-filter: blur(24px); }
.background-menu button { display: block; width: 100%; border: none; color: rgba(255,255,255,.7); text-align: left; padding: 10px; border-radius: 6px; background: transparent; cursor: pointer; font: inherit; font-size: .75rem; }
.background-menu button:hover, .background-menu button.selected { background: rgba(255,255,255,.1); color: white; }
.background-menu p { color: #ffffff70; font-size: .65rem; line-height: 1.6; padding: 8px 10px; }
.room-launcher { position: fixed; bottom: 28px; right: 24px; z-index: 1501; display: flex; align-items: center; gap: 9px; background: rgba(255,255,255,.1); backdrop-filter: blur(20px); -webkit-backdrop-filter: blur(20px); color: white; padding: 12px 17px; border: 1px solid rgba(255,255,255,.25); border-radius: 12px; cursor: pointer; font: inherit; font-size: .8rem; transition: background .2s, border-color .2s; box-shadow: 0 4px 20px #00000015; }
.room-launcher:hover { background: rgba(255,255,255,.18); }
.room-launcher.joined { border-color: rgba(57,197,187,.45); }
.launcher-status { height: 6px; width: 6px; background: #eac48a; border-radius: 50%; }
.launcher-status.connected { background: #66d9ac; box-shadow: 0 0 7px #66d9ac50; }
.room-launcher:focus-visible, .background-menu button:focus-visible { outline: 2px solid #39c5bb; outline-offset: 3px; }
@media (max-width: 490px) {
  .background-menu { top: auto; bottom: 158px; left: 20px; }
  .room-launcher { bottom: calc(26px + env(safe-area-inset-bottom)); right: 18px; padding: 11px 13px; }
}
.app-container {
  position: relative;
  width: 100vw;
  height: 100vh;
  height: 100dvh;
  overflow: hidden;
}
.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.5s ease;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}

.video-background {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  z-index: 1;
  opacity: 0;
  transition: opacity 0.4s ease;
}

.video-background.show {
  opacity: 1;
}

.overlay {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  background: rgba(0, 0, 0, 0.3);
  z-index: 2;
}

.content {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  text-align: center;
  color: white;
  z-index: 3;
  transition: opacity 0.3s ease;
}

.content { pointer-events: none; }

.content.hidden {
  opacity: 0;
  pointer-events: none;
}

.title {
  font-size: clamp(1.5rem, 5vw, 3rem);
  margin-bottom: 1rem;
  text-shadow: 2px 2px 4px rgba(0, 0, 0, 0.5);
  white-space: nowrap;
}

.subtitle {
  font-size: clamp(0.85rem, 2vw, 1.2rem);
  text-shadow: 1px 1px 2px rgba(0, 0, 0, 0.5);
}

.switch-video-btn {
  position: absolute;
  top: 20px;
  left: 20px;
  background: rgba(0, 0, 0, 0.5);
  color: white;
  border: none;
  padding: 10px 15px;
  border-radius: 5px;
  cursor: pointer;
  z-index: 1000;
  transition: opacity 0.3s ease;
}

.switch-video-btn.hidden {
  opacity: 0;
  pointer-events: none;
}

.fullscreen-btn {
  position: absolute;
  top: 20px;
  right: 20px;
  background: rgba(0, 0, 0, 0.5);
  color: white;
  border: none;
  padding: 10px 15px;
  border-radius: 5px;
  cursor: pointer;
  z-index: 1000;
  transition: opacity 0.3s ease;
}

.fullscreen-btn.hidden {
  opacity: 0;
  pointer-events: none;
}

.aplayer-container {
  transition: opacity 0.3s ease;
  opacity: 0;
}

.audio-error-toast {
  position: fixed;
  top: 80px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 9999;
  padding: 10px 20px;
  background: rgba(0, 0, 0, 0.75);
  color: #fff;
  font-size: 14px;
  border-radius: 8px;
  backdrop-filter: blur(8px);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.2);
  pointer-events: none;
}

.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.3s ease;
}
.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}

.aplayer-container.hidden {
  opacity: 0;
  pointer-events: none;
}

.album-selector {
  position: absolute;
  top: 20px;
  left: 20px;
  z-index: 1000;
  transition: opacity 0.3s ease;
}

.album-selector.hidden {
  opacity: 0;
  pointer-events: none;
}

.album-selector select {
  background: rgba(0, 0, 0, 0.5);
  color: white;
  border: 1px solid rgba(255, 255, 255, 0.3);
  padding: 8px 12px;
  border-radius: 5px;
  font-size: 14px;
}

.album-selector select option {
  background: #333;
  color: white;
}

@media (max-width: 490px) {
  .fullscreen-btn {
    position: fixed;
    top: auto;
    bottom: 73px;
    left: 20px;
    right: auto;
    z-index: 4;
  }

  .switch-video-btn {
    position: fixed;
    top: auto;
    bottom: 116px;
    left: 20px;
    right: auto;
    z-index: 4;
  }
}

@media (hover: none) and (pointer: coarse) and (orientation: landscape) and (max-width: 1024px) {
  .fullscreen-btn {
    position: fixed;
    top: 20px;
    top: calc(20px + env(safe-area-inset-top));
    bottom: auto;
    left: 20px;
    left: calc(20px + env(safe-area-inset-left));
    right: auto;
  }

  .switch-video-btn {
    position: fixed;
    top: 68px;
    top: calc(68px + env(safe-area-inset-top));
    bottom: auto;
    left: 20px;
    left: calc(20px + env(safe-area-inset-left));
    right: auto;
  }
}

</style>


<style>
.aplayer-info {
  padding: 14px 7px 0 10px;
}

.aplayer-music {
  flex-grow: 1;
  overflow: visible;
  cursor: pointer;
  position: relative;
  height: 20px;
}

.aplayer-title {
  font-size: 14px;
  display: inline-block;
  white-space: nowrap;
  animation: aplayer-title-scroll 15s linear infinite;
  padding-right: 20px;
}

.aplayer-author {
  font-size: 12px;
  color: #666;
  display: inline-block;
  white-space: nowrap;
  animation: aplayer-author-scroll 15s linear infinite;
  padding-right: 20px;
}

@keyframes aplayer-title-scroll {
  0% {
    transform: translateX(0);
  }
  100% {
    transform: translateX(-100%);
  }
}

@keyframes aplayer-author-scroll {
  0% {
    transform: translateX(0);
  }
  100% {
    transform: translateX(-100%);
  }
}

.aplayer-music:hover .aplayer-title,
.aplayer-music:hover .aplayer-author {
  animation-play-state: running;
}

.aplayer-title,
.aplayer-author {
  animation-play-state: paused;
}

.aplayer-lrc {
  margin-bottom: 10px;
  height: 46px;
  overflow: hidden;
}

.aplayer-lrc-contents p {
  font-size: 14px !important;
  font-weight: 500 !important;
  color: #fff !important;
  opacity: 0.5;
  filter: blur(0.6px);
  transition: all 0.3s ease !important;
  line-height: 20px !important;
  margin: 0 !important;
  padding: 0 !important;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.6) !important;
}

.aplayer-lrc-contents p.aplayer-lrc-current {
  opacity: 1;
  filter: blur(0);
  font-size: 16px !important;
  color: #39c5bb !important;
}

#aplayer.lrc-only,
#aplayer.lrc-only .aplayer,
#aplayer.lrc-only .aplayer-body,
#aplayer.lrc-only .aplayer-info {
  background: transparent !important;
  box-shadow: none !important;
  border: none !important;
}
#aplayer.lrc-only .aplayer-pic,
#aplayer.lrc-only .aplayer-info .aplayer-music,
#aplayer.lrc-only .aplayer-controller,
#aplayer.lrc-only .aplayer-list,
#aplayer.lrc-only .aplayer-miniswitcher,
#aplayer.lrc-only .aplayer-notice {
  opacity: 0 !important;
  pointer-events: none !important;
  transition: opacity 0.3s ease;
}
#aplayer.lrc-only .aplayer-lrc {
  opacity: 1 !important;
  transition: opacity 0.3s ease;
}

</style>

