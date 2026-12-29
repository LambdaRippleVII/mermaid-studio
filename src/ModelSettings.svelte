<script lang="ts">
  import { models,displayTokens,type Preferences,type Provider, type Entry } from './providers.svelte'
  import { isDesktop, windowsIntegration } from './desktop'
  type Action = "defaults" | "add" | "remove"
  let pending = $state<Action | null>(null)
  let result = $state("")
  let failed = $state(false)
  async function integrate(action: Action) {
    if (!isDesktop || pending) return
    pending = action
    result = ""
    failed = false
    try {
      result = await windowsIntegration(action) || (action === "defaults" ? "已打开默认应用设置。" : "操作已完成。")
    } catch (cause) {
      failed = true
      result = cause instanceof Error ? cause.message : String(cause)
    } finally { pending = null }
  }
  function switchPage(title: string) {
    page = title
    dialog.querySelector(".detail")?.scrollTo(0, 0)
  }
  let dialog: HTMLDialogElement
  let prefs=$state<Preferences>(models.draft())
  let draft=$derived(prefs.providers)
  let page=$state("模型服务")
  const pages=["模型服务","全局提示词","角色","操作系统"]
  let choices=$derived(draft.flatMap(p=>p.entries.map(e=>({id:e.id,label:p.name+" / "+(e.displayName||e.model)}))))
  function levels(){return ["low","medium","high","xhigh","max","off"].map(label=>({id:String(crypto.randomUUID()),label,value:label==="off"?"none":label}))}
  let providerId = $state('')
  let entryId = $state('')
  let error = $state('')
  let current = $derived(draft.find(p => p.id === providerId))
  let entry = $derived(current?.entries.find(e => e.id === entryId))

  export function open() {
    if (dialog.open) return
    prefs=models.draft();page=pages[0];if(!pending){result="";failed=false}
    for(const p of prefs.providers)for(const m of p.entries){m.contextWindow=displayTokens(m.contextWindow);m.maxTokens=displayTokens(m.maxTokens)}
    entryId = models.selected
    providerId = draft.find(p => p.entries.some(e => e.id === entryId))?.id ?? draft[0]?.id ?? ''
    error = ''
    dialog.showModal()
  }

  function select(p?: Provider) {
    providerId = p?.id ?? ''
    entryId = p?.entries[0]?.id ?? ''
    error = ''
  }
  function newEntry(): Entry { return { id: crypto.randomUUID(), model: '' } }
  function addProvider() {
    const p = { id: crypto.randomUUID(), name: '', baseURL: '', entries: [newEntry()] }
    draft.push(p)
    select(p)
  }
  function removeProvider(p: Provider) {
    prefs.providers = draft.filter(item => item.id !== p.id)
    select(prefs.providers[0])
  }
  function addEntry(p: Provider) {
    const e = newEntry()
    p.entries.push(e)
    entryId = e.id
    error = ''
  }
  function removeEntry(p: Provider) {
    p.entries = p.entries.filter(e => e.id !== entryId)
    select(p)
  }
  function address(p: Provider, next: string) {
    if (next !== p.baseURL) p.credential = undefined
    p.baseURL = next
  }
  function setKey(p: Provider, value: string) {
    p.credential = { address: p.baseURL, value }
  }
  function save() {
    try {
      if(entryId&&!prefs.roleId)prefs.selected=entryId;models.save(prefs)
      dialog.close()
    } catch (e) { error = e instanceof Error ? e.message : '保存失败。' }
  }
</script>

<dialog class="settings" bind:this={dialog} aria-labelledby="settings-title" onclose={() => { prefs=models.draft(); error = '' }}>
  <div class="bar">
    <h3 id="settings-title">设置</h3>
    <button type="button" aria-label="关闭" onclick={() => dialog.close()}>×</button>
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
        <div class="row"><strong>自定义角色</strong><button disabled={!choices.length} onclick={()=>prefs.roles.push({id:crypto.randomUUID(),name:"",modelId:entryId||choices[0].id,prompt:""})}>新增角色</button></div>
        <p>从助手输入框下方切换。默认 Agent 可自由选模型，角色使用固定模型。</p>
        {#each prefs.roles as role,i (role.id)}<article>
          <div class="pair"><label>角色名称<input bind:value={role.name}/></label><label>绑定模型<select bind:value={role.modelId}>{#each choices as item}<option value={item.id}>{item.label}</option>{/each}</select></label></div>
          <label>角色提示词<textarea rows="5" bind:value={role.prompt}></textarea></label>
          <button class="danger" onclick={()=>prefs.roles.splice(i,1)}>删除角色</button>
        </article>{:else}<p>{choices.length?"还没有自定义角色。":"请先添加服务商和模型。"}</p>{/each}
      {:else}
        <div class="row"><h3>模型服务</h3><button type="button" class="add" onclick={addProvider}>新增服务商</button></div>
        <div class="providers" role="group" aria-label="切换服务商">
          {#each draft as provider (provider.id)}
            <button type="button" data-testid="provider-item" aria-pressed={provider.id === providerId} onclick={() => select(provider)}>{provider.name || "未命名服务商"}</button>
          {/each}
        </div>
        {#if current}
        {const p = $derived(current)}
        {#key p.id}
          <div class="row"><strong>兼容 OpenAI 的服务商</strong>
            <button type="button" class="danger" onclick={() => removeProvider(p)}>删除服务商</button>
          </div>
          <label>服务商名称<input bind:value={p.name} placeholder="例如：本地推理" /></label>
          <label>接口地址<input type="url" placeholder="https://api.example.com/v1" value={p.baseURL} oninput={e => address(p, e.currentTarget.value)} /></label>
          <label>API 密钥<input type="password" autocomplete="new-password" placeholder="可选" disabled={!p.baseURL.trim()} value={p.credential?.value ?? ''} oninput={e => setKey(p, e.currentTarget.value)} /></label>
          <p>密钥仅在本次运行有效。更换接口地址后请重新输入。</p>
          <div class="row models"><strong>模型</strong>
            <button type="button" onclick={() => addEntry(p)}>新增模型</button>
          </div>
          {#if p.entries.length}
            <label>当前模型<select bind:value={entryId} data-testid="model-entry">
              {#each p.entries as item, i (item.id)}
                <option value={item.id}>{item.displayName || item.model || `未命名模型 ${i+1}`}</option>
              {/each}
            </select></label>
          {:else}<p>添加模型后即可在图表助手中使用此服务商。</p>{/if}
          {#if entry}
            {const m = $derived(entry)}
            {#key m.id}
              <div class="pair"><label>显示名称<input bind:value={m.displayName} placeholder="默认使用调用名称"/></label><label>调用名称<input bind:value={m.model} placeholder="API 模型 ID"/></label></div>
              <div class="pair"><label>上下文窗口<input bind:value={m.contextWindow} placeholder="1M"/></label><label>最大输出 Token<input bind:value={m.maxTokens} placeholder="128K"/></label></div>
              <p>支持 K、M 或整数。留空使用服务商默认值。</p>
              <div class="checks"><label><input type="checkbox" checked disabled/>文本</label><label><input type="checkbox" bind:checked={m.vision}/>图片识别</label>
              <label><input type="checkbox" checked={!!m.reasoning} onchange={e=>{m.reasoning=e.currentTarget.checked;if(m.reasoning&&!m.levels?.length)m.levels=levels()}}/>支持思考</label></div>
              {#if m.reasoning}
                <div class="row"><strong>思考档位</strong><button onclick={()=>m.levels=levels()}>恢复默认</button></div>
                <p>左侧为档位名称，右侧为 reasoning_effort 参数值。仅保留接口支持的档位。</p>
                {#each m.levels??[] as l,i (l.id)}<div class="row tier"><input aria-label={`档位 ${i+1}`} bind:value={l.label}/><input aria-label={`API 参数值 ${i+1}`} bind:value={l.value}/><button aria-label={`删除档位 ${i+1}`} onclick={()=>m.levels?.splice(i,1)}>×</button></div>{/each}
                <button onclick={()=>m.levels=[...(m.levels??[]),{id:crypto.randomUUID(),label:"",value:""}]}>新增档位</button>
              {/if}
              <button type="button" class="danger" onclick={() => removeEntry(p)}>删除模型</button>
            {/key}
          {/if}
        {/key}
      {:else}
        <p class="empty">暂无服务商。选择“新增服务商”，填写接口地址和模型名称。</p>
        {/if}
      {/if}
    </div>
  </div>
  {#if error}<p role="alert">{error}</p>{/if}
  <div class="actions">
    <button type="button" onclick={() => dialog.close()}>取消</button>
    <button type="button" class="save" onclick={save}>保存</button>
  </div>
</dialog>

<style>
  .settings{--line:#dce4e7;--accent:#087a72;--muted:#546572;box-sizing:border-box;width:min(892px,95vw);max-height:94dvh;padding:0;border:1px solid var(--line);border-radius:12px;background:#fff;color:#20313f;font:14px/1.55 "Microsoft YaHei UI","Noto Sans SC",sans-serif;box-shadow:0 16px 56px #12263824}
  .settings[open]{display:flex;flex-direction:column}.settings::backdrop{background:#11243d55}
  .settings :is(button,input,select,textarea){font:inherit;color:inherit;background:#fff;border:1px solid #cedadc;box-sizing:border-box;padding:6px 10px;border-radius:6px;min-width:0;min-height:34px}
  .settings button{white-space:nowrap;cursor:pointer;font-size:13px}.settings button:disabled{opacity:.5;cursor:default}
  .settings button:not(:disabled):hover{background:#eff7f6;color:#065f58;border-color:#a7cdca}.settings :focus-visible{outline:2px solid var(--accent);outline-offset:1px}
  .bar,.row,.actions,.inline,.providers,.checks,.checks label{display:flex;align-items:center;gap:8px}.bar,.row{justify-content:space-between}
  .bar,.actions{padding:12px 20px}.bar{border-bottom:1px solid var(--line)}.bar button{border:0;font-size:22px;line-height:1}
  .settings h3{font-size:16px;line-height:1.5;margin:0}.bar h3{font-size:18px}
  .workspace{display:grid;grid-template-columns:172px minmax(0,1fr);min-height:0;height:min(660px,72dvh)}
  .sources,.detail{overflow:auto;overscroll-behavior:contain}.sources{padding:16px 12px;background:#f7f9fa;border-right:1px solid var(--line)}
  .sources button{display:block;width:100%;margin-bottom:4px;border-color:transparent;background:none;color:#495b68;text-align:left;font-size:14px}
  .settings button[aria-pressed=true]{color:#066961;background:#ddf3ee;font-weight:600;border-color:transparent}
  .detail{padding:20px 24px;min-width:0}.detail p{font-size:13px;color:var(--muted);margin:6px 0 12px}.providers{flex-wrap:wrap;padding:12px 0 16px}.providers button{max-width:100%;overflow:hidden;text-overflow:ellipsis}
  .settings .add{color:var(--accent)}.settings .danger{color:#a63238;border-color:transparent}.settings .danger:hover{color:#a63238;background:#fff4f3}
  .settings label{font-size:13px;color:#405361}.detail>label,article>label{display:block;margin:8px 0}
  .settings :is(input:not([type=checkbox]),select,textarea){display:block;width:100%;margin:4px 0 0;font-size:14px;background:#f7f9fa;color:#1d3040}
  .settings input:disabled{opacity:.6}.settings textarea{resize:vertical;min-height:80px;line-height:1.7}
  .models,article{margin:16px 0 8px;padding-top:16px;border-top:1px solid var(--line)}
  .pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin:8px 0}
  .checks{gap:20px;margin:12px 0 16px;flex-wrap:wrap}.checks input{min-height:0;width:16px;height:16px;accent-color:var(--accent);margin:0}
  .settings .tier input{margin:0}.tier{margin:6px 0}.tier button{flex:none;border-color:transparent}.inline{flex-wrap:wrap}
  .feedback:not(:empty){margin:16px 0;color:#05665f;overflow-wrap:anywhere}.settings .failed,.settings [role=alert]{color:#a12c36;overflow-wrap:anywhere}.settings [role=alert]{padding:8px 20px;margin:0}
  .actions{border-top:1px solid var(--line);justify-content:end}.actions button{min-width:76px}.actions .save{color:white;background:var(--accent);border-color:var(--accent)}.actions .save:hover:not(:disabled){color:white;background:#055f59}
  @media(max-width:660px){.workspace{grid-template-columns:1fr;grid-template-rows:auto minmax(0,1fr)}.sources{display:flex;gap:4px;overflow:auto;padding:8px;border-bottom:1px solid var(--line);border-right:0}.sources button{margin:0;flex:none;width:auto}.detail{padding:16px}.checks{gap:8px}.pair{grid-template-columns:1fr}}
</style>
