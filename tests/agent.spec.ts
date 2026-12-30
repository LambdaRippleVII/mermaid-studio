import { expect, test } from '@playwright/test'
import { runAgent } from '../src/agent'

type Options = Parameters<typeof runAgent>[0]
const source = "flowchart TD\n  A[订单] --> B[确认]"
function options(): Options {
  return {
    config: { baseURL: "https://example.invalid/v1", apiKey: "", model: "mock", reasoningEffort: "high", maxTokens: 200 } as Options["config"],
    question: "更新节点名称", source, ranges: ["订单", "确认"].map(label => {
      const start = source.indexOf(label)
      return { start, end: start + label.length, label }
    }),
    history: [{ role: "user", content: "这是订单流程" }, { role: "assistant", content: "好的" }],
    signal: new AbortController().signal, onTool: () => {},
  }
}
const call = (name: string, args: unknown = {}, id = name) => ({
  id, type: "function", function: { name, arguments: JSON.stringify(args) },
})
const tools = (...calls: ReturnType<typeof call>[]) => ({ choices: [{message: {content: null, tool_calls: calls}}] })
const done = { choices: [{message:{ content: "请核对预览" }}] }

test("多轮调用保持全文、历史和工具关联，跨选区预览不改变源文档", async () => {
  const opts = options()
  const labels: string[] = []
  opts.onTool = label => labels.push(label)
  const replacements = [source.replace("订单","发货")+"\n  B --> C[签收]"]
  const replies = [
    tools(call("read_file"), call("read_selection"), call("find_text", {query:"确认"})),
    tools(call("validate_diagram", {replacements})),
    tools(call("propose_edit", {replacements})), done,
  ]
  const requests: any[] = []
  const result = await runAgent(opts, async (_,body,signal) => {
    expect(signal).toBe(opts.signal)
    requests.push(body)
    return replies.shift()
  })
  expect(result).toEqual({answer:"请核对预览", pieces:replacements})
  expect(opts.source).toBe(source)
  expect(requests[0]).toMatchObject({reasoning_effort:"high",max_tokens:200,model:"mock"})
  expect(requests[0].messages.slice(1,3)).toEqual(opts.history)
  expect(JSON.parse(requests[0].messages.at(-1).content).source).toBe(source)
  const results = requests.at(-1).messages.filter((m:any)=>m.role==="tool")
  expect(results.map((m:any)=>m.tool_call_id)).toEqual(["read_file","read_selection","find_text","validate_diagram","propose_edit"])
  expect(JSON.parse(results[1].content).ranges.map((r:any)=>r.text)).toEqual(["订单","确认"])
  expect(JSON.parse(results[2].content).matches[0].start).toBe(source.indexOf("确认"))
  expect(JSON.parse(results[3].content)).toEqual({valid:true})
  expect(JSON.parse(results[4].content)).toEqual({preview:true,applied:false})
  expect(labels).toHaveLength(5)
})

test("无选区时只接受一段全文，可修正错误的工具参数", async () => {
  const replies = [tools(call("propose_edit",{replacements:["a","b"]})),
    tools(call("propose_edit",{replacements:["不是图表"]})),
    tools(call("propose_edit",{replacements:[source]})),done]
  const result=await runAgent({...options(),ranges:[]},async()=>replies.shift())
  expect(result.pieces).toEqual([source])
})

test("工具不能指定越界位置、调用写入、或者把文本答案当作修改", async () => {
  const replies=[tools(call("write_file"),call("propose_edit",{start:0,replacements:["X","Y"]})),done]
  const result=await runAgent(options(),async()=>replies.shift())
  expect(result).toEqual({answer:"请核对预览"})
  const range={start:0,end:2,label:"x"}
  for (const ranges of [[range,range],[{...range,end:source.length+1}]]) {
    await expect(runAgent({...options(),ranges},async()=>done)).rejects.toThrow("选区")
  }
})

test("高预算、连续失败保护与取消在调用边界生效",async()=>{
  let repeats=0
  await expect(runAgent(options(),async()=>{repeats++;return tools(call("find_text",{query:""}))})).rejects.toThrow("连续重复失败")
  expect(repeats).toBe(6)
  const batch = Array.from({length:193}, (_,i)=>call("find_text",{query:String(i)},String(i)))
  await expect(runAgent(options(),async()=>tools(...batch))).rejects.toThrow("工具调用超过上限")
  let n=0
  await expect(runAgent(options(),async()=>tools(call("find_text",{query:String(n++)})))).rejects.toThrow("轮次")
  expect(n).toBe(48)
  const controller=new AbortController()
  await expect(runAgent({...options(),signal:controller.signal},async()=>{
    controller.abort();return done
  })).rejects.toMatchObject({name:"AbortError"})
})

test("附件能力、视觉消息与推理强度",async()=>{
  const opts = options()
  const image={name:"图.png",kind:"image" as const,data:"data:image/png;base64,AAAA"}
  opts.attachments=[{name:"需求.md",kind:"text",data:"保留原图"},image]
  let count=0
  await expect(runAgent(opts,async()=>{count++;return done})).rejects.toThrow("视觉模型")
  expect(count).toBe(0)
  opts.config.vision=true
  await runAgent(opts,async(_,body:any)=>{
    const parts=body.messages.at(-1).content
    expect(JSON.parse(parts[0].text).source).toBe(source)
    expect(parts[1].text).toContain("保留原图")
    expect(parts.at(-1)).toEqual({type:"image_url",image_url:{url:image.data}})
    expect(body).not.toHaveProperty("temperature")
    expect(body.tools.map((t:any)=>t.function.name)).toEqual(expect.arrayContaining(["view_diagram","render_diagram"]))
    return done
  })
})

test("上下文预算首轮和工具结果均检查",async()=>{
  const opts=options()
  opts.config.contextWindow=100
  let n=0
  await expect(runAgent(opts,async()=>{n++;return done})).rejects.toThrow("超出上下文")
  expect(n).toBe(0)
  opts.config.contextWindow=10000
  opts.source=source+"\n%%"+"字".repeat(11000)
  await expect(runAgent(opts,async()=>{n++;return tools(call("read_file"))})).rejects.toThrow("超出上下文")
  expect(n).toBe(1)
})

test("普通聊天接受字符串和多种文本 content parts，不强制 JSON 或工具",async()=>{
  const variants=["你好，想讨论哪张图？",[{type:"text",text:"可以正常聊天。"},{type:"text",text:{value:"也可以编辑图表。"}}],[{type:"output_text",text:"支持文本数组。"}]]
  for(const content of variants){
    const answer=await runAgent({...options(),question:"你好"},async(_,body:any)=>{
      expect(body).not.toHaveProperty("response_format")
      expect(body.messages[0].content).not.toContain("只有明确要求修改")
      expect(body.messages[0].content).toContain("不需要 JSON")
      return {choices:[{message:{content}}]}
    })
    expect(answer.answer).toBe(typeof content==="string"?content:Array.isArray(content)&&content.length===2?"可以正常聊天。\n也可以编辑图表。":"支持文本数组。")
    expect(answer.pieces).toBeUndefined()
  }
})

test("自主任务可以超过旧轮次和调用数，成功重复读取不触发失败熔断",async()=>{
  let n=0
  const answer=await runAgent(options(),async()=>{
    n++;return n<=12?tools(call("read_file"),call("read_selection")):done
  })
  expect(n).toBe(13)
  expect(answer).toEqual({answer:"请核对预览"})
})

test("错误参数反馈后能修正，不同失败不累计为同一死循环",async()=>{
  let n=0
  const answer=await runAgent(options(),async(_,body:any)=>{
    if(n++<10)return tools(call("find_text",{query:"",extra:n}))
    const replies=body.messages.filter((m:any)=>m.role==="tool")
    expect(replies).toHaveLength(10)
    expect(replies.every((m:any)=>JSON.parse(m.content).error)).toBe(true)
    return done
  })
  expect(answer.answer).toBe("请核对预览")
})

test("大输出上限不因粗略预留阻断普通聊天，缺省上下文不设虚构上限",async()=>{
  const opts=options();opts.config.contextWindow=8000;opts.config.maxTokens=8000
  expect(await runAgent(opts,async()=>done)).toEqual({answer:"请核对预览"})
  delete opts.config.contextWindow;opts.source=source+"\n%%"+"字".repeat(30000)
  expect(await runAgent(opts,async()=>done)).toEqual({answer:"请核对预览"})
})

test("提案可继续修订，始终返回最后一份完整文档",async()=>{
  const first=source.replace("订单","下单"),second=source.replace("确认","完成")
  const replies=[tools(call("propose_edit",{replacements:[first]})),tools(call("propose_edit",{replacements:[second]})),done]

  expect((await runAgent(options(),async()=>replies.shift())).pieces).toEqual([second])
})
