export const roomApi = (import.meta.env.VITE_ROOM_API || location.origin).replace(/\/$/, '')
const errors = {
  ROOM_FULL: '房间已满（最多 6 人），请稍后再试。', INVALID_INVITE: '邀请凭证无效、已撤销或已过期。',
  SESSION_EXPIRED: '会话已过期，请重新进入；私密房间需要再次提供邀请凭证。', UNAUTHORIZED: '会话失效，请重新进入。',
  RATE_LIMIT: '操作过于频繁，请稍后重试。', INVALID_NICKNAME: '请输入 1–24 字的昵称。',
  PRIVATE_ROOM: '这是私密房间，请填写房主提供的邀请凭证。', INVALID_ROOM_NUMBER: '请输入 8 位数字房间号。',
  ROOM_NOT_FOUND: '房间不存在，可能已被销毁或闲置 7 天自动销毁。', ROOM_EXPIRED: '房间闲置已满 7 天，已自动销毁。',
  ROOM_DESTROYED: '房主已销毁房间。', ROOM_ACCESS_CHANGED: '房间已改为私密，请使用邀请凭证重新进入。',
  INVALID_OWNER: '本地房主凭证无效。', INVALID_ROOM_NAME: '请输入 1–40 字的房间名称。',
  INVALID_VISIBILITY: '请选择公开或私密。', ROOM_LIMIT: '可创建的房间数量已达上限，请稍后再试。',
  SESSION_LIMIT: '房间会话数量已达上限，请稍后再试。', ORIGIN_DENIED: '当前网站地址未被房间服务允许，请联系站点管理员。',
  INTERNAL_ERROR: '房间服务暂时不可用，请稍后重试。', NOT_FOUND: '房间接口不可用，请确认后端已更新部署。',
}
export const roomError = error => errors[error.message] || (error instanceof TypeError ? '无法连接房间服务，请检查网络后重试。' : error.message) || '操作失败，请重试。'
export async function roomRequest(path, body = {}, token = '', method = 'POST') {
  const response = await fetch(`${roomApi}${path}`, {
    method, headers: { ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(method === 'POST' ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(15000), cache: 'no-store',
  })
  let result
  try { result = await response.json() } catch { throw new Error('房间服务响应异常，请确认后端地址和部署版本。') }
  if (!response.ok) throw new Error(result.error || 'INTERNAL_ERROR')
  return result
}
