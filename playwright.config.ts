import {defineConfig} from '@playwright/test'
export default defineConfig({
  testDir:'tests', workers:1, timeout:70000, expect:{timeout:15000},
  use:{channel:'msedge',baseURL:'http://127.0.0.1:4173',viewport:{width:1440,height:900}},
  webServer:{command:'npm run preview',url:'http://127.0.0.1:4173',reuseExistingServer:false}
})
