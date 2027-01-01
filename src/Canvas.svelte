<script lang="ts">
  import { onMount, tick, untrack } from 'svelte'
  import { selectDiagram, fallbackRanges } from './diagram'

  import {hoverIndex} from './hover'
  import {interactionPrefs} from './interactionPrefs.svelte'
  type Span = { start: number; end: number; label: string }
  type Props = { svg: string; source: string; sourceRevision?:number; renderedRevision?:number; error: string; notice: string; getSource?:()=>string; hoverOffset?:number|null; onhover?:(ranges:{start:number;end:number}[])=>void; onselect: (spans: Span[]) => void; onerrorjump?: (line:number) => void }
  type Gesture = { id: number; pan: boolean; target: Element|null; startX: number; startY: number; x: number; y: number; baseX: number; baseY: number }
  let { svg, source, sourceRevision=0, renderedRevision=0, error, notice, getSource, onselect, onerrorjump, hoverOffset=null, onhover }: Props = $props()
  let panel: HTMLElement, canvas=$state<HTMLDivElement>(null!)
  let hand = $state(false), space = $state(false), full = $state(false), overlay = $state(false), showMap = $state(false)
  let mapCanvas=$state<HTMLCanvasElement>(null!)
  let focused = $state('')
  let gesture = $state<Gesture | null>(null)
  let scale = $state(1), x = $state(0), y = $state(0)
  let motionToken = 0
  let width = $state(1), height = $state(1), autoFit = true
  let generation = 0, chain = Promise.resolve()
  const rect = $derived(gesture && !gesture.pan ? {
    left: Math.min(gesture.startX, gesture.x), top: Math.min(gesture.startY, gesture.y),
    width: Math.abs(gesture.x-gesture.startX), height: Math.abs(gesture.y-gesture.startY)
  } : null)

  let index=$state.raw<Awaited<ReturnType<typeof hoverIndex>>>(null)
  let pointed=$state.raw<Element|null>(null)
  let active:Element[]=[]
  function paint(id:string|undefined){
    const next=id && index?.shapes.get(id)
    if (next === active || (!next && !active.length)) return
    for(const el of active) el.classList.remove("hovered")
    active=next || []
    for(const el of active) el.classList.add("hovered")
    onhover?.(id && index ? index.ranges(id) : [])
  }
  $effect(()=>{
    const id = pointed ? index?.target(pointed) : hoverOffset==null ? undefined : index?.at(hoverOffset)
    untrack(()=>paint(id))
  })
  function track(e:PointerEvent){
    pointed = !gesture && !e.buttons && e.pointerType!=="touch" && e.target instanceof Element ? e.target : null
  }

  function center(fit: boolean) {
    motionToken++
    autoFit = fit
    const w = canvas.clientWidth, h = canvas.clientHeight
    scale = fit ? Math.max(0.001, Math.min(4, (w-48)/width, (h-48)/height)) : 1
    x = (w-width*scale)/2; y = (h-height*scale)/2
  }
  function zoom(factor: number, px = canvas.clientWidth/2, py = canvas.clientHeight/2) {
    if (!svg || gesture) return
    motionToken++
    autoFit = false
    const next = Math.max(Math.min(0.05, scale), Math.min(12, scale*factor))
    x = px-(px-x)*next/scale; y = py-(py-y)*next/scale; scale = next
  }
  function wheel(e: WheelEvent) {
    e.preventDefault()
    const bounds = canvas.getBoundingClientRect()
    const delta = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1)
    zoom(Math.exp(-Math.max(-240, Math.min(240, delta))*0.0016), e.clientX-bounds.left, e.clientY-bounds.top)
  }
  function cancel() {
    const id = gesture?.id; gesture = null
    if (id !== undefined && canvas?.hasPointerCapture(id)) canvas.releasePointerCapture(id)
  }
  function unmark() {
    canvas?.querySelectorAll('.picked').forEach(el => el.classList.remove('picked'))
  }
  export function clearSelection() { generation++; cancel(); unmark(); clearFocus() }
  function clearFocus(){ focused=""; canvas?.querySelectorAll("[data-focus]").forEach(el=>el.removeAttribute("data-focus")) }
  function animateView(nextX:number,nextY:number,nextScale:number){
    const token=++motionToken, startX=x,startY=y,startScale=scale
    const duration=interactionPrefs.current.motion==='off'?0:interactionPrefs.current.motion==='fast'?140:interactionPrefs.current.motion==='slow'?360:220
    if(!duration){x=nextX;y=nextY;scale=nextScale;return}
    const started=performance.now()
    const step=(now:number)=>{
      if(token!==motionToken)return
      const t=Math.min(1,(now-started)/duration), eased=1-Math.pow(1-t,3)
      x=startX+(nextX-startX)*eased;y=startY+(nextY-startY)*eased;scale=startScale+(nextScale-startScale)*eased
      if(t<1)requestAnimationFrame(step)
    }
    requestAnimationFrame(step)
  }
  function locate(el:Element,allowZoom=true){
    const r=el.getBoundingClientRect(), c=canvas.getBoundingClientRect()
    if(!r.width&&!r.height)return
    const cx=(r.left+r.width/2-c.left-x)/scale, cy=(r.top+r.height/2-c.top-y)/scale
    autoFit=false
    let nextScale=scale
    if(allowZoom){
      if(interactionPrefs.current.zoom==='gentle')nextScale=Math.min(2.4,scale*1.15)
      if(interactionPrefs.current.zoom==='fit')nextScale=Math.max(.001,Math.min(2.4,(c.width-80)/Math.max(24,r.width/scale),(c.height-80)/Math.max(24,r.height/scale)))
    }
    animateView(c.width/2-cx*nextScale,c.height/2-cy*nextScale,nextScale)
  }
  export function focusNode(id:string){
    const nodes=Array.from(canvas.querySelectorAll('[data-ast^="n:"]'))
    const key=(n:Element)=>n.getAttribute("data-ast")!.slice(2).replace(/@\d+$/,'')
    const el=nodes.find(n=>key(n)===id)
    if(!el)return false
    const repeated=focused===id
    clearFocus();focused=id
    const edges=Array.from(canvas.querySelectorAll(".edge[data-ast]")).map(edge=>{
      const ends=edge.getAttribute("data-ast")!.slice(2).replace(/@\d+$/,'').split(">")
      return {edge,from:ends[0],to:ends[1]}
    }).filter(item=>item.from&&item.to)
    const outgoing=new Map<string,Set<string>>(), incoming=new Map<string,Set<string>>()
    for(const item of edges){
      outgoing.set(item.from,(outgoing.get(item.from)??new Set()).add(item.to))
      incoming.set(item.to,(incoming.get(item.to)??new Set()).add(item.from))
    }
    const walk=(graph:Map<string,Set<string>>)=>{
      const found=new Set<string>([id]), queue=[id]
      while(queue.length){
        const current=queue.shift()!
        for(const next of graph.get(current)??[]){if(!found.has(next)){found.add(next);queue.push(next)}}
      }
      return found
    }
    const upstream=walk(incoming), downstream=walk(outgoing), mode=interactionPrefs.current.relationMode
    const near=mode==='upstream'?upstream:mode==='downstream'?downstream:mode==='all'?new Set([...upstream,...downstream]):new Set([id,...(outgoing.get(id)??[]),...(incoming.get(id)??[])])
    for(const item of edges){
      const related=near.has(item.from)&&near.has(item.to)
      item.edge.setAttribute("data-focus",interactionPrefs.current.relationHighlight?(related?"link":"far"):"link")
    }
    canvas.querySelector('.drawing')?.classList.toggle('flow-motion', interactionPrefs.current.flowAnimation && interactionPrefs.current.motion!=='off')
    for(const n of nodes)n.setAttribute("data-focus",interactionPrefs.current.relationHighlight?(near.has(key(n))?"near":"far"):"near")
    locate(el,!repeated);return true
  }
  function focusModule(el:Element){
    clearFocus();focused="module"
    const r=el.getBoundingClientRect()
    const near=new Set<string>()
    for(const n of canvas.querySelectorAll('[data-ast^="n:"]')){
      const b=n.getBoundingClientRect(),cx=b.left+b.width/2,cy=b.top+b.height/2
      const id=n.getAttribute('data-ast')?.slice(2).replace(/@\d+$/,'')
      const inside=cx>=r.left&&cx<=r.right&&cy>=r.top&&cy<=r.bottom
      if(inside&&id)near.add(id)
      n.setAttribute("data-focus",inside?"near":"far")
    }
    const moduleEdges=Array.from(canvas.querySelectorAll(".edge[data-ast]"))
    let linked=0
    for(const edge of moduleEdges){
      const ends=edge.getAttribute("data-ast")!.slice(2).replace(/@\d+$/,'').split(">").map(value=>value.replace(/^n:/,''))
      const related=near.has(ends[0])&&near.has(ends[1])
      edge.setAttribute("data-focus",related?"link":"far");if(related)linked++
    }
    canvas.querySelector('.drawing')?.classList.toggle('flow-motion', linked>0 && interactionPrefs.current.flowAnimation && interactionPrefs.current.motion!=='off')
    locate(el)
  }
  function moveMap(e:PointerEvent){motionToken++;const r=mapCanvas.getBoundingClientRect(), nx=(e.clientX-r.left)/r.width, ny=(e.clientY-r.top)/r.height; autoFit=false; x=canvas.clientWidth/2-nx*width*scale; y=canvas.clientHeight/2-ny*height*scale}
  function drawMap(){if(!showMap||!mapCanvas)return;const ctx=mapCanvas.getContext("2d"),root=canvas.querySelector("svg");if(!ctx||!root)return;const d=devicePixelRatio||1,w=mapCanvas.clientWidth,h=mapCanvas.clientHeight;mapCanvas.width=w*d;mapCanvas.height=h*d;ctx.setTransform(d,0,0,d,0,0);ctx.clearRect(0,0,w,h);const sx=w/width,sy=h/height;for(const n of root.querySelectorAll<SVGGraphicsElement>(".node[data-ast]")){const b=n.getBBox(),m=/translate\(([-\d.]+)[, ]+([-\d.]+)/.exec(n.getAttribute("transform")||"");if(m){ctx.fillStyle=n.getAttribute("data-focus")==="far"?"#dce3e3":"#087a72";ctx.fillRect(+m[1]*sx-b.width*sx/2,+m[2]*sy-b.height*sy/2,Math.max(2,b.width*sx),Math.max(2,b.height*sy))}}ctx.strokeStyle="#25434a";ctx.strokeRect(-x/scale/width*w,-y/scale/height*h,canvas.clientWidth/scale/width*w,canvas.clientHeight/scale/height*h)}
  $effect(()=>{showMap;svg;x;y;scale;focused;void tick().then(drawMap)})
  function start(e: PointerEvent) {
    if (gesture || !svg || error || (e.button !== 0 && e.button !== 1)) return
    pointed=null
    e.preventDefault(); canvas.focus({ preventScroll:true }); canvas.setPointerCapture(e.pointerId)
    const pan = hand || space || e.button === 1
    gesture = { id:e.pointerId, pan, target:e.target instanceof Element ? e.target : null, startX:e.clientX, startY:e.clientY, x:e.clientX, y:e.clientY, baseX:x, baseY:y }
  }
  function move(e: PointerEvent) {
    if (!gesture) { track(e); return }
    if (gesture.id !== e.pointerId) return
    gesture.x = e.clientX; gesture.y = e.clientY
    if (gesture.pan) {
      autoFit = false
      x = gesture.baseX + e.clientX - gesture.startX; y = gesture.baseY + e.clientY - gesture.startY
    }
  }
  function finish(e: PointerEvent) {
    if (!gesture || gesture.id !== e.pointerId) return
    move(e); const box = rect, target = gesture.target; cancel()
    if (!box) return
    if(box.width<=4&&box.height<=4){
      const group=target?.closest(".cluster[data-module]")
      if(group){
        focusModule(group)
        const key=group.getAttribute('data-studio-key')
        const moduleText=getSource?.()??source
        if(key){const ranges=fallbackRanges(moduleText,key).map(range=>({start:range.start,end:range.end,label:key.slice(6)}));if(ranges.length)onselect(ranges)}
        return
      }
    }
    clearFocus()
    const root = canvas.querySelector<SVGSVGElement>('.drawing svg')
    const token = ++generation, text = getSource?.() ?? source
    // The language service mutates SVG classes after preload. Serialize it so an
    // old selection cannot remove marks belonging to a later pointer gesture.
    chain = chain.then(async () => {
      if (token !== generation) return
      let spans: Span[] = []
      const clicked=target?.closest("[data-ast]")
      try { if (root && renderedRevision===sourceRevision) spans = await selectDiagram(root, text, box) }
      catch { unmark() }
      if(!spans.length&&box.width<=4&&clicked){
        const ast=clicked.getAttribute("data-ast")?.replace(/^n:/,'').replace(/@\d+$/,'')
        const fallback=ast?(index?.ranges(`n:${ast}`)??fallbackRanges(text,`n:${ast}`)):[]
        if(fallback.length)spans=fallback.map(range=>({start:range.start,end:range.end,label:ast||"图形"}))
      }
      if (token !== generation || text !== (getSource?.() ?? source) || (root && !root.isConnected)) { unmark(); return }
      onselect(spans)
      const ast=clicked?.getAttribute("data-ast")
      if(ast?.startsWith("n:")&&box.width<=4&&box.height<=4)focusNode(ast.slice(2).replace(/@\d+$/,''))
    })
  }
  function keyboard(e: KeyboardEvent) {
    if (e.key === 'Escape') { cancel(); overlay = false; return }
    if (e.code !== 'Space' || e.ctrlKey || e.altKey || e.metaKey) return
    if (e.target instanceof Element && e.target.closest('input,textarea,button,select,[contenteditable=true],.monaco-editor,dialog')) return
    if (document.activeElement !== canvas && !canvas.matches(':hover')) return
    e.preventDefault(); space = true
  }
  async function fullscreen() {
    if (overlay) { overlay = false; return }
    try {
      if (document.fullscreenElement === panel) await document.exitFullscreen()
      else await panel.requestFullscreen()
    } catch { overlay = !document.fullscreenElement }
  }
  $effect(() => {
    const content = svg, text = source
    let disposed = false
    void tick().then(() => {
      if (disposed || text !== source) return
      clearSelection()
      const root = canvas.querySelector<SVGSVGElement>('.drawing svg')
      if (!content || !root) return
      const bounds = root.viewBox.baseVal
      width = bounds.width || root.width.baseVal.value || 640
      height = bounds.height || root.height.baseVal.value || 480
      center(true)
      void hoverIndex(root,text).then(value=>{
        if(!disposed && root.isConnected && source===text) index=value
      }).catch(()=>{ /* Unsupported diagrams still allow pan and selection. */ })
    })
    return () => { disposed = true; generation++; pointed=null; index=null; untrack(()=>paint(undefined)) }
  })
  onMount(() => {
    const observer = new ResizeObserver(() => { if (autoFit) center(true) })
    const sync = () => { full = document.fullscreenElement === panel }
    observer.observe(canvas)
    canvas.addEventListener('wheel',wheel,{passive:false})
    document.addEventListener('fullscreenchange',sync)
    return () => {
      observer.disconnect(); canvas.removeEventListener('wheel',wheel)
      document.removeEventListener('fullscreenchange',sync)
    }
  })
</script>

<svelte:window onkeydown={keyboard} onkeyup={e => { if (e.code === "Space") space = false }} onblur={() => { space = false; pointed=null; cancel() }} />
<section class={["viewport", {overlay}]} bind:this={panel} aria-label="画布">
  <div class="bar">
    <strong>画布</strong>
    <button aria-pressed={!hand} onclick={() => hand=false} title="单击或拖动选择图形">框选</button>
    <button aria-pressed={hand} onclick={() => hand=true} title="按住空格或中键拖动">平移</button>
    <span class="gap"></span>
    <button aria-label="缩小" onclick={() => zoom(0.8)}>−</button>
    <button class="ratio" aria-label="重置缩放" title="重置为 100% 并居中" onclick={() => center(false)}>{Math.round(scale*100)}%</button>
    <button aria-label="放大" onclick={() => zoom(1.25)}>+</button>
    <button onclick={() => center(true)} title="适应画布">适应</button>
    <button aria-pressed={showMap} onclick={()=>{showMap=!showMap;void tick().then(drawMap)}} title="切换图表缩略图">缩略图</button>
    {#if focused}<button onclick={()=>{clearFocus();center(true)}} title="退出聚焦">显示全部</button>{/if}
    <button onclick={fullscreen} title="全屏查看，Esc 退出">{full || overlay ? "退出全屏" : "全屏"}</button>
  </div>
  <div class={["canvas", {hand:space || hand,panning:gesture?.pan}]} bind:this={canvas}
    role="group" tabindex="-1" aria-label="流程图节点框选" onpointerleave={()=>pointed=null} onpointerover={track} onpointerdown={start} onpointermove={move}
    onpointerup={finish} onpointercancel={cancel} onlostpointercapture={e => {if(gesture?.id===e.pointerId) cancel()}}>
    {#if error}<div class="render-error"><strong>图表无法渲染</strong><pre>{error}</pre>{#if /(?:line|行)\s*\D*\s*(\d+)/i.test(error)}<button onclick={()=>onerrorjump?.(Number(error.match(/(?:line|行)\s*\D*\s*(\d+)/i)?.[1]))}>跳到错误行</button>{/if}</div>{:else if !source.trim()}<div class="empty-canvas"><strong>还没有打开图表</strong><span>点击顶部“新建图表”创建空白 Mermaid 文件，或打开已有文件。</span></div>{:else}
      <div class="drawing" style:width={`${width}px`} style:height={`${height}px`} style:transform={`translate(${x}px,${y}px) scale(${scale})`}>{@html svg}</div>
    {/if}
    {#if showMap}<canvas class="minimap" bind:this={mapCanvas} aria-label="交互式图表缩略图" onpointerdown={e=>{e.stopPropagation();mapCanvas.setPointerCapture(e.pointerId);moveMap(e)}} onpointermove={e=>{if(mapCanvas.hasPointerCapture(e.pointerId))moveMap(e)}}></canvas>{/if}
    {#if rect}<div class="marquee" style:left={`${rect.left-canvas.getBoundingClientRect().left}px`} style:top={`${rect.top-canvas.getBoundingClientRect().top}px`} style:width={`${rect.width}px`} style:height={`${rect.height}px`}></div>{/if}
  </div>
  <div class="status" aria-live="polite">{notice || (error ? "请检查语法" : !source.trim() ? "等待新建或打开图表" : !svg ? "正在渲染…" : "滚轮缩放，空格或中键拖动画布")}</div>
</section>

<style>
  .viewport{display:grid;grid-template-rows:auto minmax(0,1fr) auto;min-width:0;min-height:0;background:#fff;color:#202731;border-right:1px solid var(--rule);container-type:inline-size}
  .viewport:fullscreen,.viewport.overlay{width:100vw;height:100dvh;border:0}
  .viewport.overlay{position:fixed;inset:0;z-index:10000}
  .bar{display:flex;align-items:center;gap:2px;min-height:44px;padding:4px 8px;border-bottom:1px solid var(--rule);overflow-x:auto;white-space:nowrap}
  strong{font-family:inherit;font-weight:600;font-size:14px;line-height:1.6;margin:0 8px 0 4px;flex:none}
  .gap{flex:1}
  .bar button{appearance:none;flex:none;min-width:28px;height:30px;padding:0 6px;border:1px solid transparent;border-radius:5px;font:inherit;font-size:13px;line-height:1;color:#35465b;background:transparent;cursor:pointer}
  .bar button:hover{background:#f0f4f9}.bar button[aria-pressed=true]{background:var(--wash);color:var(--accent)}
  .bar button:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
  .bar .ratio{min-width:52px;font-variant-numeric:tabular-nums}
  .canvas{position:relative;overflow:hidden;cursor:default;user-select:none;touch-action:none;background:#f9fafb radial-gradient(#ced7df .8px,transparent 1px) center/20px 20px;min-height:0;outline:none}
  .canvas:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
  .canvas.hand{cursor:grab}.canvas.panning{cursor:grabbing}
  .drawing{position:absolute;top:0;left:0;transform-origin:0 0;pointer-events:none}
  .drawing :global(svg){display:block;width:100%!important;height:100%!important;max-width:none!important;pointer-events:none}
  .drawing :global(.picked :is(rect,polygon,ellipse,circle,.label-container)){fill:#bfece4!important;stroke:var(--accent)!important;stroke-width:2.5px!important}
  .drawing :global(.picked){color:var(--accent-ink)}
  .drawing :global(.picked path),.drawing :global(path.picked){stroke:var(--accent)!important;stroke-width:2.5px!important}
  .drawing :global(.cluster[data-module]),.drawing :global([data-ast]),.drawing :global(.edgeLabel[data-id]){pointer-events:all;cursor:inherit}
  .drawing :global(.edge[data-ast]){pointer-events:visiblePainted}
  .drawing :global(.hovered:not(.picked) :is(rect,polygon,ellipse,circle,.label-container)){fill:#d7f6ef!important;stroke:#087a72!important;stroke-width:2.4px!important}
  .drawing :global(.hovered:not(.picked) :is(path,line,polyline)),.drawing :global(:is(path,line,polyline).hovered:not(.picked)){stroke:#087a72!important;stroke-width:2.6px!important}
  .drawing :global(.hovered text),.drawing :global(text.hovered){fill:#055f59!important;text-decoration:underline}
  .minimap{position:absolute;z-index:3;right:14px;bottom:14px;width:min(210px,38%);height:130px;background:#fffdf9;border:1px solid #cbd5d2;border-radius:8px;box-shadow:0 3px 12px #263c3b20;cursor:crosshair;touch-action:none}
  .drawing :global([data-focus="far"]){opacity:.16!important}
  .drawing :global([data-focus="near"]){opacity:1!important;filter:drop-shadow(0 1px 2px #087a7270)}
  .drawing :global([data-focus="link"]){opacity:1!important;stroke:#087a72!important;stroke-width:2.4px!important}
  :global(.drawing.flow-motion [data-focus="link"]){filter:drop-shadow(0 0 4px #087a72)!important;animation:edge-glow 1.1s ease-in-out infinite}
  :global(.drawing.flow-motion [data-focus="link"] path),:global(.drawing.flow-motion [data-focus="link"] polyline),:global(.drawing.flow-motion [data-focus="link"] line){stroke-dasharray:8 7!important;animation:edge-flow 1.1s linear infinite}
  @keyframes edge-flow{to{stroke-dashoffset:-30}}@keyframes edge-glow{0%,100%{opacity:.78}50%{opacity:1}}
  .marquee{position:absolute;pointer-events:none;background:#087a721a;border:1px solid var(--accent);box-sizing:border-box}
  .render-error{display:grid;gap:8px;align-content:start;padding:16px;max-height:100%;overflow:auto;background:#fff3f3;color:#902432}.render-error strong{font-size:14px}.render-error pre{padding:0;background:transparent}.render-error button{justify-self:start;border:1px solid #d99aa0;border-radius:6px;padding:6px 10px;background:#fff;color:#902432;cursor:pointer}.render-error button:hover{background:#ffe5e7}
  .empty-canvas{display:grid;place-items:center;align-content:center;gap:8px;height:100%;padding:24px;text-align:center;color:#64757b}.empty-canvas strong{font-size:16px;color:#33474d}.empty-canvas span{max-width:360px;font-size:13px;line-height:1.7}
  .status{padding:6px 12px;min-height:32px;font-size:12px;line-height:20px;border-top:1px solid var(--rule);color:var(--muted);background:white;overflow-wrap:anywhere}
  @container (max-width:385px){strong{display:none}.bar button{padding:0 4px}.bar{padding-inline:4px}}
  @container (max-width:320px){.bar{flex-wrap:wrap;justify-content:center}.gap{display:none}.bar .ratio{min-width:44px}}
</style>
