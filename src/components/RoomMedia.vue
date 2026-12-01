<template>
  <div class="media-surface">
    <video v-if="kind === 'video'" ref="element" autoplay muted playsinline :aria-label="label" />
    <audio v-else ref="element" autoplay :muted="muted" />
    <button v-if="blocked" class="play-again" @click="play">点击恢复{{ kind === 'audio' ? '声音' : '画面' }}</button>
  </div>
</template>
<script setup>
import { ref, watch, onMounted, onBeforeUnmount } from 'vue'
const props = defineProps({ stream: Object, kind: { type: String, default: 'video' }, muted: Boolean, label: String })
const element = ref(null), blocked = ref(false)
async function play() {
  if (!element.value || !props.stream) return
  try { await element.value.play(); blocked.value = false } catch { blocked.value = true }
}
function attach() { if (element.value) { element.value.srcObject = props.stream || null; void play() } }
function resume() { if (document.visibilityState === 'visible') void play() }
watch(() => props.stream, attach)
onMounted(() => { attach(); document.addEventListener('visibilitychange', resume) })
onBeforeUnmount(() => { document.removeEventListener('visibilitychange', resume); if (element.value) element.value.srcObject = null })
</script>

<style scoped>
.media-surface { position: relative; width: 100%; height: 100%; }
.media-surface video { width: 100%; height: 100%; object-fit: contain; display: block; }
.media-surface:has(audio) { height: auto; }
.play-again { position: absolute; bottom: 38px; left: 8px; z-index: 2; border: 1px solid #ffffff30; border-radius: 7px; color: white; background: #20232bcc; padding: 7px 10px; font: inherit; font-size: 11px; cursor: pointer; }
.media-surface:has(audio) .play-again { position: relative; bottom: auto; left: auto; }
.play-again:focus-visible { outline: 2px solid #39c5bb; outline-offset: 3px; }
</style>
