<script lang="ts">
  import {tick,onDestroy} from 'svelte'
  import {Paperclip,ArrowUp,Square,MessageSquarePlus,Settings2,X,Scan,FileText,Bot} from '@lucide/svelte'
  import {diffLines} from 'diff'
  import {models} from './providers.svelte'
  import ModelPicker from './ModelPicker.svelte'
  import {runAgent, type AgentEvent} from './agent'
  import {renderDiagram} from './diagram'
  type Span={start:number;end:number;label:string}
  type Turn={role:'user'|'assistant';content:string;tools?:string[];steps?:AgentEvent[]}
  let {svg,source,spans,unresolved,clear,configure,apply,disabled}: {svg:string;source:string;spans:Span[];unresolved:boolean;clear:()=>void;configure:()=>void;apply:(text:string)=>void;disabled:boolean}=$props()
  let turns=$state<Turn[]>([]), question=$state(''), failure=$state(''), tools=$state<string[]>([]), liveSteps=$state<AgentEvent[]>([])
  let request=$state.raw<AbortController>(), log:HTMLDivElement
  let proposal=$state.raw<{original:string;next:string;svg:string}>()
  const errorHint=$derived.by(()=>{
    if(/HTML 页面/.test(failure))return "接口已经连通，但返回的是网页内容。检查服务商地址是否包含正确的 /v1 前缀，并确认 /chat/completions 没有被登录页、反向代理或网关接管。"
    if(/HTTP 401|HTTP 403|密钥|invalid_api_key|unauthorized/i.test(failure))return "服务已响应但拒绝访问。核对 API 密钥、模型权限和服务商的认证方式。"
    if(/HTTP 404|not_found/i.test(failure))return "服务已响应但找不到接口或模型。检查 API 前缀、聊天路由和模型调用 ID。"
    if(/HTTP 429/.test(failure))return "请求频率或额度达到限制。稍后重试，或检查服务商的并发和额度设置。"
    if(/HTTP 5\d\d/.test(failure))return "服务端或上游模型暂时异常。检查服务状态后重试。"
    if(/CORS|无法连接模型|NetworkError|Failed to fetch|Load failed/i.test(failure))return "浏览器未能读取服务响应。检查地址和网络；网页预览还需要服务端允许当前来源及 Authorization 预检。桌面版请检查本机代理或服务可达性。"
    if(/超时/.test(failure))return "模型在时限内没有完成响应。检查服务负载、网络和模型速度，也可缩短请求或降低输出上限。"
    if(/JSON|响应格式|流式响应|聊天消息/.test(failure))return "接口有响应，但格式与当前配置不匹配。确认该地址提供 OpenAI Chat Completions 兼容接口，并检查是否启用了不兼容的流式或代理转换。"
    if(/视觉模型|图片/.test(failure))return "当前模型或服务商可能不支持图像输入。选择已启用视觉能力的模型，或移除图片附件。"
    if(/上下文窗口/.test(failure))return "当前文件、对话历史或附件超过配置的上下文预算。开启新对话、减少附件，或核对模型上下文设置。"
    return "先核对模型调用 ID、接口地址和服务端日志。可在设置中测试连接并重新获取模型列表。"
  })
  import type {Attachment} from './attachments'
  let files:HTMLInputElement, attachments=$state.raw<Attachment[]>([]), parsing=$state(false), generation=0, batch=0
  async function attach(items:File[],html=""){
    if(parsing||request)return
    if(attachments.length+items.length+Number(!!html)>6){failure="每条消息最多附加 6 个文件。";return}
    parsing=true;failure="";const id=++batch
    try{const parser=await import("./attachments")
      const next:Attachment[]=[]
      for(const f of items)next.push(await parser.parseAttachment(f))
      if(html)next.push(await parser.parseHtml(html))
      if(id===batch)attachments=[...attachments,...next]
    }catch(e){if(id===batch){failure=String(e);void scroll()}}finally{if(id===batch)parsing=false}
  }
  function paste(e:ClipboardEvent){const data=e.clipboardData;if(!data)return
    if(data.files.length){e.preventDefault();void attach(Array.from(data.files));return}
    const html=data.getData("text/html");if(html){e.preventDefault();void attach([],html)}
  }
  function stop(){ const active=request;request=undefined;active?.abort();tools=[];if(active&&turns.at(-1)?.role==="user")turns.push({role:"assistant",content:"已停止。可以继续提问。"}) }
  onDestroy(stop)
  async function scroll(){await tick();if(log)log.scrollTop=log.scrollHeight}
  function fresh(){stop();batch++;parsing=false;attachments=[];turns=[];failure=question="";proposal=undefined}
  async function send(){
    if(parsing||request||disabled||!question.trim()||proposal)return
    const config=models.active; if(!config){configure();return}
    const ctrl=new AbortController();request=ctrl;failure="";tools=[];liveSteps=[]
    const original=source, text=question.trim(), ranges=unresolved?[]:$state.snapshot(spans)
    const history=turns.map(({role,content})=>({role,content})).slice(-16)
    turns.push({role:"user",content:text});question="";void scroll()
    try{
      const result=await runAgent({config,svg,attachments,source:original,question:text,ranges,history,signal:ctrl.signal,onTool(label){if(!ctrl.signal.aborted){tools.push(label);void scroll()}},onEvent(event){if(!ctrl.signal.aborted){liveSteps=[...liveSteps,event];void scroll()}}})
      ctrl.signal.throwIfAborted()
      if(result.pieces){
        const next=result.pieces[0]
        if(result.pieces.length!==1||!next?.trim())throw Error("模型未提交完整图表。")
        const svg=await renderDiagram(`review${++generation}`,next)
        ctrl.signal.throwIfAborted()
        if(original!==source)throw Error("文件已更改，旧建议未应用。请重新提问。")
        if(next!==original)proposal={original,next,svg}
      }
      attachments=[]
      turns.push({role:"assistant",content:result.answer||(proposal?"请检查以下修改。":"图表无需更改。"),tools:[...tools],steps:[...liveSteps]})
      liveSteps=[]
    }catch(e){if(!ctrl.signal.aborted){failure=e instanceof Error?e.message:String(e);question=text;turns.pop()}}
    finally{if(request===ctrl){request=undefined;tools=[];void scroll()}}
  }
  function decide(accept:boolean){
    if(!proposal)return
    if(accept&&source===proposal.original)apply(proposal.next)
    turns.push({role:"assistant",content:accept?"已应用修改。":"已拒绝修改。"});proposal=undefined;void scroll()
  }
  function retry(){if(question.trim()&&!request)void send()}
</script>
<aside class="ai">
  <h2><Bot size={17}/>AI 助手 <button class="end" title="新对话" aria-label="新对话" onclick={fresh}><MessageSquarePlus size={17}/></button><button title="模型设置" aria-label="模型设置" onclick={configure}><Settings2 size={17}/></button></h2>
  <div class="scroll" bind:this={log} aria-live="polite">
    {#if !turns.length}<div class="intro"><strong>想怎样调整这张图？</strong><p>我会阅读当前文件，重点看你选中的部分。修改前会先让你检查差异。</p>
      {#each ["解释这张图的主要流程","检查遗漏的分支和循环","优化节点命名，保留原有关系"] as prompt}<button onclick={()=>question=prompt}>{prompt}</button>{/each}
    </div>{/if}
    {#each turns as turn}
      {#if turn.steps?.length}<details class="activity"><summary>执行过程 · {turn.steps.length} 步</summary>{#each turn.steps as step}<div class={`activity-step ${step.kind}`}><strong>{step.title}</strong>{#if step.detail}<pre>{step.detail}</pre>{/if}</div>{/each}</details>{/if}
      {#if turn.tools?.length}<details class="tools"><summary>已调用工具 {turn.tools.length} 次</summary>{#each turn.tools as label}<div>{label}</div>{/each}</details>{/if}
      <div class={turn.role}>{turn.content}</div>
    {/each}
    {#if request}<details class="activity" open><summary>正在执行 · {liveSteps.length} 步</summary>{#each liveSteps as step}<div class={`activity-step ${step.kind}`}><strong>{step.title}</strong>{#if step.detail}<pre>{step.detail}</pre>{/if}</div>{/each}<div class="activity-running">等待下一步…</div></details>{/if}
    {#if failure}<div class="error" role="alert"><strong>模型请求未完成</strong><span>{failure}</span><small>{errorHint}</small><div class="error-actions"><button onclick={retry} disabled={!question.trim()}>重试</button><button onclick={configure}>打开模型设置</button></div></div>{/if}
    {#if proposal}<h3>修改预览</h3><div class="candidate">{@html proposal.svg}</div>
      <pre class="diff">{#each diffLines(proposal.original,proposal.next) as part}<span class={{plus:part.added,minus:part.removed}}>{part.added?"+ ":part.removed?"− ":"  "}{part.value}</span>{/each}</pre>
      {#if proposal.original!==source}<p>源码已变化，请拒绝旧建议后重试。</p>{/if}
      <button class="primary" disabled={proposal.original!==source} onclick={()=>decide(true)}>应用修改</button><button onclick={()=>decide(false)}>拒绝</button>
    {/if}
  </div>
  <div class="compose">
    <div class="scope"><details><summary>{#if spans.length}<Scan size={14}/>全文 + {spans.length} 处选区{:else}<FileText size={14}/>{unresolved?"未定位选区":"当前文件全文"}{/if}</summary>
      <div class="scope-info">{#if unresolved}未定位到源码的选区将作为提示；本次仍提供当前文件全文。{:else}可修改当前文件全文。{#each spans as s}<pre>{source.slice(s.start,s.end)}</pre>{:else}<pre>{source}</pre>{/each}{/if}</div></details>
      {#if spans.length||unresolved}<button aria-label="清除选区" title="清除选区" onclick={clear}><X size={14}/></button>{/if}
    </div>
    <div class="attachments">{#each attachments as file,i}<div class="attachment"><span title={file.name}>{file.name}</span><button disabled={!!request} aria-label={`移除 ${file.name}`} onclick={()=>attachments=attachments.filter((_,j)=>j!==i)}><X size={12}/></button></div>{/each}{#if parsing}正在本机解析…{/if}</div>
    <textarea onpaste={paste} aria-label="发送给模型的要求" rows="3" placeholder="提问或描述要修改的地方…" bind:value={question} onkeydown={(e)=>{if(e.key==="Enter"&&!e.shiftKey&&!e.isComposing){e.preventDefault();void send()}}}></textarea>
    <div class="agentbar">
      <select aria-label="角色" bind:value={models.roleId} disabled={!!request}><option value="">Agent</option>{#each models.roles as r}<option value={r.id}>{r.name}</option>{/each}</select>
      {#if models.levels.length}<select aria-label="思考档位" disabled={!!request} bind:value={models.level}>{#each models.levels as l}<option value={l.id}>{l.label}</option>{/each}</select>{/if}
    </div>
    <div class="sendbar">
      <input type="file" hidden multiple data-testid="attachment-input" accept="image/*,.docx,.pdf,.html,.htm,.md,.txt,.mmd,.mermaid" bind:this={files} onchange={()=>{void attach(Array.from(files.files??[]));files.value=""}}/>
      <button disabled={parsing||!!request} aria-label="添加附件" title="图片、DOCX、PDF、HTML 或文本" onclick={()=>files.click()}><Paperclip size={16}/></button>
      {#if models.options.length}<ModelPicker disabled={!!request||!!models.roleId}/>{:else}<button onclick={configure}>配置模型</button>{/if}
      {#if request}<button aria-label="停止" class="end" onclick={stop}><Square size={16}/></button>{:else}<button aria-label="发送" class="primary end" disabled={parsing||disabled||!question.trim()||!!proposal} onclick={send}><ArrowUp size={18}/></button>{/if}
    </div>
  </div>
</aside>

<style>
  .ai{background:#fcfdfd}.ai h2{gap:2px;background:#fff}.ai h2 button{color:var(--muted)}
  .scroll{flex:1;min-height:0;padding:16px;overflow-wrap:anywhere}
  .intro{margin-top:16px}.intro strong{font-size:16px;font-weight:600}.intro p,.tools{font-size:13px;color:var(--muted)}.intro p{margin:8px 0 16px;line-height:1.75}
  .ai .intro button{display:flex;justify-content:flex-start;width:100%;margin:4px 0;padding:6px 4px;text-align:left;white-space:normal;color:var(--accent-ink)}
  .intro button::before{content:"";width:8px;height:8px;border-left:1px solid currentColor;border-bottom:1px solid currentColor;border-bottom-left-radius:4px;flex:none;margin:0 4px 4px}
  .user,.assistant,pre{white-space:pre-wrap;overflow-wrap:anywhere}
  .user{background:#e7f3f1;border-radius:10px 10px 2px 10px;margin:8px 0 16px auto;padding:8px 12px;width:fit-content;max-width:94%}
  .tools{margin:12px 0}.tools>div{border-left:2px solid #add0cd;padding-left:12px}.assistant{margin:8px 0 20px;line-height:1.8}
  .activity{margin:10px 0 14px;border:1px solid #d5e1e0;border-radius:8px;background:#f7fbfa;overflow:hidden}.activity summary{padding:8px 10px;color:#176861;cursor:pointer;font-size:12px;font-weight:600}.activity-step{margin:0 10px 8px;padding:8px 10px;border-left:3px solid #9bc9c3;background:white;border-radius:5px}.activity-step.thinking{border-left-color:#8b7bc8}.activity-step.tool_start{border-left-color:#d59b55}.activity-step.tool_result{border-left-color:#65a879}.activity-step strong{font-size:12px}.activity-step pre{margin:5px 0 0;max-height:180px;overflow:auto;font-size:11px;line-height:1.5;color:#52656b}.activity-running{padding:4px 10px 10px;color:var(--muted);font-size:12px}
  .compose{flex:none;margin:8px 12px 12px;border:1px solid #c5cfd2;border-radius:12px;padding:8px;position:relative;background:white;box-shadow:0 2px 6px #2433380b}
  .compose:focus-within{border-color:var(--accent);box-shadow:0 0 0 2px #087a7214}
  .scope,.scope summary,.attachments,.attachment,.agentbar,.sendbar{display:flex;align-items:center;gap:6px}
  .scope{gap:2px;font-size:12px;color:var(--accent-ink);width:fit-content;max-width:100%;background:var(--wash);border-radius:6px;padding-inline:8px}
  .scope summary{min-height:28px}.scope summary::marker{content:""}.scope summary:hover{text-decoration:underline}.scope button{min-height:24px;padding:2px}
  .scope-info{position:absolute;bottom:calc(100% + 8px);left:0;width:100%;padding:12px;background:white;color:var(--ink);max-height:36vh;overflow:auto;border:1px solid var(--rule);border-radius:8px;box-shadow:0 4px 16px #14244520;z-index:5}
  pre{font:13px/1.6 var(--mono)}
  .compose textarea{resize:vertical;display:block;width:100%;border:0;outline:0;font:inherit;color:inherit;padding:12px 4px;min-height:64px;max-height:30vh}
  .agentbar,.sendbar{gap:4px;color:var(--muted);font-size:12px;min-width:0}
  .agentbar{border-top:1px solid var(--rule);padding-top:4px;justify-content:space-between}
  .compose select{font-size:12px;min-width:0;padding:4px;text-overflow:ellipsis}
  .agentbar select{max-width:50%;color:var(--ink);font-weight:600}.compose select:hover{background:var(--surface)}
  .ai button.primary{background:var(--accent);color:white}.ai button.primary:hover:not(:disabled){background:var(--accent-ink)}
  .sendbar button.primary{width:32px;height:32px;border-radius:8px;padding:4px}.attachments{flex-wrap:wrap;gap:4px;max-height:80px;overflow:auto}
  .attachments:not(:empty){padding-top:4px}.attachment{min-width:0;max-width:100%;gap:4px;border-radius:5px;border:1px solid var(--rule);font-size:12px;padding:2px 6px;overflow-wrap:anywhere}
  .attachment span{min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}.attachment button{padding:0 2px;min-height:20px}
  .candidate :global(svg){width:100%;height:auto}.diff{max-height:240px;overflow:auto}.minus,.error{background:#ffeae9;color:#922f2f}.error{display:grid;gap:4px;border:1px solid #efb8b5;border-radius:8px;padding:10px 12px;margin:10px 0;line-height:1.6}.error strong{font-size:13px}.error span{overflow-wrap:anywhere}.error small{color:#8b5050}.error-actions{display:flex;gap:6px;flex-wrap:wrap}.error button{justify-self:start;margin-top:4px;color:#7b3434}.plus{background:#def5eb;color:#166044}
  @media(max-height:560px){.compose{margin:4px 8px}.compose textarea{height:60px;min-height:48px}.attachments{max-height:36px}.scroll{padding:8px}}
</style>
