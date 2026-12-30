<script lang="ts">
  import {tick} from 'svelte'
  import {models} from './providers.svelte'
  import {Check,ChevronDown,Search,X} from '@lucide/svelte'
  let {disabled=false}:{disabled?:boolean}=$props()
  let anchor:HTMLButtonElement, search=$state<HTMLInputElement>(null!)
  let open=$state(false), query=$state(""), left=$state(0), bottom=$state(0), width=$state(320)
  const selected=$derived(models.groups.flatMap(p=>p.models).find(m=>m.id===models.selected))
  const groups=$derived(models.groups.map(p=>({...p,models:p.models.filter(m=>(p.name+" "+m.label+" "+m.model).toLowerCase().includes(query.toLowerCase()))})).filter(p=>p.models.length))
  async function show(){if(disabled)return;query="";const box=anchor.getBoundingClientRect();width=Math.min(380,innerWidth-24);left=Math.max(12,Math.min(box.left,innerWidth-width-12));bottom=innerHeight-box.top+8;open=true;await tick();search.focus()}
  function choose(id:string){models.selected=id;open=false;anchor.focus()}
  function outside(e:PointerEvent){if(open&&e.target instanceof Element&&!e.target.closest(".model-menu")&&!e.composedPath().includes(anchor))open=false}
  function keyboard(e:KeyboardEvent){if(!open)return;if(e.key==="Escape"){e.stopPropagation();open=false;anchor.focus()}if(e.key==="Enter"&&e.target===search){const first=groups[0]?.models[0];if(first){e.preventDefault();choose(first.id)}}}
  $effect(()=>{if(disabled)open=false})
</script>
<svelte:window onpointerdown={outside} onkeydown={keyboard} onresize={()=>open=false}/>
<button type="button" class="model-trigger" bind:this={anchor} {disabled} aria-label="对话模型" aria-haspopup="dialog" aria-expanded={open} title={selected?.label??"选择模型"} onclick={()=>open?open=false:show()}><span>{selected?.label??"选择模型"}</span><ChevronDown size={13}/></button>
{#if open}<div class="model-menu" role="dialog" tabindex="-1" aria-label="选择对话模型" style:left={`${left}px`} style:bottom={`${bottom}px`} style:width={`${width}px`}>
  <div class="model-search"><Search size={15}/><input aria-label="搜索对话模型" bind:this={search} bind:value={query} placeholder="搜索模型或供应商…"/><button aria-label="关闭模型列表" onclick={()=>{open=false;anchor.focus()}}><X size={15}/></button></div>
  <div class="model-options">{#each groups as provider (provider.id)}<div class="model-provider"><h3>{provider.name}</h3>{#each provider.models as model (model.id)}<button type="button" class="model-option" aria-pressed={model.id===models.selected} onclick={()=>choose(model.id)} title={model.model}><span>{model.label}</span>{#if model.id===models.selected}<Check size={16}/>{/if}</button>{/each}</div>{:else}<p>没有匹配的模型</p>{/each}</div>
</div>{/if}
<style>
.model-trigger{display:flex;gap:6px;align-items:center;min-width:0;flex:1;justify-content:space-between;border:0!important;font:inherit!important;font-size:12px!important;padding:6px!important;background:transparent;color:var(--ink)}.model-trigger span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.model-menu{position:fixed;z-index:1600;max-height:min(520px,66dvh);display:flex;flex-direction:column;background:#fcfdfd;border:1px solid #d4dedf;border-radius:12px;box-shadow:0 14px 42px #17303826;color:#20353d;overflow:hidden}.model-search{display:flex;gap:8px;align-items:center;padding:12px;border-bottom:1px solid #e5ebed}.model-search input{min-width:0;width:100%;background:none;border:0;outline:0;font:inherit;font-size:13px}.model-search button{border:0;background:none;color:#697b82;display:grid;place-items:center}.model-options{overflow:auto;padding:4px 7px 9px}.model-provider h3{font-size:12px;font-weight:600;color:#6c7f85;margin:12px 10px 6px}.model-option{display:flex;align-items:center;gap:12px;width:100%;font:inherit;font-size:13px;text-align:left;border:0;border-radius:7px;padding:10px;background:none;color:inherit}.model-option span{min-width:0;overflow-wrap:anywhere;flex:1}.model-option:hover{background:#edf3f2}.model-option[aria-pressed=true]{background:#e1f1ed;color:#07685e}.model-options p{margin:18px 10px;font-size:13px;color:#6c7f85}
</style>