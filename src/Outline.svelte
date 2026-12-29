<script lang="ts">
  import type { DocumentSnapshot, DocumentSymbol } from '@mermaid-js/language-service'
  import { CircleDot, ChevronRight, ChevronDown, PenLine, ListTree } from '@lucide/svelte'
  import { snapshot, renameSymbol } from './symbols'
  let {source,svg,onjump,onchange}: {source:string; svg:string; onjump:(offset:number,id:string)=>void; onchange:(text:string)=>void}=$props()
  let doc=$state.raw<DocumentSnapshot>(), selected=$state(-1), editing=$state(-1)
  let name=$state(''), error=$state(''), closed=$state.raw(new Set<number>())
  const labels=$derived.by(()=>{
    const names=new Map<string,string>()
    if (!svg) return names
    const root=new DOMParser().parseFromString(svg,'image/svg+xml')
    for (const el of root.querySelectorAll('[data-ast]')) {
      const id=el.getAttribute('data-ast')!.replace(/^[^:]*:/,'')
      const label=el.querySelector('text')?.textContent?.trim()
      if (label && label!==id) names.set(id,label)
    }
    return names
  })
  $effect(()=>{
    const text=source
    let valid=true
    editing=selected=-1;error='';doc=undefined;closed=new Set()
    const timer=setTimeout(()=>{
      snapshot(text).then(result=>{if(valid) doc=result}).catch(()=>{if(valid)error="无法解析当前图表。"})
    },120)
    return ()=>{valid=false;clearTimeout(timer)}
  })
  function toggle(pos:number){
    const updated=new Set(closed)
    if(updated.has(pos))updated.delete(pos);else updated.add(pos)
    closed=updated
  }
  function commit(){
    if(!doc || doc.text!==source || editing<0)return
    try {
      const updated=renameSymbol(doc,editing,name)
      editing=-1;error=''
      if(updated!==source)onchange(updated)
    }catch(e){error=e instanceof Error?e.message:String(e)}
  }
</script>

{#snippet tree(items:readonly DocumentSymbol[])}
  {#each items as node}
    {const pos=$derived(node.nameRange.start)}
    {const label=$derived(labels.get(node.name))}
    <div class={["outline-row",{active:selected===pos}]}>
      {#if node.children.length}
        <button aria-label={`折叠或展开 ${node.name}`} aria-expanded={!closed.has(pos)} onclick={()=>toggle(pos)}>{#if closed.has(pos)}<ChevronRight size={14}/>{:else}<ChevronDown size={14}/>{/if}</button>
      {:else}<CircleDot size={13}/>{/if}
      <button class="outline-go" title={`跳转到 ${node.name} 的定义`} onclick={()=>onjump(pos,node.name)}><span>{label||node.name}</span>{#if label}<code>{node.name}</code>{/if}</button>
      <button aria-label={`查找引用 ${node.name}`} title="列出定义和引用" aria-expanded={selected===pos} onclick={()=>selected=selected===pos?-1:pos}><ListTree size={14}/></button>
      <button class="rename" aria-label={`重命名 ${node.name}`} title="重命名及更新引用" onclick={()=>{editing=pos;name=node.name;error=""}}><PenLine size={13}/></button>
    </div>
    {#if editing===pos}
      <form onsubmit={e=>{e.preventDefault();commit()}}>
        <input aria-label={`将 ${node.name} 重命名为`} bind:value={name}/><button>确定</button><button type="button" onclick={()=>editing=-1}>取消</button>
      </form>
      {#if error}<p role="alert">{error}</p>{/if}
    {/if}
    {#if selected===pos && doc}
      {#each doc.references(pos,true) as ref}
        <button class="reference" onclick={()=>onjump(ref.start,node.name)}>{ref.start===pos?"定义":"引用"} · 第 {source.slice(0,ref.start).split("\n").length} 行</button>
      {/each}
    {/if}
    {#if node.children.length && !closed.has(pos)}<div class="branch">{@render tree(node.children)}</div>{/if}
  {/each}
{/snippet}
<section class="outline" aria-label="图表大纲">
  {#if doc?.symbols().length}{@render tree(doc.symbols())}
  {:else}<p>{doc?"当前图表暂无可用符号。":error||"正在读取大纲…"}</p>{/if}
</section>
<style>
.outline{min-height:0;overflow:auto;padding:8px}.branch{padding-left:9px;margin-left:9px;border-left:1px solid var(--rule)}
.outline-row,form,button{display:flex;align-items:center;gap:3px}.outline-row{padding:1px 3px;color:var(--muted);border-radius:5px}.outline-row:hover,.active{background:var(--wash);color:var(--accent-ink)}
.outline button{padding:4px;border:0;background:none;font-size:12px;color:inherit}.outline button:hover{color:var(--accent-ink);background:#dceae8}.outline .outline-go{min-width:48px;flex:1;color:var(--ink);text-align:left;font-size:13px}
.outline-go span,code{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}code{margin-left:auto;color:var(--muted);font-size:11px}.outline .reference{padding-left:20px;color:var(--accent-ink)}
.outline input{min-width:40px;flex:1;background:white;border:1px solid var(--rule)}p{font-size:12px;color:var(--muted);overflow-wrap:anywhere}p[role=alert]{color:#ad3030}
</style>