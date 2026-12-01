<template>
  <section class="room-chat" aria-label="房间聊天">
    <div v-if="!room.joined" class="room-chat-empty">
      <MessageCircle :size="30" :stroke-width="1.3" aria-hidden="true" />
      <p>和朋友一起，安静学习。</p>
      <span>加入自习室后，可以在这里聊天。</span>
      <button type="button" @click="$emit('join')">打开多人自习室</button>
    </div>
    <ChatPanel v-else ref="panel" :messages="messages" :current-user-id="room.id" :current-username="room.nickname"
      :is-logged-in="true" :is-authenticated="room.status === '已连接'" :is-connected="room.status === '已连接'"
      :online-count="room.members.length" :send-message="sendMessage" :chat-error="notice"
      :show-popout="false" :detect-location="false" :preserve-timestamps="true" storage-prefix="private_room_chat"
      history-label="消息最多保留 7 天 · 最近 100 条" />
  </section>
</template>

<script setup>
import { ref, computed } from 'vue'
import { MessageCircle } from 'lucide-vue-next'
import ChatPanel from './ChatPanel.vue'
const props = defineProps({ room: { type: Object, required: true } })
defineEmits(['join'])
const panel = ref(null), notice = ref('')
const messages = computed(() => props.room.chat.map(entry => ({
  id: entry.id, userId: entry.memberId, username: entry.nickname,
  content: entry.text, createdAt: new Date(entry.at).toISOString(),
})))
function sendMessage(text) {
  if (text.length > 1000) { notice.value = '消息过长，请缩短后发送（含回复引用最多 1000 字）。'; return false }
  if (props.room.status !== '已连接' || !props.room.send({ type: 'chat', text })) {
    notice.value = '连接正在恢复，消息已保留，请稍后重试。'
    return false
  }
  notice.value = ''
  return true
}
defineExpose({ scrollToBottom: () => panel.value?.jumpToBottom() })
</script>

<style scoped>
.room-chat { color: white; font-size: .82rem; min-width: 0; display: flex; flex-direction: column; flex: 1; min-height: 0; height: 100%; }
.room-chat :deep(.chat-container) { min-height: 0; flex: 1; }
.room-chat :deep(.chat-messages-wrapper) { min-height: 0; max-height: none; }
.room-chat :deep(.chat-message-meta) { flex-wrap: wrap; overflow: visible; gap: .3rem .5rem; }
.room-chat :deep(.chat-message-name) { flex-shrink: 1; min-width: 0; }
.room-chat-empty { flex: 1; min-height: 210px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: .9rem; color: rgba(255,255,255,.55); text-align: center; }
.room-chat-empty p { color: rgba(255,255,255,.9); }
.room-chat-empty span { font-size: .75rem; line-height: 1.7; }
.room-chat-empty button { margin-top: .5rem; border: 1px solid rgba(57,197,187,.4); color: #8de5de; background: rgba(57,197,187,.12); padding: .65rem 1rem; border-radius: 8px; cursor: pointer; font: inherit; }
.room-chat-empty button:focus-visible { outline: 2px solid #39c5bb; outline-offset: 3px; }
</style>
