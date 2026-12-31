import {test,expect,type Page} from '@playwright/test'

async function desktop(page:Page,mode:'available'|'none'|'error'|'bad-signature'|'delayed'='available',automatic=false){
  await page.addInitScript(({mode,automatic})=>{
    localStorage.setItem("mermaid-studio.update.auto.v1",String(automatic))
    const state={calls:[] as string[],closed:[] as number[],resolve:null as null|((x:unknown)=>void)}
    Object.assign(window,{isTauri:true,__updateMock:state})
    let callbackId=0;const callbacks=new Map<number,(x:unknown)=>void>()
    const metadata={rid:7,currentVersion:"0.2.0",version:"0.3.0",body:"更新图表导航",rawJson:{}}
    const invoke=async(cmd:string,args:any={})=>{
      state.calls.push(cmd)
      if(cmd==="plugin:app|version")return "0.2.0"
      if(cmd==="startup_file")return null
      if(cmd==="plugin:updater|check"){
        if(mode==="none")return null
        if(mode==="error")throw Error("network unavailable")
        if(mode==="delayed")return new Promise(resolve=>state.resolve=resolve)
        return metadata
      }
      if(cmd==="plugin:updater|download"){
        args.onEvent.onmessage({event:"Started",data:{contentLength:100}})
        args.onEvent.onmessage({event:"Progress",data:{chunkLength:100}})
        args.onEvent.onmessage({event:"Finished"})
        if(mode==="bad-signature")throw Error("signature verification failed")
        return 8
      }
      if(cmd==="plugin:updater|install")return null
      if(cmd==="plugin:resources|close"){state.closed.push(args.rid);return null}
      if(cmd==="plugin:window|inner_size")return {width:1120,height:720}
      if(cmd==="plugin:window|outer_position")return {x:100,y:80}
      if(cmd==="plugin:window|scale_factor")return 1
      if(cmd==="plugin:event|listen")return ++callbackId
      return null
    }
    Object.assign(window,{__TAURI_INTERNALS__:{invoke,metadata:{currentWindow:{label:"main"},currentWebview:{label:"main",windowLabel:"main"}},transformCallback:(f:(x:unknown)=>void)=>{callbacks.set(++callbackId,f);return callbackId},unregisterCallback:(id:number)=>callbacks.delete(id),runCallback:(id:number,value:unknown)=>callbacks.get(id)?.(value)},__TAURI_EVENT_PLUGIN_INTERNALS__:{unregisterListener:()=>{}}})
  },{mode,automatic})
  await page.goto('/')
}
const calls=(page:Page)=>page.evaluate(()=>(window as any).__updateMock.calls as string[])

test('下载校验与安装分离，Windows 不重复重启',async({page})=>{
  await desktop(page)
  await page.getByLabel('检查更新',{exact:true}).click()
  await expect(page.getByLabel('软件更新')).toContainText('0.3.0')
  await page.getByRole('button',{name:'下载安装包',exact:true}).click()
  await expect(page.getByLabel('软件更新')).toContainText('已下载并校验')
  expect(await calls(page)).not.toContain("plugin:updater|install")
  await page.getByLabel('关闭更新').click();await page.getByLabel('检查更新',{exact:true}).click()
  await page.getByRole('button',{name:'安装更新',exact:true}).click()
  await expect.poll(async()=>(await calls(page)).filter(x=>x==="plugin:updater|install").length).toBe(1)
  expect(await calls(page)).not.toContain("plugin:process|restart")
  expect(await calls(page)).not.toContain("plugin:updater|download_and_install")
})

test('所有图表有未保存编辑时拦截安装',async({page})=>{
  await desktop(page)
  await page.getByLabel('新建图表',{exact:true}).click()
  await page.locator('.file-tabs .name').first().click()
  await page.getByLabel('检查更新',{exact:true}).click()
  await page.getByRole('button',{name:'下载安装包',exact:true}).click()
  await page.getByRole('button',{name:'安装更新',exact:true}).click()
  await expect(page.getByLabel('软件更新')).toContainText('仍有未保存的图表')
  expect(await calls(page)).not.toContain("plugin:updater|install")
})

test('签名校验失败不提供安装并释放资源',async({page})=>{
  await desktop(page,'bad-signature')
  await page.getByLabel('检查更新',{exact:true}).click();await page.getByRole('button',{name:'下载安装包',exact:true}).click()
  await expect(page.getByLabel('软件更新')).toContainText('下载或签名校验失败')
  await expect(page.getByRole('button',{name:'安装更新',exact:true})).toHaveCount(0)
  await expect.poll(()=>page.evaluate(()=>(window as any).__updateMock.closed)).toContain(7)
  expect(await calls(page)).not.toContain("plugin:updater|install")
})

for(const mode of ['none','error'] as const)test(`启动静默检查：${mode}`,async({page})=>{
  await desktop(page,mode,true)
  expect((await calls(page)).filter(x=>x==="plugin:updater|check")).toHaveLength(0)
  await expect.poll(async()=>(await calls(page)).filter(x=>x==="plugin:updater|check").length,{timeout:9000}).toBe(1)
  await expect(page.getByLabel('软件更新')).not.toBeVisible()
  await page.getByLabel('检查更新',{exact:true}).click()
  await expect(page.getByLabel('软件更新')).toContainText(mode==='none'?'已是最新版本':'检查失败')
  await page.getByLabel('启动时自动检查更新').uncheck()
  expect(await page.evaluate(()=>localStorage.getItem("mermaid-studio.update.auto.v1"))).toBe("false")
})

test('关闭弹窗后迟到的检查结果不弹窗也不泄漏资源',async({page})=>{
  await desktop(page,'delayed')
  await page.getByLabel('检查更新',{exact:true}).click()
  await expect.poll(async()=>(await calls(page)).filter(x=>x==="plugin:updater|check").length).toBe(1)
  await page.getByLabel('关闭更新').click()
  await page.evaluate(()=>(window as any).__updateMock.resolve({rid:77,currentVersion:"0.2.0",version:"0.3.0",rawJson:{}}))
  await expect.poll(()=>page.evaluate(()=>(window as any).__updateMock.closed)).toContain(77)
  await expect(page.getByLabel('软件更新')).not.toBeVisible()
})

test('自动发现更新时弹窗展示说明并提供 GitHub Release 入口',async({page})=>{
  await desktop(page,'available',true)
  const dialog=page.getByLabel('软件更新')
  await expect(dialog).toBeVisible({timeout:9000})
  await expect(dialog).toContainText('更新图表导航')
  await expect(dialog.locator('.release-link')).toHaveAttribute('href','https://github.com/LambdaRippleVII/mermaid-studio/releases/tag/v0.3.0')
})
