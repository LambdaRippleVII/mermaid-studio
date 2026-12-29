<script lang="ts">
  import { tick } from 'svelte'
  import { FileText, X, Copy, Files, FolderOpen } from '@lucide/svelte'
  type Action = (name: string) => void
  type Props = { tabs: {name:string; dirty:boolean}[]; active:string; activate:Action; close:Action; duplicate:Action }
  let { tabs, active, activate, close, duplicate }: Props = $props()
  let strip: HTMLDivElement, popup=$state<HTMLDivElement>(null!)
  let target = $state(''), left = $state(0), top = $state(0)
  let origin: HTMLElement | null = null
  const canClose = (name:string) => tabs.length > 1 && tabs.some(tab => tab.name === name)
  $effect(() => {
    const name = active
    tabs.map(t => t.name)
    void tick().then(() => {
      if (name === active) strip?.querySelector('[aria-current="page"]')?.scrollIntoView({block:"nearest",inline:"nearest"})
    })
  })
  export async function context(e: MouseEvent, name:string) {
    e.preventDefault()
    e.stopPropagation()
    origin = e.currentTarget instanceof HTMLElement ? e.currentTarget : null
    target = name
    left = e.clientX; top = e.clientY
    await tick()
    if (!popup || name !== target) return
    left = Math.max(4, Math.min(left, innerWidth - popup.offsetWidth - 4))
    top = Math.max(4, Math.min(top, innerHeight - popup.offsetHeight - 4))
    popup.querySelector("button")?.focus({preventScroll:true})
  }
  function dismiss(){target=""}
  function outside(e:Event){if (target && !e.composedPath().includes(popup)) dismiss()}
  function run(action:Action){const name=target; dismiss(); action(name)}
  async function copy(name:string){
    try { await navigator.clipboard.writeText(name) }
    catch { window.prompt("请手动复制相对路径", name) }
  }
  function wheel(e:WheelEvent){
    if (!e.ctrlKey && !e.shiftKey && !e.deltaX && strip.scrollWidth > strip.clientWidth){
      e.preventDefault(); strip.scrollLeft += e.deltaY * (e.deltaMode ? 24 : 1)
    }
  }
</script>

<svelte:window onpointerdown={outside} onfocusin={outside} onblur={dismiss} onresize={dismiss}
  onkeydown={e=>{if(target && e.key==="Escape"){dismiss();origin?.focus()}}}/>
<div class="file-tabs" bind:this={strip} role="group" aria-label="已打开的图表" onwheel={wheel}>
  {#each tabs as tab (tab.name)}
    <div class={["file-tab",{active:tab.name===active}]}>
      <button class="name" aria-current={tab.name===active?"page":undefined} title={tab.name} aria-label={tab.name}
        onclick={()=>activate(tab.name)} oncontextmenu={e=>context(e,tab.name)}>
        <FileText size={14}/><span>{tab.name.split(/[\/]/).pop()}</span>
        {#if tab.dirty}<i title="未保存"></i>{/if}
      </button>
      <button class="close" aria-label={`关闭 ${tab.name}`} disabled={tabs.length<2} onclick={()=>close(tab.name)} oncontextmenu={e=>context(e,tab.name)}><X size={13}/></button>
    </div>
  {/each}
</div>
{#if target}
  <div role="group" aria-label={`文件操作：${target}`} class="tab-context" bind:this={popup} style:left={`${left}px`} style:top={`${top}px`}>
    <button onclick={()=>run(activate)}><FolderOpen size={15}/>打开</button>
    <button onclick={()=>run(copy)}><Copy size={15}/>复制相对路径</button>
    <button onclick={()=>run(duplicate)}><Files size={15}/>创建副本</button>
    <button disabled={!canClose(target)} onclick={()=>run(close)}><X size={15}/>关闭标签</button>
  </div>
{/if}

<style>
  .file-tabs{grid-column:1/-1;display:flex;height:36px;min-width:0;overflow:auto hidden;scrollbar-width:thin;background:#f3f5f6;border-bottom:1px solid var(--rule);color:var(--muted)}
  .file-tab,button{display:flex;align-items:center;flex:none}
  .file-tab{border-right:1px solid var(--rule);padding-right:6px}
  button{font:inherit;font-size:13px;border:0;background:none;color:inherit;gap:7px;padding:0 10px}
  .file-tab:hover{background:#fafbfb}.active,.active:hover{background:white;box-shadow:inset 0 2px var(--accent);color:var(--accent-ink)}
  .name{height:100%}.name span{overflow:hidden;white-space:nowrap;text-overflow:ellipsis;max-width:215px}
  i{width:6px;height:6px;border-radius:50%;background:var(--accent)}
  .close{padding:4px;border-radius:4px}.close:disabled{opacity:.25}
  .tab-context{position:fixed;z-index:2000;background:white;color:var(--ink);padding:4px;min-width:165px;border:1px solid var(--rule);border-radius:7px;box-shadow:0 6px 22px #142c3824;max-height:95vh;overflow:auto}
  .tab-context button{width:100%;height:31px;border-radius:4px;gap:10px}
  button:enabled:hover:not(.name),.tab-context button:focus-visible{background:var(--wash);color:var(--accent-ink)}
</style>