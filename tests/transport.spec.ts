import {test,expect} from '@playwright/test'
import {chat,listModels} from '../src/transport'

const config={baseURL:'https://model.invalid/v1',apiKey:'secret-not-to-leak',model:'test'}
const signal=()=>new AbortController().signal
test.describe.configure({mode:"serial"})
let original:typeof fetch
test.beforeEach(()=>{original=globalThis.fetch;(globalThis as any).isTauri=false})
test.afterEach(()=>{globalThis.fetch=original;delete (globalThis as any).isTauri;delete (globalThis as any).__TAURI_INTERNALS__})
const mock=(text:string,status=200)=>{globalThis.fetch=async()=>new Response(text,{status,headers:{"Content-Type":"application/json"}})}
test('JSON 与 UTF8 BOM 响应正常',async()=>{
  mock("\uFEFF"+JSON.stringify({choices:[{message:{content:"你好"}}]}));expect((await chat(config,{},signal())).choices[0].message.content).toBe("你好")
})
test('stream false 的 SSE 拼接文本、推理和工具调用',async()=>{
  const frames=[
    {choices:[{index:0,delta:{role:"assistant",reasoning_content:"先"}}]},
    {choices:[{index:0,delta:{reasoning_content:"分析",content:"你"}}]},
    {choices:[{index:0,delta:{content:"好",tool_calls:[{index:0,id:"tool_",type:"function",function:{name:"read_",arguments:"{"}}]}}]},
    {choices:[{index:0,delta:{tool_calls:[{index:0,id:"1",function:{name:"file",arguments:"}"}}]},finish_reason:"tool_calls"}]}
  ]
  mock(frames.map(x=>"data: "+JSON.stringify(x)).join("\r\n\r\n")+"\r\n\r\ndata: [DONE]\r\n\r\n")
  const message=(await chat(config,{},signal())).choices[0].message
  expect(message.content).toBe("你好");expect(message.reasoning_content).toBe("先分析");expect(message.tool_calls).toEqual([{id:"tool_1",type:"function",function:{name:"read_file",arguments:"{}"}}])
})
test('空响应、HTML、服务错误和中断流给安全错误',async()=>{
  for(const [text,hint]of [["","空响应"],["<html><title>Gateway Login</title>secret-not-to-leak</html>","页面标题=Gateway Login"],[JSON.stringify({error:{message:"模型不存在",code:"model_not_found",type:"invalid_request_error"}}),"服务返回错误"],["data: "+JSON.stringify({choices:[{delta:{content:"partial"}}]})+"\n\n","提前结束"]]){
    mock(text);let message="";try{await chat(config,{},signal())}catch(e){message=String(e)}expect(message).toContain(hint);expect(message).not.toContain(config.apiKey);if(hint==="服务返回错误"){expect(message).toContain("模型不存在");expect(message).toContain("model_not_found")}
  }
})
test('HTTP 错误不透出原始响应或密钥',async()=>{
  mock(JSON.stringify({error:{message:"Unauthorized",code:"invalid_api_key"}}),401);await expect(chat(config,{},signal())).rejects.toThrow("HTTP 401");await expect(chat(config,{},signal())).rejects.toThrow("invalid_api_key");expect(String(await chat(config,{},signal()).catch(e=>e))).not.toContain(config.apiKey)
})
test('模型列表将完整聊天地址转为受限 models GET 并去重',async()=>{
  const urls:string[]=[],methods:string[]=[]
  globalThis.fetch=async(input,init)=>{urls.push(String(input));methods.push(init?.method??"");expect(init?.body).toBeUndefined();return new Response(JSON.stringify({data:[{id:"alpha"},{id:"alpha"},{id:" beta "},{bad:"wrong"},{id:""}]}))}
  for(const baseURL of ["https://model.invalid/v1","https://model.invalid/v1/","https://model.invalid/v1/chat/completions"]){expect(await listModels({...config,baseURL})).toEqual(["alpha","beta"])}
  expect(urls).toEqual(Array(3).fill("https://model.invalid/v1/models"));expect(methods).toEqual(["GET","GET","GET"])
})
test('列表取消保持 AbortError',async()=>{
  const controller=new AbortController();globalThis.fetch=async(_input,init)=>new Promise((_resolve,reject)=>init?.signal?.addEventListener("abort",()=>reject(new DOMException("cancelled","AbortError")),{once:true}))
  const pending=listModels(config,controller.signal);controller.abort();await expect(pending).rejects.toMatchObject({name:"AbortError"})
})
test('原生 models_request 参数不开放任意 GET 并支持 cancel_chat',async()=>{
  const calls:any[]=[];(globalThis as any).isTauri=true;(globalThis as any).__TAURI_INTERNALS__={invoke:async(cmd:string,args:any)=>{calls.push({cmd,args});return JSON.stringify({data:[{id:"native"}]})}}
  expect(await listModels({...config,baseURL:"https://model.invalid/v1/chat/completions"})).toEqual(["native"])
  expect(calls[0].cmd).toBe("models_request");expect(calls[0].args.url).toBe("https://model.invalid/v1/models");expect(calls[0].args).not.toHaveProperty("payload")
  await expect(listModels({...config,baseURL:"file:///local"})).rejects.toThrow("模型接口地址无效")
})
test('原生模型列表取消发送 cancel_chat 且保持 AbortError',async()=>{
  const controller=new AbortController();const calls:string[]=[];let rejectPending:(reason:unknown)=>void=()=>{}
  ;(globalThis as any).isTauri=true;(globalThis as any).__TAURI_INTERNALS__={invoke:(cmd:string)=>{calls.push(cmd);if(cmd==="cancel_chat"){rejectPending("请求已取消");return Promise.resolve()}return new Promise((_resolve,reject)=>rejectPending=reject)}}
  const pending=listModels(config,controller.signal);controller.abort();await expect(pending).rejects.toMatchObject({name:"AbortError"});expect(calls).toEqual(["models_request","cancel_chat"])
})