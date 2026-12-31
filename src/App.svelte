<script lang="ts">
  import { onMount, tick } from 'svelte'
  import { getCurrentWindow } from '@tauri-apps/api/window'
  import UpdateCenter from './UpdateCenter.svelte'
  import { LogicalSize, LogicalPosition } from '@tauri-apps/api/dpi'
  import FileTabs from './FileTabs.svelte'
  import Splitter from './Splitter.svelte'
  import {panes} from './panes.svelte'
  import RenderSettings from './RenderSettings.svelte'
  import {renderPrefs} from './renderPrefs.svelte'
  import Outline from './Outline.svelte'
  import CodeEditor from './CodeEditor.svelte'
  import ProjectSearch from './ProjectSearch.svelte'
  import {chooseFile,startupFile,saveSingle,isDesktop, chooseProject, readDiagram, saveDiagram} from './desktop'

  import { renderDiagram } from './diagram'
  import { saveExport } from './transport'
  import { examples } from './examples'
  import ModelSettings from './ModelSettings.svelte'
  import Canvas from './Canvas.svelte'
  import ExportMenu from './ExportMenu.svelte'
  import Assistant from './Assistant.svelte'
  import {RefreshCw,Search,FileText,Workflow,FolderOpen,FilePlus2,Save,PanelLeft,Bot,CodeXml,Settings2,History} from '@lucide/svelte'
  let loadId=0, projectVersion=$state(0)
  type Doc = { external?:boolean;singleId?:string; name: string; text: string; dirty: boolean; file?: File; previous?:string;versions?:string[]; unread?:boolean; original?:string }
  type Span = { start:number; end:number; label:string }
  const demo = 'flowchart TD\n    A[提交订单] --> B{库存充足？}\n    B -->|是| C[锁定库存]\n    B -->|否| D[通知补货]\n    C --> E[创建支付单]\n    E --> F[确认付款]'
  const initial = $state<Doc>({name:"订单流程.mmd",text:demo,dirty:false})
  let docs = $state<Doc[]>([initial])
  let current = $state<Doc>(initial)
  let folder=$state(''), filter=$state(''), source=$state(demo), svg=$state(''), error=$state(''), notice=$state('')

  let picker:HTMLInputElement, single:HTMLInputElement, historyDialog:HTMLDialogElement
  let editor=$state<ReturnType<typeof CodeEditor>>(), canvas=$state<ReturnType<typeof Canvas>>(), settings:ReturnType<typeof ModelSettings>
  let spans=$state<Span[]>([]),unresolved=$state(false),renderId=0
  let tree=$state(innerWidth>=1160), code=$state(innerWidth>=840), ai=$state(false)
  let fileTabs:ReturnType<typeof FileTabs>, updateCenter:ReturnType<typeof UpdateCenter>
  let openFiles=$state([initial.name]), outline=$state(false)
  const tabs=$derived.by(()=>{
    const lookup=new Map(docs.map(d=>[d.name,d]))
    return openFiles.map(name=>lookup.get(name)!).filter(Boolean)
  })
  const cols=$derived(panes.columns(tree,code,ai))
  async function activate(name:string){
    const target=docs.find(d=>d.name===name)
    if(target && !opening && target!==current)await openDoc(target)
  }
  async function closeTab(name:string){
    const i=openFiles.indexOf(name)
    if(i<0||openFiles.length<2||opening)return
    if(current.name===name)await activate(openFiles[i+1]??openFiles[i-1])
    if(current.name!==name)openFiles=openFiles.filter(n=>n!==name)
    if(docs.some(d=>d.name===name&&d.dirty))notice="标签已关闭，未保存的编辑仍保留在项目中。"
  }
  async function duplicate(name:string){
    const index=docs.findIndex(d=>d.name===name), version=projectVersion
    if(index<0||opening)return
    try{
      const text=await searchText(index)
      if(version===projectVersion&&!opening)createDoc(text,name.split("/").pop()!.replace(/\.(mmd|mermaid)$/i,"")+" 副本")
    }catch{notice="无法读取原文件，未创建副本。"}
  }
  async function locate(offset:number,id:string){
    const before=source.slice(0,offset)
    code=true;await tick()
    editor?.reveal(before.split("\n").length, offset-before.lastIndexOf("\n"),id.length)
    canvas?.focusNode(id)
  }
  type TreeRow = {path:string; title:string; depth:number; doc?:Doc}
  let folded=$state.raw(new Set<string>())
  function projectRows(items:Doc[], query:string, closed:Set<string>){
    const rows:TreeRow[]=[]
    const seen=new Set<string>()
    for(const doc of items){
      if(!doc.name.toLowerCase().includes(query.toLowerCase())) continue
      const parts=doc.name.split('/')
      let hidden=false
      for(let depth=0; depth<parts.length-1; depth++){
        const path=parts.slice(0,depth+1).join('/')
        if(!seen.has(path)){
          rows.push({path,title:parts[depth],depth}); seen.add(path)
        }
        if(!query && closed.has(path)){hidden=true;break}
      }
      if(!hidden) rows.push({path:doc.name,title:parts[parts.length-1],depth:parts.length-1,doc})
    }
    return rows
  }
  function toggleFolder(path:string){
    if(folded.has(path)) folded.delete(path); else folded.add(path)
    folded=new Set(folded)
  }
  let visible=$derived(projectRows(docs,filter,folded))
  $effect(()=>{void renderPrefs.revision;schedule(source)})
  let timer:ReturnType<typeof setTimeout>
  onMount(()=>{
    let stopWindow: (()=>void)|undefined
    if(isDesktop){
      void (async()=>{
        try{
          const win=getCurrentWindow(), key="mermaid-studio.window.v1", saved=JSON.parse(localStorage.getItem(key)||"null")
          if(saved?.width&&saved?.height)await win.setSize(new LogicalSize(saved.width,saved.height))
          if(Number.isFinite(saved?.x)&&Number.isFinite(saved?.y))await win.setPosition(new LogicalPosition(saved.x,saved.y))
          const save=async()=>{try{const size=await win.innerSize(),pos=await win.outerPosition(),scale=await win.scaleFactor();localStorage.setItem(key,JSON.stringify({width:Math.round(size.toLogical(scale).width),height:Math.round(size.toLogical(scale).height),x:pos.x,y:pos.y}))}catch{}}
          const [r1,r2]=await Promise.all([win.onResized(save),win.onMoved(save)])
          stopWindow=()=>{r1();r2()}
          await save()
        }catch{ /* browser preview or unavailable window permissions */ }
      })()
    }
    picker.setAttribute('webkitdirectory','')
    if(isDesktop)void openSingle(true)
    window.addEventListener("keydown",shortcut,true)
    return ()=>{clearTimeout(timer);window.removeEventListener("keydown",shortcut,true);stopWindow?.()}
  })
  function schedule(text:string){
    clearTimeout(timer); const id=++renderId
     error=''; svg=''
    timer=setTimeout(async()=>{
      try { const result=await renderDiagram(`chart${id}`,text)
        if(id===renderId){ svg=result;  }
      }catch(e){ if(id===renderId) error=String(e) }
    },250)
  }

  function reset(){hoverOffset=null;hoverRanges=[];spans=[];unresolved=false;notice="";canvas?.clearSelection();editor?.clearSelection()}
  function remember(){
    const versions=current.versions??[]
    if(versions[0]!==source)current.versions=[source,...versions].slice(0,12)
  }
  function change(text:string, applying=false){
    if(!applying)current.previous=undefined
    if(applying||!current.versions?.length||Date.now()-lastVersion>30000){remember();lastVersion=Date.now()}
    reset(); source=text; current.text=text; current.dirty=true; docs=[...docs]
  }
  async function openDoc(d:Doc, project?:{name:string;items:Doc[]}){
    const id=++loadId; const previous=current; const was=previous.text
    try {
      const text=d.unread ? await readDiagram(d.name) : d.file ? await d.file.text() : d.text
      if(id!==loadId) return
      if(previous.text!==was){notice='读取期间内容已变化，请重新选择。';return}
      if(project){openFiles=[];outline=false;projectVersion++;folder=project.name;docs=project.items;filter='';folded=new Set()}
      reset(); if(d.unread){d.original=text;d.unread=false} d.file=undefined; d.text=text.replace(/\r\n?/g,'\n'); current=docs.find(item=>item.name===d.name)??d; source=d.text; lastVersion=0
      if(!openFiles.includes(current.name))openFiles.push(current.name)
      editor?.clearSelection()
    } catch { if(id===loadId) notice="无法读取文件，请重新选择文件夹。" }
  }
  function openFolder(){
    const files=Array.from(picker.files??[]).filter(f=>/\.(mmd|mermaid)$/i.test(f.name)).sort((a,b)=>a.webkitRelativePath.localeCompare(b.webkitRelativePath))
    picker.value=''
    if(!files.length){notice='未找到 .mmd 或 .mermaid 文件。';return}
    if(docs.some(d=>d.dirty)&&!confirm('切换项目会丢失尚未导出的改动，继续吗？')) return
    const name=files[0].webkitRelativePath.split('/')[0]
    const items=files.map(file=>({name:file.webkitRelativePath.split('/').slice(1).join('/')||file.name,text:'',file,dirty:false}))
    void openDoc(items[0],{name,items})
  }
  function createDoc(text="flowchart TD\n    A[开始] --> B[结束]",name="图表"){
    let n=1; while(docs.some(d=>d.name===`${name}${n}.mmd`)) n++
    const d={name:`${name}${n}.mmd`,text,dirty:true}
    docs=[...docs,d]; filter=''; void openDoc(docs[docs.length-1])
  }

  let lastVersion=0
  let hoverOffset=$state<number|null>(null), hoverRanges=$state<{start:number;end:number}[]>([])
  let finder:ReturnType<typeof ProjectSearch>
  async function showSingle(file:{id?:string;name:string;text:string}){
    const known=file.id&&docs.find(d=>d.singleId===file.id)
    if(known){await openDoc(known);return}
    let name=file.name, n=2
    while(docs.some(d=>d.name===name)) name=file.name.replace(/(\.[^.]+)$/,` (${n++})$1`)
    const d:Doc={name,original:file.text,text:file.text,dirty:false,singleId:file.id,external:true}
    docs=[...docs,d];filter="";code=true;await openDoc(docs[docs.length-1])
  }
  async function openSingle(startup=false){
    if(opening||saving)return
    if(!isDesktop){single.click();return}
    opening=true
    try{const file=await (startup?startupFile():chooseFile());if(file)await showSingle(file)}
    catch(e){notice=String(e)}finally{opening=false}
  }
  async function importFile(){
    const file=single.files?.[0];single.value="";if(!file)return
    if(!/\.(mmd|mermaid)$/i.test(file.name)||file.size>16777216){notice="请选择不超过 16 MiB 的 Mermaid 文件。";return}
    try{await showSingle({name:file.name,text:await file.text()})}catch{notice="读取失败。"}
  }
  async function searchText(i:number){const d=docs[i];return (d.unread?await readDiagram(d.name):d.file?await d.file.text():d.text).replace(/\r\n?/g,"\n")}
  async function jump(hit:{index:number;line:number;column:number;length:number}){
    const target=docs[hit.index];code=true;await openDoc(target);await tick()
    if(current===target)editor?.reveal(hit.line,hit.column,hit.length)
  }
  function shortcut(e:KeyboardEvent){
    if(!(e.ctrlKey||e.metaKey)||document.querySelector("dialog[open]"))return
    const key=e.key.toLowerCase()
    if(key==="f"&&e.shiftKey){e.preventDefault();e.stopPropagation();void finder.open()}
    if(key==="o"){e.preventDefault();void (e.shiftKey?openProject():openSingle())}
    if(key==="s"){e.preventDefault();void save()}
  }
  let saving=$state(false), opening=$state(false)
  async function openProject(){
    if(!isDesktop){picker.click();return}
    if(opening||saving||(docs.some(d=>d.dirty)&&!confirm('切换项目会丢失未保存的改动，继续吗？')))return
    opening=true
    try{
      const project=await chooseProject(); if(!project)return
      const items:Doc[]=project.paths.map(name=>({name,text:'',dirty:false,unread:true}))
      if(!items.length)items.push({name:'图表1.mmd',text:'flowchart TD\n    A[开始] --> B[结束]',dirty:false})
      ++loadId; openFiles=[items[0].name];outline=false;projectVersion++; reset(); folder=project.name;docs=items;current=docs[0];source=current.text;filter="";folded=new Set()
      await openDoc(current)
    }catch(e){notice=String(e)}finally{opening=false}
  }
  async function save(){
    if(saving||opening||current.unread)return
    if(!isDesktop||(!folder&&!current.singleId)){try{if(await saveExport(current.name,new TextEncoder().encode(source)))notice="已导出源码副本。"}catch(e){notice=String(e)}return}
    saving=true; const d=current; const text=source
    try{const diskText=d.original?.includes('\r\n')?text.replaceAll('\n','\r\n'):text
      if(d.singleId)await saveSingle(d.singleId,diskText,d.original!)
      else await saveDiagram(d.name,diskText,d.original??null)
      d.original=diskText; d.dirty=d.text!==text; docs=[...docs]
      notice=`已保存 ${d.name}`
    }catch(e){notice=String(e)}finally{saving=false}
  }

  function selectText(next:Span[]){canvas?.clearSelection();spans=next;unresolved=false}
  async function selectShapes(next:Span[]){
    editor?.clearSelection();spans=next;unresolved=!next.length
    const first=next[0]
    if(!first)return
    code=true;await tick()
    const before=source.slice(0,first.start)
    editor?.reveal(before.split("\n").length,first.start-before.lastIndexOf("\n"),first.end-first.start)
  }
  async function jumpRenderError(line:number){
    if(!Number.isSafeInteger(line)||line<1)return
    code=true;await tick();editor?.reveal(line,1)
  }
  function apply(text:string){current.previous=source;change(text,true);void tick().then(()=>editor?.focus())}
</script>
<svelte:window onbeforeunload={(e)=>{if(docs.some(d=>d.dirty)){e.preventDefault();e.returnValue=true}}}/>

<header class="bar">
  <strong><span class="brand-mark"><Workflow size={22}/></span>Mermaid Studio</strong>
  <input hidden type="file" multiple bind:this={picker} onchange={openFolder}/><input hidden type="file" accept=".mmd,.mermaid" bind:this={single} onchange={importFile}/>
  <button disabled={opening||saving} onclick={openProject} title="打开文件夹"><FolderOpen size={17}/><span>打开文件夹</span></button>
  <button disabled={opening} onclick={()=>createDoc()} aria-label="新建图表" title="新建图表"><FilePlus2 size={17}/></button>
  <button disabled={opening||saving} onclick={()=>openSingle()} title="打开文件 (Ctrl+O)" aria-label="打开文件"><FileText size={17}/><span>打开文件</span></button>
  <button title="全局搜索 (Ctrl+Shift+F)" aria-label="全局搜索" onclick={()=>finder.open()}><Search size={17}/></button>
  <select aria-label="示例" onchange={e=>{const k=e.currentTarget.value as keyof typeof examples;if(k)createDoc(examples[k].join("\n"),k);e.currentTarget.value=""}}><option value="">示例</option>{#each Object.keys(examples) as k}<option>{k}</option>{/each}</select>
  <button disabled={opening||saving||current.unread} onclick={save} aria-label="保存" title="保存 (Ctrl+S)"><Save size={17}/></button>
  <ExportMenu {svg} {source} filename={current.name}/>
  <button aria-label="历史记录" title="当前文件会话历史" onclick={()=>historyDialog.showModal()}><History size={17}/></button>
  <RenderSettings {svg}/>
  <button aria-label="检查更新" title="检查更新" onclick={()=>updateCenter.open()}><RefreshCw size={16}/><span>检查更新</span></button>
  <button class="end" title="项目栏" aria-label="项目栏" aria-pressed={tree} onclick={()=>tree=!tree}><PanelLeft size={17}/></button>
  <button title="源码栏" aria-label="源码栏" aria-pressed={code} onclick={()=>code=!code}><CodeXml size={17}/></button>
  <button title="AI 助手" aria-label="AI 助手" aria-pressed={ai} onclick={()=>ai=!ai}><Bot size={17}/></button>
  <button aria-label="设置" title="设置" onclick={()=>settings.open()}><Settings2 size={17}/>设置</button>
</header>
<div inert={opening}><FileTabs bind:this={fileTabs} {tabs} active={current.name} {activate} close={closeTab} {duplicate}/></div>
<main inert={opening} style:grid-template-columns={cols}>
<aside class="project" hidden={!tree}><h2><button aria-pressed={!outline} onclick={()=>outline=false} title={folder||"本地草稿"}>文件</button><button aria-pressed={outline} onclick={()=>outline=true}>大纲</button></h2>
{#if outline}{#key current}<Outline {source} {svg} onjump={locate} onchange={change}/>{/key}{:else}
{#if folder}<strong class="folder-label" title={folder}>{folder}</strong>{/if}
<input aria-label="查找图表" placeholder="筛选图表路径" bind:value={filter}/>
<nav aria-label="项目文件">
  {#each visible as row}
    <div style:padding-left={`${row.depth*12}px`}>
      {#if row.doc}
        <button oncontextmenu={e=>fileTabs.context(e,row.path)} class={{active:current===row.doc}} onclick={()=>row.doc && openDoc(row.doc)} title={row.path}>{row.doc.external?"↗ ":""}{row.doc.dirty?"• ":""}{row.title}</button>
      {:else}
        <button class="folder" aria-expanded={!!filter||!folded.has(row.path)} disabled={!!filter} onclick={()=>toggleFolder(row.path)} title={row.path}>{!filter&&folded.has(row.path)?"▸":"▾"} {row.title}</button>
      {/if}
    </div>
  {:else}<p>没有匹配的图表。</p>{/each}
</nav>{/if}</aside>
{#if tree}<Splitter pane="tree"/>{/if}
<section class="code" hidden={!code}><h2>{current.name}{#if current.previous!==undefined}<button class="end" onclick={()=>change(current.previous!)}>撤销 AI 修改</button>{/if}</h2>
{#if current.unread}<button onclick={()=>openDoc(current)}>重新读取文件</button>{:else}{#key projectVersion}<CodeEditor {openFiles} {hoverRanges} onhover={offset=>hoverOffset=offset} bind:this={editor} value={source} filename={current.name} highlights={spans} onchange={change} onselect={selectText}/>{/key}{/if}
<footer>{source.split("\n").length} 行 · UTF-8</footer></section>

{#if code}<Splitter pane="code"/>{/if}
<Canvas {hoverOffset} onhover={ranges=>hoverRanges=ranges} bind:this={canvas} {source} getSource={()=>editor?.getValue()??source} {svg} {error} {notice} onselect={selectShapes} onerrorjump={jumpRenderError}/>
{#if ai}<Splitter pane="ai"/>{/if}
<div class="assistant-host" hidden={!ai}>{#key current}<Assistant {svg} {source} {spans} {unresolved} disabled={!!current.unread} clear={reset} configure={()=>settings.open()} {apply}/>{/key}</div>
</main>
<ProjectSearch bind:this={finder} names={docs.map(d=>d.name)} read={searchText} {jump}/>
<ModelSettings bind:this={settings}/>
<UpdateCenter bind:this={updateCenter} hasUnsaved={docs.some(d=>d.dirty)}/>
<dialog class="history" bind:this={historyDialog}><h2>当前文件 · 本次会话<button class="end" onclick={()=>historyDialog.close()}>关闭</button></h2>
{#each current.versions??[] as version,i}<details><summary>版本 {i+1} · {version.length} 字符</summary><pre>{version}</pre><button onclick={()=>{apply(version);historyDialog.close()}}>恢复此版本</button></details>{:else}<p>编辑后会保留最近 12 个快照，关闭应用后清除。</p>{/each}</dialog>
