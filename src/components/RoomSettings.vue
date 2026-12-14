<template>
  <section class="room-management">
    <div class="directory-heading"><div><h3>房间设置</h3><p>创建一个小小的空间，和朋友一起专注。</p></div><button type="button" :disabled="directory.busy" @click="directory.refreshOwned">刷新</button></div>
    <p class="directory-note">每个浏览器身份仅可创建 1 个房间，最多容纳 6 人。房间信息和管理凭证保存在此浏览器；清除网站数据或更换浏览器后，无法管理原房间。</p>
    <form v-if="!directory.owned" class="directory-form" @submit.prevent="directory.create(name, visibility)">
      <label>房间名称<input v-model="name" required maxlength="40" placeholder="例如：今晚一起自习" :disabled="directory.busy" /></label>
      <fieldset :disabled="directory.busy"><legend>谁可以进入</legend><label class="visibility-choice"><input v-model="visibility" type="radio" value="public" /><span>公开<small>展示在大厅，知道房间号即可进入</small></span></label><label class="visibility-choice"><input v-model="visibility" type="radio" value="private" /><span>私密<small>不出现在大厅，需房间号和邀请凭证</small></span></label></fieldset>
      <button class="directory-primary" type="submit" :disabled="directory.busy">{{ directory.busy ? '正在处理…' : '创建房间' }}</button>
    </form>
    <template v-else>
      <article class="owned-room-card"><span class="directory-badge">{{ directory.owned.visibility === 'public' ? '公开房间' : '私密房间' }}</span><h4>{{ directory.owned.name }}</h4><div class="room-number-line"><strong>{{ directory.owned.number }}</strong><button type="button" @click="copy(directory.owned.number, '房间号')">复制房间号</button></div><p>{{ directory.owned.memberCount }}/6 人在线</p><button class="directory-primary" type="button" :disabled="directory.busy" @click="$emit('select', directory.owned.number, directory.invitation)">{{ room.joined && room.roomNumber === directory.owned.number ? '返回我的房间' : room.joined ? '离开当前房间并加入我的房间' : '进入我的房间' }}</button></article>
      <label class="directory-label">房间可见性<select :value="directory.owned.visibility" :disabled="directory.busy" @change="directory.update($event.target.value)"><option value="public">公开 · 在大厅展示</option><option value="private">私密 · 仅凭邀请进入</option></select></label>
      <p class="directory-note">改为私密后，通过公开入口加入的成员会被移出，需使用邀请凭证重新进入。</p>
      <label class="directory-label" data-clarity-mask="true">邀请凭证<input :value="directory.invitation" :type="showInvite ? 'text' : 'password'" readonly autocomplete="off" /></label>
      <div class="directory-actions"><button type="button" @click="showInvite = !showInvite">{{ showInvite ? '隐藏凭证' : '显示凭证' }}</button><button type="button" @click="copy(directory.invitation, '邀请凭证')">复制凭证</button><button type="button" @click="copyLink">复制邀请链接</button></div>
      <p class="directory-note">邀请链接包含房间号与凭证。凭证仅用于加入房间，不包含房主的管理权限。</p>
      <div class="room-expiry"><p>最近活动：{{ formatDate(directory.owned.lastActiveAt) }}</p><p>若持续闲置，将于 {{ formatDate(directory.owned.expiresAt) }} 自动销毁。有人在线时会持续延后；仅查看大厅或设置不会延长。</p></div>
      <div class="room-danger"><p>销毁后所有成员会离开，房间聊天与邀请失效。</p><button v-if="!confirmDestroy" type="button" class="directory-danger" :disabled="directory.busy" @click="confirmDestroy = true">销毁房间</button><div v-else class="directory-actions"><button type="button" class="directory-danger" :disabled="directory.busy" @click="destroy">确认销毁 {{ directory.owned.number }}</button><button type="button" :disabled="directory.busy" @click="confirmDestroy = false">取消</button></div></div>
    </template>
    <p class="directory-note">除常驻的「公共自习室」外，连续 7 天没有成员在线的房间会自动销毁，之后可重新创建。</p>
    <p v-if="directory.error" class="directory-error" role="alert">{{ directory.error }}</p>
    <p v-if="directory.notice" class="directory-notice" role="status">{{ directory.notice }}</p>
    <p v-if="copyStatus" class="directory-notice" role="status">{{ copyStatus }}</p>
  </section>
</template>

<script setup>
import { ref, onMounted } from 'vue'
const props = defineProps({ directory: { type: Object, required: true }, room: { type: Object, required: true } })
defineEmits(['select'])
const name = ref(''), visibility = ref('private'), showInvite = ref(false), confirmDestroy = ref(false), copyStatus = ref('')
const formatDate = value => new Date(value).toLocaleString('zh-CN', { hour12: false })
async function copy(value, label) {
  try { await navigator.clipboard.writeText(value); copyStatus.value = `${label}已复制。` }
  catch { copyStatus.value = '复制失败，请手动选中并复制房间号或凭证。' }
}
function copyLink() {
  const url = new URL(location.href)
  url.hash = new URLSearchParams({ room: props.directory.owned.number, invite: props.directory.invitation }).toString()
  return copy(url.href, '邀请链接')
}
async function destroy() {
  const number = props.directory.owned.number
  if (await props.directory.destroy()) {
    if (props.room.roomNumber === number) props.room.leave()
    confirmDestroy.value = false
  }
}
onMounted(() => props.directory.refreshOwned())
</script>

<style src="../room/directory.css"></style>
