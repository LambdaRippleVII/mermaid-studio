<script lang="ts">
  import {Palette,X} from '@lucide/svelte'
  import {defaults,layouts,lines,renderPrefs,themes} from './renderPrefs.svelte'
  import {defaults as interactionDefaults, interactionPrefs, motionModes, relationModes, zoomModes, type InteractionPrefs} from './interactionPrefs.svelte'
  let {svg}:{svg:string}=$props()
  let panel:HTMLDialogElement
  let draft=$state(renderPrefs.draft())
  let interaction=$state<InteractionPrefs>(interactionPrefs.draft())
  let groups=$state<{key:string;name:string}[]>([])
  function open(){
    draft=renderPrefs.draft()
    interaction=interactionPrefs.draft()
    const doc=new DOMParser().parseFromString(svg,'image/svg+xml')
    groups=Array.from(doc.querySelectorAll('.cluster[data-studio-key]'),el=>{
      const key=el.getAttribute('data-studio-key')!
      return {key,name:el.querySelector('text')?.textContent?.trim()||key.slice(6)}
    })
    panel.showModal()
  }
</script>
<button title="图表样式" aria-label="图表样式" onclick={open}><Palette size={17}/><span>图表样式</span></button>
<dialog bind:this={panel} aria-label="图表样式">
  <div class="title"><strong>图表样式</strong><button aria-label="关闭样式" onclick={()=>panel.close()}><X size={17}/></button></div>
  <section>
    <label>配色主题<select bind:value={draft.theme}>{#each Object.entries(themes) as [value,label]}<option {value}>{label}</option>{/each}</select></label>
    <label>布局算法<select bind:value={draft.layout}>{#each Object.entries(layouts) as [value,label]}<option {value}>{label}</option>{/each}</select></label>
    <label>流程图连线<select bind:value={draft.curve}>{#each Object.entries(lines) as [value,label]}<option {value}>{label}</option>{/each}</select></label>
    <p>样式保存在本机，适用于预览和图片导出，不修改源码。泳道布局适合分组流程图；源码内指定的样式可能优先。</p>
    <h3>画布交互</h3>
    <label>点击自动缩放<select bind:value={interaction.zoom}>{#each Object.entries(zoomModes) as [value,label]}<option {value}>{label}</option>{/each}</select></label>
    <label>点击聚焦动画<select bind:value={interaction.motion}>{#each Object.entries(motionModes) as [value,label]}<option {value}>{label}</option>{/each}</select></label>
    <label>关系高亮范围<select bind:value={interaction.relationMode}>{#each Object.entries(relationModes) as [value,label]}<option {value}>{label}</option>{/each}</select></label>
    <label class="check"><input type="checkbox" bind:checked={interaction.relationHighlight}/>高亮相关节点和连线</label>
    <label class="check"><input type="checkbox" bind:checked={interaction.flowAnimation}/>播放关系流向动画</label>
    <p>关闭自动缩放后，点击图表只会把目标居中。拖动画布时不会播放聚焦动画。</p>
    <strong>模块配色</strong>
    {#if groups.length}<p>同 ID 的模块共用覆盖色。判定节点保留强调色。</p>{/if}
    {#each groups as group}
      <div class="module"><span>{group.name}</span>
        <input type="color" aria-label={`模块配色 ${group.name}`} value={draft.overrides[group.key]??"#087a72"} oninput={e=>draft.overrides[group.key]=e.currentTarget.value}/>
        <button disabled={!draft.overrides[group.key]} onclick={()=>delete draft.overrides[group.key]}>{draft.overrides[group.key]?"清除":"自动"}</button>
      </div>
    {:else}<p>打开包含 subgraph 的流程图后，可在这里为模块指定颜色。</p>{/each}
  </section>
  <div class="actions"><button onclick={()=>{draft=defaults();interaction=interactionDefaults()}}>全部恢复默认</button><button onclick={()=>panel.close()}>取消</button><button class="apply" onclick={()=>{renderPrefs.apply(draft);interactionPrefs.apply(interaction);panel.close()}}>应用样式</button></div>
</dialog>
<style>
  dialog{color:#213137;white-space:normal;width:min(450px,94vw);max-height:88vh;border:1px solid #cad5d7;border-radius:12px;padding:0;box-shadow:0 16px 50px #152c3924;font:14px/1.6 "Microsoft YaHei UI",sans-serif}
  dialog[open]{display:flex;flex-direction:column}dialog::backdrop{background:#1f334440}.title,.module,.actions,label{display:flex;align-items:center;gap:10px;justify-content:space-between}
  .title,.actions{padding:12px 18px;border-bottom:1px solid #dce2e5}.title{font-size:16px}.actions{border:none;border-top:1px solid #dce2e5}.actions button:first-child{margin-right:auto}
  section{padding:18px;overflow:auto}h3{font-size:14px;margin:18px 0 10px;color:#263b42}label,.module{margin:0 0 10px}.module span{margin-right:auto;overflow-wrap:anywhere}p{color:#58676e;font-size:13px;margin:10px 0 16px}
  label.check{justify-content:flex-start}.check input{width:16px;height:16px}
  dialog :is(select,button,input){border:1px solid #d0dadd;border-radius:6px;background:white;font:inherit;color:inherit;padding:5px 9px}dialog select{width:58%}dialog input{padding:2px;width:38px;height:28px;cursor:pointer}
  dialog .apply{background:#087a72;color:white}dialog button:hover:not(:disabled){border-color:#087a72}.title button{display:flex;border:none}dialog button:disabled{color:#77858b}
  @media(max-width:1350px){button>span{display:none}}
</style>
