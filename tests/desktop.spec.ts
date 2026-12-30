import { test, expect, chromium } from '@playwright/test'
import { resolve } from 'node:path'
import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
test('Windows 内嵌工作台、Monaco 和 Mermaid 渲染', async () => {
  test.skip(process.platform!=='win32'||!process.env.STUDIO_DESKTOP,'仅在显式执行 Windows 冒烟测试时启动')
  const server=createServer()
  await new Promise<void>(ok=>server.listen(0,'127.0.0.1',ok))
  const {port}=server.address() as {port:number}
  await new Promise<void>(ok=>server.close(()=>ok()))
  const app=spawn('src-tauri/target/debug/mermaid-studio.exe',[resolve('tests/project/first.mmd')],{env:{...process.env,WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:`--remote-debugging-address=127.0.0.1 --remote-debugging-port=${port}`}})
  try{
    const url=`http://127.0.0.1:${port}`
    await expect.poll(async()=>fetch(url+'/json/version').then(r=>r.ok).catch(()=>false),{timeout:20000}).toBe(true)
    const browser=await chromium.connectOverCDP(url)
    try{
      const ctx=browser.contexts()[0]
      const page=ctx.pages()[0]??await ctx.waitForEvent('page')
      await page.waitForURL('http://tauri.localhost/**',{timeout:10000})
      await expect(page.locator('.monaco-editor').first()).toBeVisible()
      await expect(page.locator('.drawing svg')).toContainText('确认')
      const viewport=await page.evaluate(()=>({w:innerWidth,h:innerHeight}));expect(viewport.w).toBeGreaterThanOrEqual(900);expect(viewport.w).toBeLessThanOrEqual(1600);expect(viewport.h).toBeGreaterThanOrEqual(580);expect(viewport.h).toBeLessThanOrEqual(1000)
      await expect(page.locator('.code h2')).toHaveText('first.mmd')
      expect(await page.evaluate(()=> '__TAURI_INTERNALS__' in window)).toBe(true)
      await page.getByRole('button',{name:'新建图表'}).click()
      await expect(page.locator('.drawing svg')).toContainText('开始')
    }finally{await browser.close()}
  }finally{app.kill()}
})
