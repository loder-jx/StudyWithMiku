<template>
  <section class="room-directory">
    <div class="directory-heading"><div><h3>房间大厅</h3><p>选一个公开房间，一起安静学习。</p></div><button type="button" :disabled="directory.loading" @click="directory.refreshLobby()">{{ directory.loading ? '刷新中…' : '刷新' }}</button></div>
    <form class="directory-search" @submit.prevent="joinNumber"><label class="directory-label">通过房间号进入<input v-model="number" inputmode="numeric" pattern="[0-9]{8}" maxlength="8" required placeholder="8 位数字房间号" /></label><button class="directory-primary" type="submit">{{ room.joined ? '切换房间' : '前往加入' }}</button></form>
    <p class="directory-note">公开房间无需邀请；私密房间在加入时填写邀请凭证。带「常驻」标记的公共自习室不会自动销毁，随时可以进入。{{ room.joined ? '选择其他房间将结束当前通话。' : '加入前可以设置昵称和设备。' }}</p>
    <p v-if="directory.lobbyError" class="directory-error" role="alert">{{ directory.lobbyError }}</p>
    <p v-else-if="!directory.loaded && directory.loading" class="directory-empty" role="status">正在寻找自习伙伴…</p>
    <p v-else-if="directory.loaded && !directory.rooms.length" class="directory-empty">暂时没有公开房间。可以在「房间设置」创建一个。</p>
    <div class="public-room-list"><article v-for="entry in directory.rooms" :key="entry.number" class="public-room-card" :class="{ permanent: entry.permanent }"><div><h4>{{ entry.name }}<span v-if="entry.permanent" class="directory-badge public-room-permanent">常驻</span></h4><p><span>{{ entry.number }}</span><span>{{ entry.memberCount }}/6 人在线</span></p></div><button type="button" :disabled="entry.memberCount >= 6 && !(room.joined && room.roomNumber === entry.number)" @click="$emit('select', entry.number)">{{ room.joined && room.roomNumber === entry.number ? '返回房间' : entry.memberCount >= 6 ? '已满员' : room.joined ? '切换加入' : '加入' }}</button></article></div>
    <button v-if="directory.nextOffset !== null" type="button" class="directory-more" :disabled="directory.loading" @click="directory.refreshLobby(true)">加载更多</button>
    <p v-if="directory.rooms.length" class="directory-note">大厅每 30 秒刷新一次，实际人数以进入时为准。</p>
  </section>
</template>

<script setup>
import { ref, onMounted, onBeforeUnmount } from 'vue'
const props = defineProps({ directory: { type: Object, required: true }, room: { type: Object, required: true } })
const emit = defineEmits(['select'])
const number = ref('')
let refresh
function joinNumber() { if (/^\d{8}$/.test(number.value.trim())) emit('select', number.value.trim()) }
onMounted(() => {
  void props.directory.refreshLobby()
  refresh = setInterval(() => { if (document.visibilityState === 'visible') void props.directory.refreshLobby() }, 30000)
})
onBeforeUnmount(() => clearInterval(refresh))
</script>

<style src="../room/directory.css"></style>
