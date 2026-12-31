<script lang="ts">
  import {onMount,onDestroy} from 'svelte'
  import {check,type Update} from '@tauri-apps/plugin-updater'
  import {getVersion} from '@tauri-apps/api/app'
  import {isTauri} from '@tauri-apps/api/core'
  import {RefreshCw,Download,CircleAlert,X} from '@lucide/svelte'
  let {hasUnsaved=false}:{hasUnsaved?:boolean}=$props()
  const preference="mermaid-studio.update.auto.v1"
  const releaseBase="https://github.com/LambdaRippleVII/mermaid-studio/releases/tag/v"
  function enabled(){try{return localStorage.getItem(preference)!=="false"}catch{return true}}
  let automatic=$state(enabled()), currentVersion=$state("读取中…"), status=$state("待检查"), message=$state(""), progress=$state(0)
  let phase=$state<"idle"|"checking"|"downloading"|"ready"|"installing">("idle"), update=$state.raw<Update|null>(null)
  let dialog:HTMLDialogElement, destroyed=false, serial=0, popup=0
  let startup:ReturnType<typeof setTimeout>|undefined
  const busy=$derived(phase==="checking"||phase==="downloading"||phase==="installing")
  async function release(value:Update|null){if(value)try{await value.close()}catch{/* Already closed by the backend or app exit. */}}
  function preferenceChanged(value:boolean){automatic=value;try{localStorage.setItem(preference,String(value))}catch{};if(!value&&startup)clearTimeout(startup)}
  onMount(()=>{
    if(!isTauri()){currentVersion="Web 预览";return}
    void getVersion().then(v=>{if(!destroyed)currentVersion=v}).catch(()=>{if(!destroyed)currentVersion="未知"})
    startup=setTimeout(()=>{if(automatic&&!destroyed)void checkForUpdate(true)},5000)
  })
  onDestroy(()=>{destroyed=true;serial++;if(startup)clearTimeout(startup);if(phase!=="downloading"&&phase!=="installing"){const value=update;update=null;void release(value)}})
  export function open(){
    if(destroyed)return
    popup++;if(!dialog.open)dialog.showModal()
    if(!busy&&phase!=="ready"&&!update)void checkForUpdate(false)
  }
  function close(){if(phase==="installing")return;popup++;dialog.close()}
  async function checkForUpdate(silent:boolean){
    if(destroyed||busy)return
    if(!isTauri()){status="不可用";message="自动更新仅在 Windows 桌面版启用。";return}
    const token=++serial, view=popup
    phase="checking";status="正在检查";message="";progress=0
    const previous=update;update=null;await release(previous)
    if(destroyed||token!==serial)return
    try{
      const found=await check({timeout:15000})
      if(destroyed||token!==serial||view!==popup){await release(found);return}
      if(!found){status="已是最新版本";message=`当前版本 ${currentVersion} 已是最新。`;return}
      update=found;status="发现新版本";message="有新版本可用。查看更新内容后，可以下载安装包。"
      if(silent&&!dialog.open){try{dialog.showModal()}catch{/* Another modal is active. */}}
    }catch(error){if(!destroyed&&token===serial&&view===popup){status="检查失败";message=String(error instanceof Error?error.message:error)}}
    finally{if(!destroyed&&token===serial)phase="idle"}
  }
  async function download(){
    const value=update;if(!value||busy||phase==="ready")return
    const token=++serial;let received=0,total=0
    phase="downloading";status="正在下载";progress=0
    try{
      await value.download(event=>{
        if(destroyed||token!==serial)return
        if(event.event==="Started")total=event.data.contentLength??0
        if(event.event==="Progress"){received+=event.data.chunkLength;progress=total?Math.min(99,Math.round(received/total*100)):0}
        if(event.event==="Finished")status="正在校验签名"
      },{timeout:120000})
      if(destroyed||token!==serial){await release(value);return}
      progress=100;phase="ready";status="已下载并校验";message="安装器已准备好。安装前请保存所有图表，安装会关闭当前程序。"
    }catch(error){
      if(!destroyed&&token===serial){status="下载或签名校验失败";message=String(error instanceof Error?error.message:error);update=null;phase="idle"}
      await release(value)
    }
  }
  async function install(){
    const value=update;if(!value||phase!=="ready"||destroyed)return
    if(hasUnsaved){status="请先保存图表";message="仍有未保存的图表，请先保存所有文件，再返回安装更新。";return}
    phase="installing";status="正在启动安装器";message="Windows 安装器将关闭并更新程序，请稍候。"
    try{
      // On Windows install exits this process; calling relaunch would race the installer.
      await value.install()
      if(!destroyed){update=null;await release(value);status="安装器已启动";phase="idle"}else await release(value)
    }catch(error){if(!destroyed){status="安装失败";message=String(error instanceof Error?error.message:error);phase="ready"}else await release(value)}
  }
</script>
<dialog bind:this={dialog} aria-label="软件更新" class="update-dialog" oncancel={e=>{e.preventDefault();close()}} onclose={()=>popup++}>
  <div class="heading"><div class="mark"><RefreshCw size={19}/></div><div><strong>Mermaid Studio 更新</strong><small>当前版本 {currentVersion}</small></div><button aria-label="关闭更新" disabled={phase==="installing"} onclick={close}><X size={17}/></button></div>
  <div class="content">
    <span class={["badge",{quiet:!update}]} role="status">{update?`${status} · ${update.version}`:status}</span>
    <p>{message}</p>
    {#if update?.body}<section class="release-notes" aria-label="更新内容"><strong>更新内容</strong><pre>{update.body}</pre></section>{/if}
    {#if update}<a class="release-link" href={`${releaseBase}${encodeURIComponent(update.version)}`} target="_blank" rel="noreferrer">在 GitHub 查看完整 Release</a>{/if}
    {#if phase==="downloading"}<progress max="100" value={progress} aria-label="更新下载进度"></progress><small>{progress?`已下载 ${progress}%`:"正在接收安装包…"}</small>{/if}
    {#if hasUnsaved}<div class="notice"><CircleAlert size={16}/><span>有未保存的图表。可先下载安装包，保存后再安装。</span></div>{/if}
    <label class="automatic"><input type="checkbox" checked={automatic} onchange={e=>preferenceChanged(e.currentTarget.checked)}/>启动时自动检查更新</label>
    <small class="assurance">下载完成后验证签名，安装前再次确认，不会静默覆盖正在编辑的内容。</small>
  </div>
  <footer><button class="secondary" disabled={phase==="installing"} onclick={close}>稍后</button>{#if phase==="ready"}<button class="primary" onclick={install}>安装更新</button>{:else if update}<button class="primary" disabled={busy} onclick={download}><Download size={15}/>{phase==="downloading"?"正在下载…":"下载安装包"}</button>{:else}<button class="primary" disabled={busy} onclick={()=>checkForUpdate(false)}><RefreshCw size={15}/>{phase==="checking"?"正在检查…":"重新检查"}</button>{/if}</footer>
</dialog>
<style>
  .update-dialog{width:min(460px,92vw);padding:0;border:1px solid #d8e0e5;border-radius:14px;background:#fff;color:#24343b;box-shadow:0 24px 80px #132b3a3d}.update-dialog::backdrop{background:#132b3a72;backdrop-filter:blur(3px)}
  .heading{display:flex;align-items:center;gap:12px;padding:18px 20px;border-bottom:1px solid #e6ebee}.heading .mark{width:38px;height:38px;display:grid;place-items:center;color:#066961;background:#e2f4ef;border-radius:10px}.heading strong{display:block;font-size:16px}.heading small{display:block;margin-top:3px;color:#6a7b80}.heading button{margin-left:auto;display:grid;place-items:center;border:0;background:none;color:#63777e;padding:6px;cursor:pointer}.content{padding:20px;min-height:105px}.badge{display:inline-block;border-radius:999px;padding:4px 10px;color:#075e58;background:#e4f5f0;font-size:12px;font-weight:600}.badge.quiet{color:#50636a;background:#f0f3f4}.content p{margin:12px 0;color:#43565c;line-height:1.7}.release-notes{margin:14px 0;padding:12px;background:#f5f8f8;border:1px solid #dce6e6;border-radius:8px}.release-notes strong{font-size:13px}.release-notes pre{margin:7px 0 0;white-space:pre-wrap;overflow-wrap:anywhere;font:13px/1.65 inherit;color:#43565c}.release-link{display:inline-block;margin:0 0 14px;color:#087a72;text-decoration:underline;font-size:13px}.notice{display:flex;gap:8px;align-items:start;padding:10px;color:#765c27;background:#fff8e7;border-radius:8px;font-size:12px}.notice :global(svg){flex:none}footer{display:flex;justify-content:flex-end;gap:9px;padding:14px 20px;border-top:1px solid #e6ebee}footer button{display:flex;align-items:center;gap:7px;border-radius:7px;padding:8px 13px;font:inherit;font-size:13px;cursor:pointer}footer .secondary{border:1px solid #d4dfe2;background:white;color:#42555c}footer .primary{border:1px solid #087a72;background:#087a72;color:white}footer button:disabled{opacity:.55;cursor:default}
  .automatic{display:flex;align-items:center;gap:8px;margin-top:20px;font-size:13px;color:#43565c}.automatic input{accent-color:#087a72}.assurance{display:block;color:#6a7b80;margin-top:10px;line-height:1.6}progress{display:block;width:100%;height:7px;margin-bottom:8px;accent-color:#087a72}
</style>
