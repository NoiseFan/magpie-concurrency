import { createApp } from 'vue'
import App from './App.vue'
import './style.css'

const endpoint = document.querySelector<HTMLMetaElement>('meta[name="snapshot"]')?.content
if (!endpoint)
  throw new Error('Missing Magpie snapshot endpoint')

createApp(App, { endpoint }).mount('#app')
