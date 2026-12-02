import { ref, onBeforeUnmount } from 'vue'
import { roomApi, roomRequest, roomError } from './api.js'

const storageKey = `study_room_owner_v1:${roomApi}`
const randomSecret = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), n => n.toString(16).padStart(2, '0')).join('')

export function useRoomDirectory() {
  const owned = ref(null), busy = ref(false), error = ref(''), notice = ref('')
  const rooms = ref([]), loading = ref(false), lobbyError = ref(''), nextOffset = ref(null), loaded = ref(false)
  const invitation = ref('')
  function readIdentity() {
    const text = localStorage.getItem(storageKey)
    if (!text) return null
    let value
    try { value = JSON.parse(text) } catch { throw new Error('本地房间数据损坏，无法读取房主凭证。') }
    if (!/^[a-f0-9]{64}$/.test(value?.ownerToken) || !/^[a-f0-9]{64}$/.test(value?.inviteToken)) throw new Error('本地房间数据损坏，无法读取房主凭证。')
    return value
  }
  function writeIdentity(value) {
    try { localStorage.setItem(storageKey, JSON.stringify(value)) }
    catch { throw new Error('无法保存本地房间数据，请允许浏览器存储后重试。') }
    owned.value = value.room || null
    invitation.value = value.inviteToken
  }
  async function identity() {
    const obtain = () => {
      const saved = readIdentity()
      if (saved) return saved
      const value = { ownerToken: randomSecret(), inviteToken: randomSecret(), room: null }
      // Persist credentials before creating anything remotely, so a retry is recoverable.
      writeIdentity(value)
      return value
    }
    return navigator.locks ? navigator.locks.request(storageKey, obtain) : obtain()
  }
  async function manage(fn) {
    if (busy.value) return
    busy.value = true; error.value = ''; notice.value = ''
    try { return await fn() } catch (e) { error.value = roomError(e) }
    finally { busy.value = false }
  }
  function refreshOwned() {
    return manage(async () => {
      const saved = readIdentity()
      if (!saved) { owned.value = null; invitation.value = ''; return }
      const result = await roomRequest('/api/rooms/owned', {}, saved.ownerToken)
      if (saved.room && !result.room) notice.value = '原房间已销毁或闲置满 7 天自动销毁，现在可以创建新房间。'
      writeIdentity({ ...saved, room: result.room })
    })
  }
  function create(name, visibility) {
    return manage(async () => {
      const saved = await identity()
      const result = await roomRequest('/api/rooms/create', { name, visibility, invite: saved.inviteToken }, saved.ownerToken)
      writeIdentity({ ...saved, room: result.room })
      notice.value = '房间已创建，房间信息和凭证已保存在此浏览器。'
    })
  }
  function update(visibility) {
    return manage(async () => {
      const saved = readIdentity()
      if (!saved?.room) throw new Error('ROOM_NOT_FOUND')
      const result = await roomRequest('/api/rooms/update', { number: saved.room.number, visibility }, saved.ownerToken)
      writeIdentity({ ...saved, room: result.room })
      notice.value = visibility === 'private' ? '已改为私密，通过公开入口加入的成员需凭邀请重新进入。' : '已改为公开，可在房间大厅找到。'
    })
  }
  function destroy() {
    return manage(async () => {
      const saved = readIdentity()
      if (!saved?.room) throw new Error('ROOM_NOT_FOUND')
      try { await roomRequest('/api/rooms/destroy', { number: saved.room.number }, saved.ownerToken) }
      catch (e) { if (e.message !== 'ROOM_NOT_FOUND') throw e }
      writeIdentity({ ...saved, room: null })
      notice.value = '房间已销毁，可以重新创建一个房间。'
      return true
    })
  }
  async function refreshLobby(more = false) {
    if (loading.value || (more && nextOffset.value === null)) return
    loading.value = true; lobbyError.value = ''
    try {
      const result = await roomRequest(`/api/rooms/list?offset=${more ? nextOffset.value : 0}`, {}, '', 'GET')
      rooms.value = more ? [...new Map([...rooms.value, ...result.rooms].map(room => [room.number, room])).values()] : result.rooms
      nextOffset.value = result.nextOffset; loaded.value = true
    } catch (e) { lobbyError.value = roomError(e) }
    finally { loading.value = false }
  }
  function syncLocal(event) {
    if (event && event.key !== storageKey && event.key !== null) return
    try {
      const saved = readIdentity()
      owned.value = saved?.room || null; invitation.value = saved?.inviteToken || ''
    } catch (e) { error.value = roomError(e) }
  }
  syncLocal()
  window.addEventListener('storage', syncLocal)
  onBeforeUnmount(() => window.removeEventListener('storage', syncLocal))
  return { owned, invitation, busy, error, notice, rooms, loading, lobbyError, nextOffset, loaded, refreshOwned, create, update, destroy, refreshLobby }
}
