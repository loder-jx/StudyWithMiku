<template>
  <div class="private-room-host">
    <!-- Kept outside the collapsible panel: minimizing must not stop remote audio. -->
    <div class="room-audio" :class="{ 'panel-hidden': !visible }">
      <RoomMedia v-for="member in remoteMembers" :key="member.id" kind="audio" :stream="room.streams[member.id]?.audio" :muted="room.muted" :label="member.nickname + '的声音'" />
    </div>
    <Transition name="room-float">
      <section v-show="visible" ref="panel" class="private-room-panel" :class="{ expanded }" role="region" aria-label="多人自习室" tabindex="-1"
        @mouseenter="$emit('ui-enter')" @mouseleave="$emit('ui-leave')" @focusin="$emit('ui-enter')" @focusout="onFocusOut" @keydown.esc.stop="minimize">
        <header class="private-room-header">
          <div class="private-room-heading"><UsersRound :size="17" :stroke-width="1.6" /><h2>{{ room.currentRoom?.name || '多人自习室' }}</h2><span v-if="room.joined" class="room-count">{{ room.members.length }}/6</span><span v-else class="room-private-label">一起专注</span></div>
          <div class="room-window-actions">
            <button type="button" :title="expanded ? '还原窗口' : '展开窗口'" :aria-label="expanded ? '还原自习室窗口' : '展开自习室窗口'" @click="expanded = !expanded"><Minimize2 v-if="expanded" :size="15" /><Maximize2 v-else :size="15" /></button>
            <button type="button" :title="room.joined ? '收起窗口，继续通话' : '收起窗口'" aria-label="收起自习室" @click="minimize"><Minus :size="18" /></button>
          </div>
        </header>

        <nav class="room-tabs" role="tablist" aria-label="自习室页面">
          <button type="button" role="tab" :aria-selected="activeTab === 'room'" :class="{ active: activeTab === 'room' }" @click="activeTab = 'room'"><UsersRound :size="14" />自习室</button>
          <button type="button" role="tab" :aria-selected="activeTab === 'lobby'" :class="{ active: activeTab === 'lobby' }" @click="activeTab = 'lobby'"><LayoutGrid :size="14" />房间大厅</button>
          <button v-if="room.joined" type="button" role="tab" :aria-selected="activeTab === 'chat'" :class="{ active: activeTab === 'chat' }" @click="activeTab = 'chat'"><MessageSquare :size="14" />房间聊天<span v-if="unread" class="room-unread">{{ unread }}</span></button>
        </nav>

        <div v-if="visible && activeTab === 'lobby'" class="private-room-body"><RoomLobby :directory="directory" :room="room" @select="selectRoom" /><button type="button" class="room-recover" @click="$emit('settings')">前往房间设置，创建我的房间</button></div>
        <div v-show="activeTab === 'room'" class="private-room-body">
          <form v-if="!room.joined" class="room-lobby" @submit.prevent="room.enter">
            <div class="room-welcome"><span class="room-welcome-icon"><UsersRound :size="27" :stroke-width="1.3" /></span><h3>和朋友一起学习吧</h3><p>最多 6 人，可以只开语音，也可以安静陪伴。</p></div>
            <label class="room-field">昵称<input ref="nicknameInput" v-model="room.nickname" maxlength="24" required autocomplete="nickname" :disabled="room.connecting" placeholder="朋友怎么称呼你？" /></label>
            <label class="room-field">房间号<input v-model="room.roomNumber" inputmode="numeric" maxlength="8" pattern="[0-9]{8}" :disabled="room.connecting" placeholder="8 位数字，旧版邀请可留空" /></label>
            <label class="room-field" data-clarity-mask="true">邀请凭证<input v-model="room.invite" type="password" autocomplete="off" :disabled="room.connecting" placeholder="公开房间可留空，私密房间需填写" /></label>
            <button type="button" class="room-recover" @click="$emit('settings')">还没有房间？前往房间设置创建</button>
            <div v-if="room.camera" class="room-preview"><RoomMedia :stream="room.localStream" label="本地摄像头预览" /><span>只有你能看到</span></div>
            <div class="room-preview-controls">
              <button type="button" :class="{ selected: room.mic }" :aria-pressed="room.mic" @click="room.device('audio', !room.mic)"><Mic v-if="room.mic" :size="15" /><MicOff v-else :size="15" />{{ room.mic ? '关闭麦克风' : '测试麦克风' }}</button>
              <button type="button" :class="{ selected: room.camera }" :disabled="room.audioOnly" :aria-pressed="room.camera" @click="room.device('video', !room.camera)"><Video v-if="room.camera" :size="15" /><VideoOff v-else :size="15" />{{ room.camera ? '关闭预览' : '摄像头预览' }}</button>
            </div>
            <label class="room-audio-mode"><input type="checkbox" :checked="room.audioOnly" @change="room.setAudioOnly($event.target.checked)" /><span>仅音频模式<small>不发送或接收视频，更省流量</small></span></label>
            <p class="room-permission-note">麦克风与摄像头默认关闭，进入后也可以随时调整。</p>
            <button class="room-join" type="submit" :disabled="room.connecting">{{ room.connecting ? '正在加入…' : '进入自习室' }}<ArrowRight :size="16" /></button>
          </form>

          <template v-else>
            <div v-if="room.currentRoom" class="room-number-caption">{{ room.currentRoom.visibility === 'public' ? '公开房间' : '私密房间' }} · {{ room.currentRoom.number }}</div>
            <div class="room-presence"><span class="room-status-dot" :class="{ connected: room.status === '已连接' }"></span><span>{{ room.status }}</span><span class="room-presence-note">各自专注，也有人陪伴。</span></div>
            <div class="room-members" :class="{ spotlight: room.focus }">
              <article v-for="member in orderedMembers" :key="member.id" class="room-member" :class="{ focused: room.focus === member.id, offline: member.until }">
                <RoomMedia v-if="hasVideo(member)" :stream="member.id === room.id ? room.localStream : room.streams[member.id]?.video" :label="member.nickname + '的视频'" />
                <div v-else class="room-member-placeholder"><span>{{ Array.from(member.nickname)[0] }}</span><small>{{ member.until ? '等待重连…' : member.audioOnly ? '语音陪伴中' : '专注学习中' }}</small></div>
                <div class="room-member-footer">
                  <div class="room-member-caption"><span><Mic v-if="member.mic" :size="12" /><MicOff v-else :size="12" />{{ member.nickname }}{{ member.id === room.id ? '（我）' : '' }}</span><button v-if="member.id !== room.id && !room.audioOnly" type="button" :aria-label="(room.focus === member.id ? '缩小' : '放大') + member.nickname + '的画面'" :title="room.focus === member.id ? '回到网格' : '放大画面，高清优先'" @click="room.setFocus(room.focus === member.id ? null : member.id)"><Minimize2 v-if="room.focus === member.id" :size="13" /><Maximize2 v-else :size="13" /></button></div>
                  <p v-if="member.id !== room.id" class="room-member-quality">{{ connectionLabel(member) }}</p>
                </div>
              </article>
              <div v-for="seat in emptySeats" :key="'seat-' + seat" class="room-empty-seat"><Plus :size="18" :stroke-width="1" /><span>留个位置，等你一起</span></div>
            </div>
            <div class="room-toolbar" aria-label="通话控制">
              <button type="button" :class="{ selected: room.mic }" :aria-pressed="room.mic" :title="room.mic ? '关闭麦克风' : '开启麦克风'" @click="room.device('audio', !room.mic)"><Mic v-if="room.mic" :size="18" /><MicOff v-else :size="18" /><span>麦克风{{ room.mic ? '开' : '关' }}</span></button>
              <button type="button" :class="{ selected: room.camera }" :disabled="room.audioOnly" :aria-pressed="room.camera" :title="room.camera ? '关闭摄像头' : '开启摄像头'" @click="room.device('video', !room.camera)"><Video v-if="room.camera" :size="18" /><VideoOff v-else :size="18" /><span>摄像头{{ room.camera ? '开' : '关' }}</span></button>
              <button type="button" :class="{ selected: room.muted }" :aria-pressed="room.muted" :title="room.muted ? '恢复声音' : '输出静音'" @click="room.muted = !room.muted"><VolumeX v-if="room.muted" :size="18" /><Volume2 v-else :size="18" /><span>{{ room.muted ? '恢复声音' : '静音播放' }}</span></button>
              <button type="button" :class="{ selected: room.audioOnly }" :aria-pressed="room.audioOnly" title="仅音频，不发送或接收视频" @click="room.setAudioOnly(!room.audioOnly)"><Headphones :size="18" /><span>仅音频{{ room.audioOnly ? '开' : '关' }}</span></button>
              <button type="button" class="room-leave" title="退出房间并结束通话" @click="room.leave"><LogOut :size="18" /><span>离开</span></button>
            </div>
            <div class="room-inline-options"><button type="button" :aria-expanded="showDevices" @click="showDevices = !showDevices"><Settings2 :size="14" />设备与画质<ChevronUp v-if="showDevices" :size="13" /><ChevronDown v-else :size="13" /></button></div>
          </template>

          <div v-show="!room.joined || showDevices" class="room-device-settings">
            <label class="room-field">麦克风<select v-model="room.micDevice" @change="room.mic && room.device('audio', true)"><option value="">系统默认</option><option v-for="d in room.devices.filter(d => d.kind === 'audioinput')" :key="d.deviceId" :value="d.deviceId">{{ d.label || '麦克风' }}</option></select></label>
            <label class="room-field">摄像头<select v-model="room.cameraDevice" @change="room.camera && room.device('video', true)"><option value="">系统默认</option><option v-for="d in room.devices.filter(d => d.kind === 'videoinput')" :key="d.deviceId" :value="d.deviceId">{{ d.label || '摄像头' }}</option></select></label>
            <label class="room-field">发送清晰度<select :value="room.videoSettings.resolution" :disabled="room.videoSettingsBusy || room.audioOnly" @change="room.setVideoSettings({ resolution: $event.target.value })"><option v-for="option in VIDEO_RESOLUTIONS" :key="option.value" :value="option.value">{{ option.label }}</option></select></label>
            <label class="room-field">发送帧率<select :value="room.videoSettings.fps" :disabled="room.videoSettingsBusy || room.audioOnly" @change="room.setVideoSettings({ fps: Number($event.target.value) })"><option v-for="fps in VIDEO_FRAME_RATES" :key="fps" :value="fps">{{ fps }} FPS</option></select></label>
            <p class="room-device-note">{{ room.videoSettingsBusy ? '正在调整画质…' : '设置控制自己发送的画面上限，修改后自动保存。小画面保持省流，朋友放大时优先高清；设备或网络受限时可能降低。' }}</p>
            <p v-if="room.joined" class="room-device-note">{{ room.relay ? '语音中继可用' : '当前仅支持语音直连' }} · 视频最高 1080p30，随网络调整</p>
            <button v-if="room.joined" type="button" class="room-recover" @click="room.recover"><RefreshCw :size="12" />网络恢复后重新连接</button>
          </div>
          <div v-if="room.error" class="room-error" role="alert"><span>{{ room.error }}</span><button type="button" aria-label="关闭提示" @click="room.error = ''"><X :size="14" /></button></div>
        </div>
        <div v-if="room.joined" v-show="activeTab === 'chat'" class="private-room-body room-chat-page">
          <RoomChat ref="chatRef" :room="room" />
        </div>
        <p class="room-footnote">{{ room.joined ? '收起窗口后，仍会留在房间里。' : '使用房间号加入，或在大厅寻找自习伙伴。' }}</p>
      </section>
    </Transition>
  </div>
</template>

<script setup>
import { ref, computed, watch, nextTick } from 'vue'
import { UsersRound, Minus, Maximize2, Minimize2, Mic, MicOff, Video, VideoOff, Volume2, VolumeX, Headphones, LogOut, Plus, MessageSquare, Settings2, ChevronUp, ChevronDown, ArrowRight, RefreshCw, X, LayoutGrid } from 'lucide-vue-next'
import RoomMedia from './RoomMedia.vue'
import RoomChat from './RoomChat.vue'
import RoomLobby from './RoomLobby.vue'
import { VIDEO_RESOLUTIONS, VIDEO_FRAME_RATES } from '../room/videoSettings.js'
const props = defineProps({ room: { type: Object, required: true }, directory: { type: Object, required: true }, visible: Boolean })
const emit = defineEmits(['close', 'settings', 'ui-enter', 'ui-leave'])
const expanded = ref(false), showDevices = ref(false), activeTab = ref('room'), unread = ref(0), panel = ref(null), nicknameInput = ref(null), chatRef = ref(null)
const remoteMembers = computed(() => props.room.members.filter(member => member.id !== props.room.id && !member.until))
const orderedMembers = computed(() => [...props.room.members].sort((a, b) => Number(b.id === props.room.focus) - Number(a.id === props.room.focus)))
const emptySeats = computed(() => props.room.focus ? 0 : Math.max(0, 6 - props.room.members.length))
const hasVideo = member => !member.until && (member.id === props.room.id ? props.room.camera : !props.room.audioOnly && member.camera)
function selectRoom(number) { props.room.selectRoom(number); activeTab.value = 'room' }
function minimize() { props.room.setFocus(null); expanded.value = false; emit('close'); emit('ui-leave') }
function onFocusOut(event) { if (!event.currentTarget.contains(event.relatedTarget)) emit('ui-leave') }
function connectionLabel(member) {
  if (member.until) return '等待朋友回来'
  const status = props.room.diagnostics[member.id] || {}
  if (status.audio === 'failed' || status.audio === 'disconnected') return '语音连接正在恢复'
  if (props.room.audioOnly || member.audioOnly) return '仅音频连接'
  if (status.video === 'failed' || status.video === 'disconnected') return '视频暂不可用，仅语音连接'
  return member.camera ? status.quality || '画面连接中…' : ''
}
watch(() => props.visible, async value => {
  if (!value) return
  activeTab.value = 'room'
  await nextTick()
  if (props.room.joined || activeTab.value === 'lobby') panel.value?.focus({ preventScroll: true })
  else nicknameInput.value?.focus({ preventScroll: true })
}, { immediate: true })
watch(activeTab, async value => {
  if (value !== 'chat') return
  unread.value = 0
  await nextTick()
  chatRef.value?.scrollToBottom()
})
watch(() => props.room.joined, value => { if (!value) { activeTab.value = 'room'; unread.value = 0 } })
watch(() => props.room.chat.at(-1)?.id, () => { if (!props.visible || activeTab.value !== 'chat') unread.value++ })
</script>

<style scoped>
.private-room-panel { position: fixed; top: 112px; right: 24px; width: 410px; max-width: calc(100vw - 32px); max-height: calc(100dvh - 200px); z-index: 1500; display: flex; flex-direction: column; color: white; background: rgba(25,27,34,.64); backdrop-filter: blur(28px); -webkit-backdrop-filter: blur(28px); border: 1px solid rgba(255,255,255,.2); border-radius: 18px; box-shadow: 0 16px 50px #00000030; overflow: hidden; outline: none; }
.private-room-panel.expanded { top: 100px; bottom: 90px; right: 32px; width: min(940px,calc(100vw - 64px)); max-height: none; }
.private-room-header { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 16px 18px; border-bottom: 1px solid rgba(255,255,255,.1); flex-shrink: 0; }
.private-room-heading { display: flex; align-items: center; gap: 8px; min-width: 0; }
.private-room-heading > svg { color: #a4e4df; }
.private-room-heading h2 { font-size: .92rem; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.room-number-caption { color: #a4e4df; font-size: .72rem; margin-bottom: 10px; }
.room-window-actions, .room-count { flex-shrink: 0; }
.room-count, .room-private-label { color: rgba(255,255,255,.48); font-size: .68rem; }
.room-count { background: rgba(255,255,255,.08); border-radius: 6px; padding: 2px 7px; color: #a4e4df; }
.room-window-actions { display: flex; gap: 5px; }
.room-window-actions button { background: transparent; border: none; color: rgba(255,255,255,.65); width: 28px; height: 28px; display: grid; place-items: center; border-radius: 6px; cursor: pointer; }
.room-window-actions button:hover { background: rgba(255,255,255,.1); color: white; }
.room-tabs { display: flex; gap: 5px; padding: 10px 18px 0; flex-shrink: 0; }
.room-tabs button { display: flex; align-items: center; gap: 6px; padding: 8px 14px; border: 1px solid transparent; background: transparent; color: rgba(255,255,255,.55); font-size: .74rem; border-radius: 8px; cursor: pointer; transition: background .15s, color .15s; }
.room-tabs button:hover { background: rgba(255,255,255,.06); color: rgba(255,255,255,.85); }
.room-tabs button.active { color: #8be4dd; background: rgba(57,197,187,.12); border-color: rgba(57,197,187,.3); }
.private-room-body { padding: 18px; overflow-y: auto; overscroll-behavior: contain; min-height: 0; scrollbar-width: thin; scrollbar-color: #ffffff30 transparent; }
.room-welcome { text-align: center; padding: 8px 0 20px; }
.room-welcome-icon { width: 52px; height: 52px; margin: 0 auto 12px; display: grid; place-items: center; color: #ace5df; border: 1px solid rgba(255,255,255,.15); background: rgba(255,255,255,.04); border-radius: 50%; }
.room-welcome h3 { font-size: 1.05rem; font-weight: 400; margin-bottom: 8px; }
.room-welcome p { color: rgba(255,255,255,.5); font-size: .73rem; line-height: 1.8; }
.room-field { display: flex; flex-direction: column; gap: 8px; font-size: .75rem; color: rgba(255,255,255,.7); min-width: 0; margin-bottom: 14px; }
.room-field input, .room-field select { width: 100%; min-width: 0; border: 1px solid rgba(255,255,255,.2); border-radius: 8px; color: white; background: rgba(0,0,0,.12); padding: 10px 12px; font: inherit; }
.room-field input::placeholder { color: rgba(255,255,255,.3); font-size: .73rem; }
.room-field select option { background: #303039; color: white; }
.room-preview { aspect-ratio: 16/9; overflow: hidden; border-radius: 10px; background: #00000040; position: relative; margin-bottom: 12px; }
.room-preview > span { position: absolute; bottom: 8px; left: 10px; font-size: .65rem; color: #ffffffb0; }
.room-preview-controls { display: flex; gap: 8px; margin: 4px 0 18px; }
.room-preview-controls button { display: flex; justify-content: center; align-items: center; gap: 7px; flex: 1; padding: 10px 5px; border-radius: 8px; background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.15); color: rgba(255,255,255,.75); font-size: .73rem; cursor: pointer; }
.room-audio-mode { display: flex; align-items: center; gap: 10px; cursor: pointer; font-size: .8rem; }
.room-audio-mode input { width: 15px; height: 15px; accent-color: #39c5bb; }
.room-audio-mode small { display: block; font-size: .67rem; color: rgba(255,255,255,.4); margin-top: 4px; }
.room-permission-note { color: rgba(255,255,255,.4); font-size: .67rem; line-height: 1.8; margin: 15px 0 10px; }
.room-join { display: flex; align-items: center; justify-content: center; gap: 8px; width: 100%; padding: 12px; border: 1px solid rgba(57,197,187,.5); border-radius: 8px; background: rgba(57,197,187,.2); color: #a4efea; font-size: .84rem; cursor: pointer; transition: background .2s; }
.room-join:hover { background: rgba(57,197,187,.3); }
.room-presence { display: flex; align-items: center; gap: 6px; font-size: .65rem; color: rgba(255,255,255,.5); margin-bottom: 12px; }
.room-status-dot { height: 5px; width: 5px; background: #ffffff40; border-radius: 50%; }
.room-status-dot.connected { background: #60d3a0; }
.room-presence-note { margin-left: auto; color: rgba(255,255,255,.35); }
.room-members { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 9px; }
.room-member { aspect-ratio: 4/3; position: relative; background: rgba(0,0,0,.2); border: 1px solid rgba(255,255,255,.1); border-radius: 10px; overflow: hidden; min-width: 0; isolation: isolate; }
.room-member > :deep(.media-surface) { position: absolute; inset: 0; width: 100%; height: 100%; }
.room-member.focused { grid-column: 1/-1; aspect-ratio: 16/9; }
.room-member.offline { opacity: .55; }
.room-member-placeholder { height: 100%; display: flex; align-items: center; flex-direction: column; justify-content: center; gap: 7px; padding-bottom: 20px; }
.room-member-placeholder > span { width: 39px; height: 39px; display: grid; place-items: center; border-radius: 50%; font-size: 1.1rem; font-weight: 300; color: rgba(255,255,255,.8); background: rgba(255,255,255,.1); border: 1px solid rgba(255,255,255,.08); }
.room-member-placeholder > small { font-size: .6rem; color: rgba(255,255,255,.35); }
.room-member-footer { position: absolute; bottom: 0; left: 0; right: 0; padding: 18px 8px 6px; background: linear-gradient(to bottom, transparent, rgba(0,0,0,.48)); display: flex; flex-direction: column; gap: 3px; pointer-events: none; }
.room-member-caption { display: flex; justify-content: space-between; gap: 4px; align-items: center; min-height: 16px; }
.room-member-caption > span { display: flex; gap: 4px; align-items: center; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-size: .65rem; }
.room-member-caption > span svg { flex-shrink: 0; color: rgba(255,255,255,.6); }
.room-member-caption button { flex-shrink: 0; padding: 2px; border: none; background: transparent; color: #ffffffa0; display: flex; cursor: pointer; pointer-events: auto; }
.room-member-quality { font-size: .5rem; color: #ffffff90; text-overflow: ellipsis; white-space: nowrap; overflow: hidden; line-height: 1.5; margin: 0; }
.room-empty-seat { aspect-ratio: 4/3; display: flex; flex-direction: column; gap: 8px; align-items: center; justify-content: center; color: rgba(255,255,255,.22); border: 1px dashed rgba(255,255,255,.12); border-radius: 10px; }
.room-empty-seat span { font-size: .6rem; }
.room-toolbar { display: flex; align-items: stretch; justify-content: space-between; gap: 5px; margin-top: 15px; padding: 10px 0 12px; border-top: 1px solid rgba(255,255,255,.08); border-bottom: 1px solid rgba(255,255,255,.08); }
.room-toolbar button { display: flex; flex: 1; flex-direction: column; align-items: center; justify-content: center; gap: 7px; color: rgba(255,255,255,.65); font-size: .59rem; padding: 9px 3px; background: transparent; border: 1px solid transparent; border-radius: 8px; cursor: pointer; white-space: nowrap; }
.room-toolbar button:hover { background: rgba(255,255,255,.06); }
.room-toolbar button.selected, .room-preview-controls button.selected { color: #8be4dd; border-color: rgba(57,197,187,.3); background: rgba(57,197,187,.1); }
.room-toolbar .room-leave { color: #ffaba9; }
.room-inline-options { display: flex; justify-content: flex-end; padding-top: 12px; }
.room-inline-options button { display: flex; align-items: center; gap: 6px; background: transparent; border: none; color: rgba(255,255,255,.6); font-size: .72rem; cursor: pointer; padding: 4px 0; }
.room-unread { font-size: .6rem; color: #82ded7; background: rgba(57,197,187,.18); border-radius: 8px; padding: 1px 6px; }
.room-device-settings { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 0 10px; padding-top: 17px; }
.room-device-settings .room-field { font-size: .68rem; }
.room-device-settings select { padding: 8px; }
.room-device-note { grid-column: 1/-1; font-size: .63rem; color: rgba(255,255,255,.4); line-height: 1.7; }
.room-recover { display: flex; align-items: center; gap: 6px; color: #8bd1cd; background: transparent; border: none; padding: 8px 0 0; font-size: .65rem; cursor: pointer; grid-column: 1/-1; }
.room-chat-page { display: flex; flex-direction: column; overflow: hidden; height: clamp(300px, calc(100dvh - 330px), 560px); }
.room-chat-page :deep(.room-chat) { display: flex; flex-direction: column; flex: 1; min-height: 0; }
.room-chat-page :deep(.chat-messages-wrapper) { flex: 1; max-height: none; min-height: 0; }
.private-room-panel.expanded .private-room-body { flex: 1; }
.private-room-panel.expanded .room-chat-page { height: auto; }
.room-error { background: #f8c89510; border: 1px solid #f8c89530; border-radius: 8px; padding: 10px; color: #f2c99e; display: flex; gap: 8px; align-items: center; margin-top: 12px; font-size: .72rem; line-height: 1.7; }
.room-error > span { flex: 1; }
.room-error > button { border: none; background: none; color: inherit; display: flex; cursor: pointer; }
.room-footnote { padding: 10px 18px; font-size: .6rem; color: rgba(255,255,255,.35); border-top: 1px solid rgba(255,255,255,.07); flex-shrink: 0; }
.expanded .room-members { grid-template-columns: repeat(3,minmax(0,1fr)); }
.expanded .room-member.focused { grid-column: 1/-1; }
.expanded .room-toolbar { max-width: 480px; margin-left: auto; margin-right: auto; }
.room-audio { position: fixed; z-index: 1550; bottom: 90px; right: 24px; display: flex; flex-direction: column; gap: 4px; max-width: calc(100vw - 48px); }
button, input, select { font-family: inherit; }
button:disabled { opacity: .35; cursor: not-allowed; }
button:focus-visible, input:focus-visible, select:focus-visible { outline: 2px solid #39c5bb; outline-offset: 3px; }
.room-float-enter-active, .room-float-leave-active { transition: opacity .2s, transform .2s; }
.room-float-enter-from, .room-float-leave-to { opacity: 0; transform: translateY(8px); }
@media (max-width: 600px) {
  .private-room-panel, .private-room-panel.expanded { top: 102px; right: 12px; width: calc(100vw - 24px); max-width: none; bottom: auto; max-height: calc(100dvh - 184px); border-radius: 15px; }
  .private-room-panel.expanded { bottom: 82px; max-height: none; }
  .private-room-header { padding: 12px 14px; }
  .private-room-body { padding: 14px; }
  .expanded .room-members { grid-template-columns: repeat(2,minmax(0,1fr)); }
  .room-member.focused { aspect-ratio: 4/3; }
}
@media (max-height: 540px) and (orientation: landscape) {
  .private-room-panel, .private-room-panel.expanded { top: 12px; bottom: 12px; max-height: none; width: min(620px,calc(100vw - 120px)); right: 12px; }
  .room-members { grid-template-columns: repeat(3,minmax(0,1fr)); }
}
@media (prefers-reduced-motion: reduce) { .room-float-enter-active, .room-float-leave-active { transition: none; } }
</style>
