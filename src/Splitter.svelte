<script lang="ts">
  import { panes } from './panes.svelte'
  let { pane }: { pane: 'tree' | 'code' | 'ai' } = $props()
  let lastX = 0, dragging = $state(false)
  const title = $derived(pane === 'tree' ? '项目栏与相邻面板' : pane === 'code' ? '源码栏与相邻面板' : '助手栏与画布')
  function value() { return Math.round(panes.width[pane]) }
  function begin(event: PointerEvent) {
    if (panes.compact || event.button !== 0) return
    event.preventDefault(); lastX = event.clientX; dragging = true
    ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
  }
  function move(event: PointerEvent) { if (dragging) { const delta = event.clientX - lastX; lastX = event.clientX; panes.resize(pane, delta) } }
  function finish(event: PointerEvent) { if (!dragging) return; move(event); dragging = false; (event.currentTarget as HTMLElement).releasePointerCapture(event.pointerId) }
  function keydown(event: KeyboardEvent) {
    if (panes.compact) return
    if (event.key === 'Home') { event.preventDefault(); panes.reset(pane); return }
    const direction = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0
    if (direction) { event.preventDefault(); const step = event.shiftKey ? 40 : 10; panes.resize(pane, direction * step) }
  }
</script>
<!-- A focusable ARIA window splitter supports arrow keys and Home. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div class={["splitter",{dragging,compact:panes.compact}]} role="separator" aria-orientation="vertical" aria-label={title} aria-valuemin={pane === 'tree' ? 148 : pane === 'code' ? 240 : 280} aria-valuemax={pane === 'tree' ? 420 : pane === 'code' ? 860 : 620} aria-valuenow={value()} tabindex={panes.compact ? -1 : 0} onpointerdown={begin} onpointermove={move} onpointerup={finish} onpointercancel={finish} onkeydown={keydown} ondblclick={() => { panes.reset(pane) }}>
  <span></span>
</div>
<style>
  .splitter{position:relative;z-index:3;min-width:0;min-height:0;cursor:col-resize;touch-action:none;display:grid;place-items:center;outline:none}
  .splitter::before{content:'';position:absolute;inset:0 -5px}
  .splitter span{width:1px;height:100%;background:#dce2e5;transition:background-color .12s,width .12s}
  .splitter:hover span,.splitter:focus-visible span,.splitter.dragging span{width:2px;background:#087a72}
  .splitter:focus-visible span{box-shadow:0 0 0 2px #d3eee9}
  .splitter.compact{pointer-events:none;visibility:hidden;flex:0 0 0;cursor:default}
  .splitter.compact span{opacity:0}
</style>