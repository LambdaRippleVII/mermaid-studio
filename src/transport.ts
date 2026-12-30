import { invoke, isTauri } from '@tauri-apps/api/core'
import type { ModelConfig } from './providers.svelte'

const limit = 16 * 1024 * 1024
const types: Record<string,string> = {mmd:'text/plain;charset=utf-8',mermaid:'text/plain;charset=utf-8',svg:'image/svg+xml',png:'image/png',md:'text/markdown;charset=utf-8'}
type Access = {baseURL:string;apiKey:string}
function endpoint(base:string, kind:'chat'|'models'):string {
  let url:URL
  try{url=new URL(base.trim())}catch{throw Error('模型接口地址无效。')}
  if(!['http:','https:'].includes(url.protocol)||!url.hostname)throw Error('模型接口地址无效。')
  if(url.username||url.password||url.search||url.hash)throw Error('接口地址不能包含凭据、参数或锚点。')
  const path=url.pathname.replace(/\/+$/,'').replace(/\/chat\/completions$/,'').replace(/\/models$/,'')
  url.pathname=path+(kind==='chat'?'/chat/completions':'/models')
  return url.href
}
function record(value:unknown):value is Record<string,any>{return !!value&&typeof value==="object"&&!Array.isArray(value)}
function providerError(value:unknown,status?:number){
  const error=record(value)?value.error:value
  const data=record(error)?error:{}
  const detail=[data.message,data.code,data.type,data.param].filter(x=>typeof x==="string"&&x.trim()).map(x=>x.trim()).join(" · ")
  const prefix=status?`模型服务 HTTP ${status}`:"模型服务返回错误"
  return detail?`${prefix}：${detail}`:`${prefix}，请检查服务状态、模型名称和访问权限。`
}
function serviceError(value:unknown){
  if(record(value)&&value.error!=null)throw Error(providerError(value))
}
function json(text:string):any{
  try{return JSON.parse(text)}catch{throw Error("模型服务未返回有效 JSON，请确认接口为 OpenAI Chat Completions。")}
}
function htmlTitle(text:string){const title=/<title[^>]*>([\s\S]*?)<\/title>/i.exec(text)?.[1]?.replace(/<[^>]+>/g,"").trim();return title?title.slice(0,160):"未提供标题"}
function normalize(raw:string,requestModel:string,baseURL:string):any{
  const text=raw.replace(/^﻿/,"").trim()
  if(!text)throw Error("模型服务返回空响应，请检查模型和接口配置。")
  if(text.startsWith('<'))throw Error(`接口返回 HTML 页面：HTTP 200；服务商=${baseURL.replace(/\/+$/,"")}/chat/completions；模型=${requestModel}；页面标题=${htmlTitle(text)}。请检查 API 前缀/路由是否正确，或是否被登录页、反向代理、WAF 拦截。`)
  if(!/^(?:data:|event:|:)/m.test(text)){const value=json(text);serviceError(value);return value}
  let content="",reasoning="",finish:unknown=null,done=false,seen=false,id:unknown,model:unknown
  const calls=new Map<number,{id:string;type:string;function:{name:string;arguments:string}}>()
  for(const frame of text.replace(/\r\n?/g,"\n").split(/\n\s*\n/)){
    const data=frame.split("\n").filter(l=>l.startsWith("data:")).map(l=>l.slice(5).replace(/^ /,"")).join("\n").trim()
    if(!data)continue
    if(data==="[DONE]"){done=true;break}
    const chunk=json(data);serviceError(chunk)
    if(!record(chunk))throw Error("模型流式响应格式无效。")
    id??=chunk.id;model??=chunk.model
    if(!Array.isArray(chunk.choices))continue
    const choice=chunk.choices.find((c:unknown)=>record(c)&&(c.index===0||c.index==null))
    if(!record(choice))continue
    const delta=choice.delta??choice.message
    if(record(delta)){
      seen=true
      if(typeof delta.content==="string")content+=delta.content
      if(typeof delta.reasoning_content==="string")reasoning+=delta.reasoning_content
      else if(typeof delta.reasoning==="string")reasoning+=delta.reasoning
      if(Array.isArray(delta.tool_calls))for(const piece of delta.tool_calls){
        if(!record(piece))throw Error("模型工具增量格式无效。")
        const index=piece.index??0
        if(!Number.isSafeInteger(index)||index<0||index>128)throw Error("模型工具增量序号无效。")
        let call=calls.get(index)
        if(!call){call={id:"",type:"function",function:{name:"",arguments:""}};calls.set(index,call)}
        if(typeof piece.id==="string")call.id+=piece.id
        if(typeof piece.type==="string")call.type=piece.type
        if(record(piece.function)){
          if(typeof piece.function.name==="string")call.function.name+=piece.function.name
          if(typeof piece.function.arguments==="string")call.function.arguments+=piece.function.arguments
        }
      }
    }
    if(choice.finish_reason!=null)finish=choice.finish_reason
  }
  if(!seen)throw Error("模型未返回聊天消息，请确认接口兼容 Chat Completions。")
  if(!done&&finish==null)throw Error("模型流式响应提前结束，请重试。")
  const tool_calls=[...calls].sort(([a],[b])=>a-b).map(([,call])=>call)
  if(tool_calls.some(c=>!c.id||!c.function.name))throw Error("模型工具调用不完整，请重试。")
  return {id,model,choices:[{index:0,finish_reason:finish??(tool_calls.length?"tool_calls":"stop"),message:{role:"assistant",content:content||null,...(reasoning?{reasoning_content:reasoning}:{}),...(tool_calls.length?{tool_calls}:{})}}]}
}
async function browserRequest(url:string,key:string,payload:string|undefined,signal:AbortSignal){
  let response:Response
  try{response=await fetch(url,{method:payload===undefined?"GET":"POST",redirect:"error",credentials:"omit",referrerPolicy:"no-referrer",headers:{Accept:"application/json, text/event-stream",...(payload===undefined?{}:{"Content-Type":"application/json"}),...(key?{Authorization:`Bearer ${key}`}:{})},body:payload,signal})}
  catch{signal.throwIfAborted();throw Error("无法连接模型：浏览器可能被 CORS 拦截，请确认服务端允许当前来源、Authorization 和 Content-Type 预检；也请检查地址、DNS 和网络。") }
  if(!response.ok){
    let detail=""
    try{const text=await response.text();if(text.trim()){if(text.trimStart().startsWith("<"))detail=`接口返回 HTML 页面：HTTP ${response.status}；地址=${url}；页面标题=${htmlTitle(text)}。检查 API 路由、登录页、反向代理或 WAF 拦截。`;else detail=providerError(JSON.parse(text),response.status)}}catch{}
    throw Error(detail||`模型服务 HTTP ${response.status}；地址=${url}；请检查接口、权限和服务状态。`)
  }
  const reader=response.body?.getReader();if(!reader)throw Error("模型服务返回空响应。")
  const decoder=new TextDecoder("utf-8",{fatal:true});let bytes=0,output=""
  try{while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>limit){await reader.cancel();throw Error("模型回复过大。")}output+=decoder.decode(value,{stream:true})}return output+decoder.decode()}
  catch(error){if(error instanceof TypeError)throw Error("模型服务返回了无效 UTF-8 内容。");throw error}
  finally{reader.releaseLock()}
}
async function request(config:Access,kind:"chat"|"models",payload:string|undefined,signal:AbortSignal):Promise<string>{
  signal.throwIfAborted();const url=endpoint(config.baseURL,kind),key=config.apiKey?.trim()??""
  if(key.length>8192||/[^!-~]/.test(key))throw Error("密钥格式不正确。")
  if(payload!==undefined&&new TextEncoder().encode(payload).length>limit)throw Error("请求过大，请减少附件或开启新对话。")
  const native=isTauri() || "__TAURI_INTERNALS__" in globalThis,id=crypto.randomUUID(),timeout=AbortSignal.timeout(125000),stop=AbortSignal.any([signal,timeout])
  const abort=()=>{if(native)void ((globalThis as any).__TAURI_INTERNALS__?.invoke?.("cancel_chat",{id}) ?? invoke("cancel_chat",{id})).catch(()=>{})}
  stop.addEventListener("abort",abort,{once:true})
  try{
    const bridge=(globalThis as any).__TAURI_INTERNALS__?.invoke
    const raw=native ? await (bridge ? bridge(kind==="chat" ? "chat_request" : "models_request", {id,url,key,...(payload===undefined?{}:{payload})}) : invoke<string>(kind==="chat" ? "chat_request" : "models_request", {id,url,key,...(payload===undefined?{}:{payload})})) : await browserRequest(url,key,payload,stop)
    stop.throwIfAborted();return raw
  }catch(error){
    if(signal.aborted)throw new DOMException("请求已取消。","AbortError")
    if(timeout.aborted)throw Error("模型请求超时。")
    if(native){const message=error instanceof Error?error.message:String(error);throw Error(message.startsWith("模型")||message.startsWith("请求")||message.startsWith("响应")||message.startsWith("密钥")||message.startsWith("仅允许")||message.startsWith("接口")||message.startsWith("无法启动系统")?message:"原生模型请求失败，请检查地址和网络连接。")}
    throw error
  }finally{stop.removeEventListener("abort",abort)}
}
export async function chat(config:ModelConfig,body:Record<string,unknown>,signal:AbortSignal):Promise<any>{
  return normalize(await request(config,"chat",JSON.stringify({model:config.model,...body,stream:false}),signal),config.model,config.baseURL)
}
export async function testConnection(config:Access,signal:AbortSignal=new AbortController().signal):Promise<{models:string[];latencyMs:number}>{
  const started=performance.now();const models=await listModels(config,signal);return {models,latencyMs:Math.round(performance.now()-started)}
}

export async function listModels(config:Access,signal:AbortSignal=new AbortController().signal):Promise<string[]>{
  const raw=await request(config,"models",undefined,signal)
  const text=raw.replace(/^﻿/,"").trim();if(!text)throw Error("模型列表为空响应。")
  if(text.startsWith("<"))throw Error("模型列表接口返回了 HTML 页面，请检查 API 地址。")
  const value=json(text);serviceError(value)
  const entries=Array.isArray(value)?value:record(value)?(Array.isArray(value.data)?value.data:Array.isArray(value.models)?value.models:undefined):undefined
  if(!Array.isArray(entries))throw Error("服务未返回有效模型列表，预期 data 数组。")
  const ids=entries.map(x=>typeof x==="string"?x:record(x)?x.id:undefined).filter((x):x is string=>typeof x==="string"&&x.trim().length>0&&x.length<=256&&Array.from(x).every(c=>c.charCodeAt(0)>=32&&c.charCodeAt(0)!==127)).map(x=>x.trim())
  return [...new Set(ids)].slice(0,3000)
}

export async function saveExport(filename: string, bytes: Uint8Array): Promise<boolean> {
  const leaf = filename.split(/[\\/]/).pop() ?? ''
  const ext = leaf.split('.').pop()?.toLowerCase() ?? ''
  if (!leaf.includes('.') || !Object.hasOwn(types, ext)) throw Error('不支持的导出格式。')
  if (isTauri()) return invoke<boolean>('save_export', {filename:leaf, bytes:Array.from(bytes)}).catch(e=>{throw Error(String(e))})
  const link = document.createElement('a')
  link.download = leaf
  link.href = URL.createObjectURL(new Blob([bytes.slice()], { type:types[ext] }))
  try { link.click(); return true } finally { setTimeout(() => URL.revokeObjectURL(link.href), 30000) }
}