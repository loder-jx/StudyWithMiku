import Clarity from '@microsoft/clarity'

const projectId = (import.meta.env.VITE_CLARITY_PROJECT_ID || '').trim()
let initialized = false

export function initClarity() {
  if (!import.meta.env.PROD || !projectId || initialized) return
  // Invitation links carry an access credential. Wait until it leaves the URL.
  if (new URLSearchParams(location.hash.slice(1)).has('invite')) return
  Clarity.init(projectId)
  initialized = true
}
