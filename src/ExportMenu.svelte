<script lang="ts">
  import { tick } from 'svelte'
  import { asMarkdown, copyImage, exportFile, liveEditorLink, type Format, type Scale } from './export'
  let {svg, source, filename}: {svg: string; source: string; filename: string} = $props()
  let anchor: HTMLButtonElement, panel=$state<HTMLDivElement>(null!)
  let open = $state(false), busy = $state(false), message = $state(""), failed = $state(false)
  let scale = $state<Scale>(2)
  let left = $state(0), top = $state(0)
  let link = $state("")
  let linkedSource = $state("")
  function position() {
    const rect = anchor.getBoundingClientRect()
    left = Math.max(8, Math.min(rect.right - 248, window.innerWidth - 256))
    top = rect.bottom + 6
  }
  function close() { open = false; link = linkedSource = message = "" }
  async function toggle() {
    if (open) return close()
    position(); open = true; failed = false; message = ""
    await tick(); panel?.focus()
  }
  function outside(event: Event) {
    if (open && !event.composedPath().includes(panel) && !event.composedPath().includes(anchor)) close()
  }
  function escape(event: KeyboardEvent) {
    if (open && event.key === "Escape") { close(); anchor.focus() }
  }
  async function perform(task: () => Promise<boolean | void>, success: string) {
    if (busy) return
    busy = true; failed = false; message = ""
    try {
      message = await task() === false ? "已取消保存" : success
    } catch (e) {
      failed = true
      message = e instanceof DOMException && e.name === "NotAllowedError" ? "无法使用剪贴板，请检查权限。" : String(e)
    } finally { busy = false }
  }
  function save(format: Format) {
    return perform(() => exportFile(format, filename, source, svg, scale), "已提交保存请求")
  }
  function copy(text: string) {
    return perform(() => navigator.clipboard.writeText(text), "已复制到剪贴板")
  }
  function generate() {
    return perform(async () => { link = liveEditorLink(source); linkedSource = source }, "链接已在本地生成")
  }
</script>

<svelte:window onpointerdown={outside} onfocusin={outside} onkeydown={escape} onresize={()=>open && position()}/>
<button class="export-toggle" bind:this={anchor} aria-expanded={open} onclick={toggle}>
  导出 <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6l4 4 4-4" stroke="currentColor" stroke-width="1.5" fill="none"/></svg>
</button>
{#if open}
  <div class="export-panel" role="group" aria-label="导出选项" tabindex="-1" bind:this={panel} style:left={`${left}px`} style:top={`${top}px`} style:max-height={`calc(100dvh - ${top + 8}px)`}>
    <fieldset disabled={busy}>
      <label>PNG 倍率<select aria-label="PNG 倍率" bind:value={scale}>
        {#each [1,2,3,4] as factor}<option value={factor}>{factor}×</option>{/each}
      </select></label>
      <button disabled={!svg} onclick={()=>save("png")}>导出 PNG</button>
      <button disabled={!svg} onclick={()=>save("svg")}>导出 SVG</button>
      <button onclick={()=>save("mmd")}>导出源码</button>
      <button onclick={()=>save("md")}>导出 Markdown</button>
      <hr/>
      <button disabled={!svg} onclick={()=>perform(()=>copyImage(svg, scale), "已复制图像")}>复制图像</button>
      <button onclick={()=>copy(source)}>复制代码</button>
      <button onclick={()=>copy(asMarkdown(source))}>复制 Markdown</button>
      <hr/>
      <button onclick={generate}>生成 Live Editor 链接</button>
      <p>仅在本地生成，不会上传。链接包含完整源码，打开后第三方网站可读取，请勿分享敏感内容。</p>
      {#if link && linkedSource === source}
        <input readonly aria-label="Live Editor 链接" value={link} onfocus={(e)=>e.currentTarget.select()}/>
        <button onclick={()=>copy(link)}>复制链接</button>
      {/if}
    </fieldset>
    <p class={{failed}} role="status">{busy ? "处理中…" : message}</p>
  </div>
{/if}

<style>
  .export-toggle{display:inline-flex;gap:6px;align-items:center;border:1px solid #9cc7c3;background:#fff;color:#05665f;border-radius:6px;padding:4px 12px;min-height:32px;font:inherit;font-size:13px;font-weight:600;cursor:pointer}
  .export-toggle:hover,.export-toggle[aria-expanded=true]{background:#def2ef;color:#034f49;border-color:#78b5af}
  .export-toggle[aria-expanded=true] svg{transform:rotate(180deg)}
  .export-panel{position:fixed;z-index:1100;width:min(248px,calc(100vw - 16px));overflow:auto;overscroll-behavior:contain;padding:8px;border:1px solid #d6dee0;background:white;color:#243136;box-shadow:0 8px 24px #2332391c,0 2px 4px #2332390c;border-radius:10px;font:13px/1.6 "Microsoft YaHei UI",sans-serif;text-align:left;white-space:normal;outline:none}
  fieldset{border:none;padding:0;margin:0;min-width:0}
  .export-panel button,label{display:flex;width:100%;align-items:center;justify-content:space-between;padding:6px 12px;border:0;border-radius:5px;background:white;font:inherit;color:#243136;text-align:left;margin:0;min-height:32px}
  .export-panel button:disabled{opacity:1;color:#69757b;background:#f8f9fa}
  .export-panel button:hover:not(:disabled){color:#034f49;background:#def2ef}
  .export-panel :focus-visible,.export-toggle:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
  .export-panel select,.export-panel input{border:1px solid #cbd6d8;padding:4px 8px;font:inherit;color:var(--accent-ink);background:white;border-radius:5px}
  .export-panel input{width:100%;font-size:12px}
  hr{border:0;border-top:1px solid var(--rule);margin:6px 8px}
  p{color:var(--muted);font-size:12px;line-height:1.6;margin:4px 12px;overflow-wrap:anywhere}
  p[role=status]{color:var(--accent-ink)}p[role=status]:empty{display:none}p.failed[role=status]{color:#a52a32}
</style>
