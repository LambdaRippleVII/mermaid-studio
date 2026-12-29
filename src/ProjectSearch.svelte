<script lang="ts">
  import {tick} from 'svelte'
  import {Search,X} from '@lucide/svelte'
  type Hit={index:number;line:number;column:number;preview:string;length:number}
  let {names,read,jump}:{names:string[];read:(index:number)=>Promise<string>;jump:(hit:Hit)=>Promise<void>}=$props()
  let dialog:HTMLDialogElement, input:HTMLInputElement, serial=0
  let query=$state(''), exact=$state(false), hits=$state.raw<Hit[]>([]), status=$state('')
  export async function open(){dialog.showModal();await tick();input.focus();input.select();void search()}
  async function search(){
    const token=++serial, text=query, matches:Hit[]=[];hits=[]
    if(!text){status=`搜索 ${names.length} 份图表，包括未保存的修改`;return}
    const escaped=text.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")
    const pattern=new RegExp(escaped,exact?"gu":"giu")
    let errors=0;status="搜索中…"
    for(let index=0;index<names.length;index++){
      if(token!==serial)return
      try{const source=await read(index);if(token!==serial)return
        let line=1,start=0
        for(const match of source.matchAll(pattern)){
          const pos=match.index!;let nl:number
          while((nl=source.indexOf("\n",start))>=0&&nl<pos){line++;start=nl+1}
          matches.push({index,line,column:pos-start+1,length:match[0].length,preview:source.slice(Math.max(start,pos-30),Math.min(nl<0?source.length:nl,pos+80))})
          if(matches.length>=500)break
        }
      }catch{errors++}
      if(matches.length>=500)break
      if(index%20===19)await new Promise(ok=>setTimeout(ok,0))
    }
    if(token!==serial)return
    hits=matches;status=`${matches.length===500?"仅显示前 ":""}${matches.length} 处匹配`+(errors?`，${errors} 份文件无法读取`:"")
  }
  function go(hit:Hit){dialog.close();void jump(hit)}
</script>
<dialog aria-label="全局搜索" bind:this={dialog} onclose={()=>serial++}>
<div><Search size={18}/><input bind:this={input} aria-label="搜索图表内容" placeholder="搜索所有图表内容" value={query} oninput={e=>{query=e.currentTarget.value;void search()}} onkeydown={e=>{if(e.key==="Enter"&&!e.isComposing&&hits.length)go(hits[0])}}/>
<button aria-label="区分大小写" aria-pressed={exact} onclick={()=>{exact=!exact;void search()}}>Aa</button><button aria-label="关闭搜索" onclick={()=>dialog.close()}><X size={16}/></button></div>
<p role="status">{status}</p>
{#each hits as hit}<button class="hit" onclick={()=>go(hit)}><span>{names[hit.index]}:{hit.line}:{hit.column}</span><code>{hit.preview}</code></button>{/each}
</dialog>
<style>
dialog{margin:12vh auto 0;width:min(660px,92vw);max-height:72vh;padding:12px;border:1px solid #ccd6db;border-radius:12px;color:#243449;box-shadow:0 20px 60px #17263524}dialog::backdrop{background:#10223533}div{display:flex;gap:8px;align-items:center;border-bottom:1px solid #dce4e7;padding:4px 8px 12px}input,button{font:inherit;color:inherit;background:none;border:none}input{flex:1;outline:none}button{padding:6px 8px;border-radius:5px}button:hover,button[aria-pressed=true],button:focus-visible{background:#e1f4ef;color:#03645d}.hit{display:grid;width:100%;text-align:left;gap:4px}.hit span,p{font-size:12px;color:#596b7a}p{margin:8px}code{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
</style>
