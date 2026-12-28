import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { createRouter, createWebHashHistory } from 'vue-router'
import Shell from './Shell.vue'
import './style.css'
const router = createRouter({
  history: createWebHashHistory(),
  routes: [{ path: '/:page?/:table?', component: Shell }],
})
createApp(Shell).use(router).use(createPinia()).mount('#root')
