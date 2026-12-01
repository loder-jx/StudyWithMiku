export const VIDEO_RESOLUTIONS = [
  { value: 'auto', label: '自动（最高 1080p）', width: 1920, height: 1080 },
  { value: '360', label: '360p · 省流', width: 640, height: 360 },
  { value: '480', label: '480p', width: 854, height: 480 },
  { value: '720', label: '720p · 高清', width: 1280, height: 720 },
  { value: '1080', label: '1080p · 全高清', width: 1920, height: 1080 },
]
export const VIDEO_FRAME_RATES = [10, 15, 24, 30]
export function normalizeVideoSettings(value = {}) {
  return {
    resolution: VIDEO_RESOLUTIONS.some(item => item.value === value?.resolution) ? value.resolution : 'auto',
    fps: VIDEO_FRAME_RATES.includes(Number(value?.fps)) ? Number(value.fps) : 30,
  }
}
export function captureConstraints(value) {
  const settings = normalizeVideoSettings(value)
  const size = VIDEO_RESOLUTIONS.find(item => item.value === settings.resolution)
  return { width: { ideal: size.width, max: size.width }, height: { ideal: size.height, max: size.height }, frameRate: { ideal: settings.fps, max: settings.fps } }
}
