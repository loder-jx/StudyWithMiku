import { createApp } from 'vue'
import App from './App.vue'
import './style.css'
import { initClarity } from './services/clarity.js'
// Remove the original site's unbounded background-video cache once on migration.
if ('caches' in window && !localStorage.getItem('private_room_cache_v1')) {
  caches.delete('video-cache').then(() => localStorage.setItem('private_room_cache_v1', '1')).catch(() => {})
}
createApp(App).mount('#app')
initClarity()
