<script lang="ts">
  import {onDestroy} from 'svelte'
  import {models,displayTokens,type Preferences,type Provider,type Entry} from './providers.svelte'
  import {isDesktop,windowsIntegration} from './desktop'
  import {chat,listModels,testConnection} from './transport'
  import ModelEntry from './ModelEntry.svelte'
  type Action="defaults"|"add"|"remove"
  let dialog:HTMLDialogElement
  let prefs=$state<Preferences>(models.draft()), page=$state("模型服务"), error=$state("")
  let pending=$state<Action|null>(null),result=$state(""),failed=$state(false)
  const pages=["模型服务","全局提示词","角色","操作系统"]
  let draft=$derived(prefs.providers)
  let choices=$derived(draft.flatMap(p=>p.entries.map(e=>({id:e.id,label:p.name+" / "+(e.displayName||e.model)}))))
  let expanded=$state.raw(new Set<string>())
  let chooser=$state(""), loading=$state(false), query=$state(""), loadError=$state("")
  let available=$state.raw<string[]>([]), chosen=$state.raw(new Set<string>()), health=$state.raw(new Map<string,{state:"unknown"|"ok"|"error";message?:string;latency?:number}>())
  let request:AbortController|undefined, sequence=0, session=0
  let chatTesting=$state<string>('')
  let filtered=$derived(available.filter(id=>id.toLocaleLowerCase().includes(query.toLocaleLowerCase())))
  function newEntry(model=""):Entry{return {id:crypto.randomUUID(),model}}
  function expand(id:string){expanded=new Set([...expanded,id])}
  function toggle(id:string,open:boolean){const next=new Set(expanded);open?next.add(id):next.delete(id);expanded=next}
  function cancelModels(){sequence++;request?.abort();request=undefined;chooser="";loading=false;query="";loadError="";available=[];chosen=new Set()}
  function close(){cancelModels();dialog.close()}
  function resetDraft(){session++;cancelModels();expanded=new Set();prefs=models.draft();error=""}
  onDestroy(()=>{session++;cancelModels()})
  export function open(){
    if(dialog.open)return
    resetDraft();page=pages[0];if(!pending){result="";failed=false}
    for(const p of prefs.providers)for(const m of p.entries){m.contextWindow=displayTokens(m.contextWindow);m.maxTokens=displayTokens(m.maxTokens)}
    dialog.showModal()
  }
  function switchPage(title:string){cancelModels();page=title;dialog.querySelector(".detail")?.scrollTo(0,0)}
  function addProvider(){const p:Provider={id:crypto.randomUUID(),name:"",baseURL:"",entries:[newEntry()]};draft.push(p);expand(p.id);error=""}
  function removeProvider(p:Provider){if(chooser===p.id)cancelModels();prefs.providers=draft.filter(item=>item.id!==p.id);toggle(p.id,false)}
  function addEntry(p:Provider){p.entries.push(newEntry());expand(p.id);error=""}
  function removeEntry(p:Provider,id:string){p.entries=p.entries.filter(e=>e.id!==id)}
  function address(p:Provider,next:string){if(next!==p.baseURL){if(chooser===p.id)cancelModels();p.credential=undefined;p.baseURL=next}}
  function setKey(p:Provider,value:string){if(chooser===p.id)cancelModels();p.credential={address:p.baseURL,value}}
  function credential(p:Provider){return p.credential?.address===p.baseURL?p.credential.value:""}
  function isHttp(p:Provider){try{return new URL(p.baseURL).protocol==="http:"}catch{return false}}
  function mark(p:Provider,state:"unknown"|"ok"|"error",message="",latency?:number){const next=new Map(health);next.set(p.id,{state,message,latency});health=next}
  async function test(p:Provider){const ctrl=new AbortController();mark(p,"unknown","正在测试…");try{const result=await testConnection({baseURL:p.baseURL,apiKey:credential(p)},ctrl.signal);mark(p,"ok",`可用 · ${result.models.length} 个模型`,result.latencyMs)}catch(cause){if(!ctrl.signal.aborted)mark(p,"error",cause instanceof Error?cause.message:String(cause))}}
  async function testChat(p:Provider){
    const entry=p.entries.find(item=>item.model.trim())
    if(!entry){mark(p,"error","请先填写至少一个模型调用 ID。",undefined);return}
    const ctrl=new AbortController(), started=performance.now();chatTesting=p.id;mark(p,"unknown",`正在测试聊天 · ${entry.displayName||entry.model}…`)
    try{
      const response=await chat({baseURL:p.baseURL,apiKey:credential(p),model:entry.model,maxTokens:64},{messages:[{role:"user",content:"请只回复：连接正常"}]},ctrl.signal)
      const content=response?.choices?.[0]?.message?.content
      if(typeof content!=='string'||!content.trim())throw Error("模型返回了空聊天消息。")
      mark(p,"ok",`聊天可用 · ${entry.displayName||entry.model}`,Math.round(performance.now()-started))
    }catch(cause){if(!ctrl.signal.aborted)mark(p,"error",cause instanceof Error?cause.message:String(cause),Math.round(performance.now()-started))}
    finally{if(chatTesting===p.id)chatTesting=''}
  }
  async function fetchModels(p:Provider){
    cancelModels();chooser=p.id;expand(p.id);loading=true
    const ctrl=new AbortController(),token=++sequence,opened=session,address=p.baseURL
    request=ctrl
    try{
      const ids=await listModels({baseURL:address,apiKey:credential(p)},ctrl.signal)
      if(ctrl.signal.aborted||token!==sequence||opened!==session||!dialog.open||p.baseURL!==address||!draft.some(item=>item.id===p.id))return
      available=[...new Set(ids.map(id=>id.trim()).filter(Boolean))].sort((a,b)=>a.localeCompare(b))
      if(!available.length)loadError="服务商未返回可用模型。"
    }catch(cause){if(!ctrl.signal.aborted&&token===sequence&&opened===session)loadError=cause instanceof Error?cause.message:String(cause)}
    finally{if(token===sequence){loading=false;request=undefined}}
  }
  function existing(p:Provider,id:string){return p.entries.some(e=>e.model.trim()===id)}
  function selectModel(id:string,checked:boolean){const next=new Set(chosen);checked?next.add(id):next.delete(id);chosen=next}
  function selectVisible(p:Provider){chosen=new Set([...chosen,...filtered.filter(id=>!existing(p,id))])}
  function importModels(p:Provider){
    const known=new Set(p.entries.map(e=>e.model.trim()))
    for(const id of available)if(chosen.has(id)&&!known.has(id)){p.entries.push(newEntry(id));known.add(id)}
    expand(p.id);cancelModels()
  }
  function save(){try{models.save(prefs);expanded=new Set();close()}catch(cause){error=cause instanceof Error?cause.message:"保存失败。"}}
  async function integrate(action:Action){
    if(!isDesktop||pending)return
    pending=action;result="";failed=false;const opened=session
    try{const message=await windowsIntegration(action);if(opened===session)result=message||"操作已完成。"}
    catch(cause){if(opened===session){failed=true;result=cause instanceof Error?cause.message:String(cause)}}
    finally{pending=null}
  }
</script>

<dialog class="settings" bind:this={dialog} aria-labelledby="settings-title" oncancel={close} onclose={resetDraft}>
  <div class="bar">
    <h3 id="settings-title">设置</h3>
    <button type="button" aria-label="关闭" onclick={close}>×</button>
  </div>
  <div class="workspace">
    <div class="sources" role="group" aria-label="设置分类">
      {#each pages as title}
        <button type="button" aria-pressed={page===title} onclick={()=>switchPage(title)}>{title}</button>
      {/each}
    </div>
    <div class="detail">
      {#if page===pages[3]}
        <h3>操作系统</h3>
        <p>以下操作仅适用于 Windows 桌面版。点击后立即执行，不受下方保存或取消影响。</p>
        {#if !isDesktop}<p class="feedback">请在 Windows 桌面程序中打开设置。</p>{/if}
        <article>
          <strong>默认应用</strong>
          <p>打开 Windows 设置，搜索 .mmd 并手动选择 Mermaid Studio。不会自动更改默认应用。</p>
          <button type="button" disabled={!isDesktop || !!pending} onclick={()=>integrate("defaults")}>打开默认应用设置</button>
        </article>
        <article>
          <strong>资源管理器的「新建」菜单</strong>
          <p>添加后，可在文件夹空白处右键新建 Mermaid 图表。移除菜单项不会删除已有图表。</p>
          <div class="inline">
            <button type="button" disabled={!isDesktop || !!pending} onclick={()=>integrate("add")}>添加到新建菜单</button>
            <button type="button" disabled={!isDesktop || !!pending} onclick={()=>integrate("remove")}>从新建菜单移除</button>
          </div>
        </article>
        <div aria-live="polite" class={["feedback",{failed}]}>{pending ? "正在执行…" : result}</div>
      {:else if page===pages[1]}
        <h3>全局提示词</h3><p>所有模型和角色共用。角色提示词会追加在全局提示词之后。</p>
        <label>全局系统提示词<textarea rows="12" bind:value={prefs.globalPrompt}></textarea></label>
      {:else if page===pages[2]}
        <div class="row"><strong>自定义角色</strong><button disabled={!choices.length} onclick={()=>prefs.roles.push({id:crypto.randomUUID(),name:"",modelId:choices[0].id,prompt:""})}>新增角色</button></div>
        <p>从助手输入框下方切换。默认 Agent 可自由选模型，角色使用固定模型。</p>
        {#each prefs.roles as role,i (role.id)}<article>
          <div class="pair"><label>角色名称<input bind:value={role.name}/></label><label>绑定模型<select bind:value={role.modelId}>{#each choices as item}<option value={item.id}>{item.label}</option>{/each}</select></label></div>
          <label>角色提示词<textarea rows="5" bind:value={role.prompt}></textarea></label>
          <button class="danger" onclick={()=>prefs.roles.splice(i,1)}>删除角色</button>
        </article>{:else}<p>{choices.length?"还没有自定义角色。":"请先添加服务商和模型。"}</p>{/each}
      {:else}
        <div class="row"><h3>模型服务</h3><button type="button" class="add" onclick={addProvider}>新增服务商</button></div>
        <p>展开服务商管理接口和全部模型。能力与思考档位由你按接口实际支持情况配置。</p>
        <div class="providers" aria-label="服务商列表">
        {#each draft as p (p.id)}
          <details class="provider" data-testid="provider-item" open={expanded.has(p.id)} ontoggle={e=>{toggle(p.id,e.currentTarget.open);if(!e.currentTarget.open&&chooser===p.id)cancelModels()}}>
            <summary><span>{p.name||"未命名服务商"}</span><small>{p.entries.length} 个模型 · {health.get(p.id)?.state==="ok"?"可用":health.get(p.id)?.state==="error"?"失败":"未测试"}</small></summary>
            <div class="provider-body">
              <div class="row"><strong>服务商连接</strong><button type="button" class="danger" onclick={()=>removeProvider(p)}>删除服务商</button></div>
              <label>服务商名称<input bind:value={p.name} placeholder="例如：本地推理"/></label>
              <label>接口地址<input type="url" placeholder="例如：http://127.0.0.1:8000/v1 或 https://api.example.com/v1" value={p.baseURL} oninput={e=>address(p,e.currentTarget.value)}/></label>
              <label>API 密钥<input type="password" autocomplete="new-password" placeholder="可选" disabled={!p.baseURL.trim()} value={credential(p)} oninput={e=>setKey(p,e.currentTarget.value)}/></label>
              <p>密钥仅在本次运行有效。更换接口地址后请重新输入。</p>{#if isHttp(p)}<p class="security-warning" role="note">HTTP 为明文传输，请只用于本机、内网或可信网络；API 密钥和图表内容可能被网络旁路看到。</p>{/if}{#if health.get(p.id)?.message}<p class={["health-detail",{failed:health.get(p.id)?.state==="error"}]} role="status">{health.get(p.id)?.message}{#if health.get(p.id)?.latency} · {health.get(p.id)?.latency} ms{/if}</p>{/if}
              <div class="row models"><strong>模型列表</strong><div class="inline"><button type="button" disabled={!p.baseURL.trim()||chatTesting===p.id} onclick={()=>test(p)}>测试连接</button><button type="button" disabled={!p.baseURL.trim()||!p.entries.length||!!chatTesting} onclick={()=>testChat(p)}>{chatTesting===p.id?"测试聊天中…":"测试聊天"}</button><button type="button" disabled={!p.baseURL.trim()} onclick={()=>fetchModels(p)}>获取可用模型</button><button type="button" onclick={()=>addEntry(p)}>新增模型</button></div></div>
              {#if chooser===p.id}
                <section class="model-picker" aria-label="可用模型选择">
                  <div class="row"><strong>选择要添加的模型</strong><button type="button" onclick={cancelModels}>取消获取</button></div>
                  {#if loading}<p role="status">正在获取模型列表…</p>{:else}
                    {#if loadError}<p role="alert">{loadError}</p>{/if}
                    {#if available.length}
                      <input aria-label="搜索可用模型" placeholder="搜索模型调用名称" bind:value={query}/>
                      <div class="row selection-actions"><small>已勾选 {chosen.size} 个</small><div class="inline"><button type="button" onclick={()=>selectVisible(p)}>全选当前结果</button><button type="button" onclick={()=>chosen=new Set()}>取消选择</button></div></div>
                      <div class="available-models">
                        {#each filtered as id (id)}
                          <label class="model-option"><input type="checkbox" aria-label={`选择模型 ${id}`} checked={existing(p,id)||chosen.has(id)} disabled={existing(p,id)} onchange={e=>selectModel(id,e.currentTarget.checked)}/><span>{id}</span>{#if existing(p,id)}<small>已添加</small>{/if}</label>
                        {:else}<p>没有匹配的模型。</p>{/each}
                      </div>
                      <div class="picker-actions"><button type="button" onclick={cancelModels}>取消</button><button type="button" disabled={!chosen.size} onclick={()=>importModels(p)}>添加选中模型</button></div>
                    {/if}
                  {/if}
                </section>
              {/if}
              <div class="model-cards">
                {#each p.entries as m,i (m.id)}<ModelEntry entry={m} index={i} remove={()=>removeEntry(p,m.id)}/>{:else}<p>还没有模型，可手动新增或从接口选择添加。</p>{/each}
              </div>
            </div>
          </details>
        {:else}<p class="empty">暂无服务商。选择“新增服务商”，填写接口地址和模型调用名称。</p>{/each}
        </div>
      {/if}
    </div>
  </div>
  {#if error}<p role="alert">{error}</p>{/if}
  <div class="actions">
    <button type="button" onclick={close}>取消</button>
    <button type="button" class="save" onclick={save}>保存</button>
  </div>
</dialog>

<style>
  .settings{--line:#dce4e7;--accent:#087a72;--muted:#546572;box-sizing:border-box;width:min(892px,95vw);max-height:94dvh;padding:0;border:1px solid var(--line);border-radius:12px;background:#fff;color:#20313f;font:14px/1.55 "Microsoft YaHei UI","Noto Sans SC",sans-serif;box-shadow:0 16px 56px #12263824}
  .settings[open]{display:flex;flex-direction:column}.settings::backdrop{background:#11243d55}
  .settings :is(button,input,select,textarea){font:inherit;color:inherit;background:#fff;border:1px solid #cedadc;box-sizing:border-box;padding:6px 10px;border-radius:6px;min-width:0;min-height:34px}
  .settings button{white-space:nowrap;cursor:pointer;font-size:13px}.settings button:disabled{opacity:.5;cursor:default}
  .settings button:not(:disabled):hover{background:#eff7f6;color:#065f58;border-color:#a7cdca}.settings :focus-visible{outline:2px solid var(--accent);outline-offset:1px}
  .bar,.row,.actions,.inline{display:flex;align-items:center;gap:8px}.bar,.row{justify-content:space-between}
  .bar,.actions{padding:12px 20px}.bar{border-bottom:1px solid var(--line)}.bar button{border:0;font-size:22px;line-height:1}
  .settings h3{font-size:16px;line-height:1.5;margin:0}.bar h3{font-size:18px}
  .workspace{display:grid;grid-template-columns:172px minmax(0,1fr);min-height:0;height:min(660px,72dvh)}
  .sources,.detail{overflow:auto;overscroll-behavior:contain}.sources{padding:16px 12px;background:#f7f9fa;border-right:1px solid var(--line)}
  .sources button{display:block;width:100%;margin-bottom:4px;border-color:transparent;background:none;color:#495b68;text-align:left;font-size:14px}
  .settings button[aria-pressed=true]{color:#066961;background:#ddf3ee;font-weight:600;border-color:transparent}
  .detail{padding:20px 24px;min-width:0}.detail p{font-size:13px;color:var(--muted);margin:6px 0 12px}.providers{display:block;padding:8px 0 16px}
  .settings .add{color:var(--accent)}.settings .danger{color:#a63238;border-color:transparent}.settings .danger:hover{color:#a63238;background:#fff4f3}
  .settings label{font-size:13px;color:#405361}.detail>label,article>label{display:block;margin:8px 0}
  .settings :is(input:not([type=checkbox]),select,textarea){display:block;width:100%;margin:4px 0 0;font-size:14px;background:#f7f9fa;color:#1d3040}
  .settings input:disabled{opacity:.6}.settings textarea{resize:vertical;min-height:80px;line-height:1.7}
  .models,article{margin:16px 0 8px;padding-top:16px;border-top:1px solid var(--line)}
  .pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin:8px 0}
  .inline{flex-wrap:wrap}
  .feedback:not(:empty){margin:16px 0;color:#05665f;overflow-wrap:anywhere}.security-warning{padding:8px 10px;border-radius:6px;background:#fff7df;color:#7b5a16!important;border:1px solid #f0d68d}.health-detail{padding:6px 8px;border-radius:6px;background:#f2f7f6}.health-detail.failed{background:#fff0ef;color:#a12d35!important}.settings .failed,.settings [role=alert]{color:#a12c36;overflow-wrap:anywhere}.settings [role=alert]{padding:8px 20px;margin:0}
  .actions{border-top:1px solid var(--line);justify-content:end}.actions button{min-width:76px}.actions .save{color:white;background:var(--accent);border-color:var(--accent)}.actions .save:hover:not(:disabled){color:white;background:#055f59}
  @media(max-width:660px){.workspace{grid-template-columns:1fr;grid-template-rows:auto minmax(0,1fr)}.sources{display:flex;gap:4px;overflow:auto;padding:8px;border-bottom:1px solid var(--line);border-right:0}.sources button{margin:0;flex:none;width:auto}.detail{padding:16px}.pair{grid-template-columns:1fr}}
  .provider{margin:10px 0;border:1px solid var(--line);border-radius:9px;background:white;overflow:clip}
  .provider>summary{cursor:pointer;padding:13px 14px;background:#f6f9f9;font-weight:600;color:#243d43;list-style-position:inside}.provider>summary small{float:right;font-weight:400;color:var(--muted);margin-left:8px}.provider>summary span{overflow-wrap:anywhere}
  .provider[open]>summary{border-bottom:1px solid var(--line)}.provider-body{padding:14px}.provider-body>label{display:block;margin:10px 0}.model-cards{display:grid;gap:12px}
  .model-picker{margin:12px 0;padding:12px;background:#f4faf8;border:1px solid #bfdfd7;border-radius:8px}.available-models{max-height:250px;overflow:auto;background:white;border:1px solid var(--line);border-radius:6px}.settings .model-option{display:flex;align-items:center;gap:8px;padding:7px 9px;margin:0}.model-option span{overflow-wrap:anywhere;min-width:0;flex:1}.model-option small{white-space:nowrap;color:var(--muted)}.settings .model-option input{width:16px;height:16px;min-height:0;accent-color:var(--accent)}.selection-actions{margin:8px 0}.picker-actions{display:flex;justify-content:end;gap:8px;margin-top:10px}
  @media(max-width:660px){.provider-body{padding:10px}.models,.selection-actions{align-items:flex-start;flex-wrap:wrap}}
</style>
