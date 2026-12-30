<script lang="ts">
  import type {Entry} from './providers.svelte'
  let {entry,index,remove}:{entry:Entry;index:number;remove:()=>void}=$props()
  function levels(){return ["low","medium","high","xhigh","max","off"].map(label=>({id:String(crypto.randomUUID()),label,value:label==="off"?"none":label}))}
</script>
<article class="model-card" data-testid="model-entry" aria-label={`模型 ${index+1}`} data-model-id={entry.id}>
  <header><strong>{entry.displayName||entry.model||`未命名模型 ${index+1}`}</strong><button type="button" class="danger" onclick={remove}>删除模型</button></header>
  <div class="pair"><label>显示名称<input bind:value={entry.displayName} placeholder="默认使用调用名称"/></label><label>调用名称<input bind:value={entry.model} placeholder="API 模型 ID"/></label></div>
  <div class="pair"><label>上下文窗口<input bind:value={entry.contextWindow} placeholder="1M"/></label><label>最大输出 Token<input bind:value={entry.maxTokens} placeholder="128K"/></label></div>
  <p>支持 K、M 或整数。留空使用服务商默认值。</p>
  <div class="checks"><label><input type="checkbox" checked disabled/>文本</label><label><input type="checkbox" bind:checked={entry.vision}/>图片识别</label><label><input type="checkbox" checked={!!entry.reasoning} onchange={e=>{entry.reasoning=e.currentTarget.checked;if(entry.reasoning&&!entry.levels?.length)entry.levels=levels()}}/>支持思考</label></div>
  {#if entry.reasoning}
    <header><strong>思考档位</strong><button type="button" onclick={()=>entry.levels=levels()}>恢复默认</button></header>
    <p>左侧为档位名称，右侧为 reasoning_effort 参数值。仅保留接口支持的档位。</p>
    {#each entry.levels??[] as level,i (level.id)}<div class="tier"><input aria-label={`档位 ${i+1}`} bind:value={level.label}/><input aria-label={`API 参数值 ${i+1}`} bind:value={level.value}/><button type="button" aria-label={`删除档位 ${i+1}`} onclick={()=>entry.levels?.splice(i,1)}>×</button></div>{/each}
    <button type="button" onclick={()=>entry.levels=[...(entry.levels??[]),{id:crypto.randomUUID(),label:"",value:""}]}>新增档位</button>
  {/if}
</article>
<style>
  .model-card{padding:13px;border:1px solid #dce4e7;border-radius:8px;background:#fff;color:#20313f;min-width:0}header{display:flex;align-items:center;justify-content:space-between;gap:8px}strong{overflow-wrap:anywhere;font-size:13px}.pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin:10px 0}label{font-size:13px;color:#405361}input,button{box-sizing:border-box;font:inherit;color:inherit;min-width:0;border:1px solid #cedadc;border-radius:6px;padding:6px 10px;min-height:34px}input:not([type=checkbox]){display:block;width:100%;margin-top:4px;background:#f7f9fa;font-size:14px}button{font-size:13px;background:white;cursor:pointer;white-space:nowrap}button:hover{background:#eff7f6;color:#065f58;border-color:#a7cdca}.danger{color:#a63238;border-color:transparent}.danger:hover{color:#a63238;background:#fff4f3}p{font-size:12px;line-height:1.5;color:#546572;margin:6px 0 12px}.checks,.checks label{display:flex;align-items:center;gap:8px}.checks{gap:20px;flex-wrap:wrap;margin:12px 0}.checks input{width:16px;height:16px;min-height:0;margin:0;accent-color:#087a72}.tier{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) auto;gap:8px;margin:6px 0}.tier input{margin:0}.tier button{border-color:transparent}:focus-visible{outline:2px solid #087a72;outline-offset:1px}@media(max-width:660px){.pair{grid-template-columns:1fr}.checks{gap:10px}}
</style>