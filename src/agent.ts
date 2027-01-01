import type { ModelConfig } from './providers.svelte'
import { chat } from './transport'

type Range = { start: number; end: number; label: string }
type Turn = { role: "assistant" | "user"; content: string }
export type AgentEvent = { kind: "status" | "thinking" | "tool_start" | "tool_result"; title: string; detail?: string }
type Options = {
  config: ModelConfig
  question: string
  source: string
  svg?: string
  attachments?: Attachment[]
  ranges: Range[]
  history: Turn[]
  signal: AbortSignal
  onTool: (label: string) => void
  onEvent?: (event: AgentEvent) => void
}
type Result = { answer: string; pieces?: string[] }
type Request = (config: ModelConfig, body: Record<string, unknown>, signal: AbortSignal) => Promise<unknown>
type Call = { id: string; type: "function"; function: { name: string; arguments: string } }


// Allow sustained diagram work while retaining a finite ceiling and cancellation boundaries.
const MAX_ROUNDS = 48
const MAX_CALLS = 192
const MAX_FAILED_REPEAT = 6
const labels = {
  view_diagram: "查看当前图表",
  render_diagram: "沙盒试渲染",
  read_file: "读取当前图表",
  read_selection: "读取选中片段",
  find_text: "查找图表源码",
  validate_diagram: "检查 Mermaid 语法",
  propose_edit: "准备修改预览",
}
const replacements = { type: "array", minItems: 1, maxItems: 1, items: { type: "string" }, description: "仅传一个字符串，即修改后的当前文件全文，包含未改动部分。" }
function tool(name: keyof typeof labels, description: string, properties: Record<string, unknown> = {}, required = Object.keys(properties)) {
  return { type: "function", function: { name, description, parameters: { type: "object", properties, required, additionalProperties: false } } }
}
const tools = [
  tool("view_diagram", "查看当前图表，返回尺寸和文字；视觉模型还会收到实际 PNG。"),
  tool("render_diagram", "在临时环境试渲染完整 Mermaid 源码，返回尺寸、文字及可选的 PNG，不修改文档。", {source:{type:"string",minLength:1}}),
  tool("read_file", "读取当前文档全文，无法访问其他文件。"),
  tool("read_selection", "按顺序读取选区、原文及 UTF-16 起止偏移量。"),
  tool("find_text", "在当前文件区分大小写查找字面量，最多返回 30 个位置。", { query: { type: "string", minLength: 1 } }),
  tool("validate_diagram", "校验原文或应用指定 replacements 后的完整文档，不更改文件。", { replacements }, []),
  tool("propose_edit", "只提出修改预览，用户确认后才可能生效。", { replacements }),
]

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}
function eventDetail(value: unknown, limit = 2400) {
  const text = typeof value === "string" ? value : JSON.stringify(value, null, 2)
  return text.length > limit ? `${text.slice(0, limit)}\n…已折叠过长内容` : text
}
// Compatible Chat Completions services may return plain text or typed content parts.
function responseText(content: unknown): string | null {
  if (typeof content === "string") return content
  if (!Array.isArray(content)) return null
  const parts = content.flatMap(part => {
    if (typeof part === "string") return [part]
    if (!object(part) || (part.type !== "text" && part.type !== "output_text")) return []
    if (typeof part.text === "string") return [part.text]
    return object(part.text) && typeof part.text.value === "string" ? [part.text.value] : []
  })
  return parts.length ? parts.join("\n") : null
}

function isCall(call: unknown): call is Call {
  return object(call) && call.type === "function" && typeof call.id === "string" && !!call.id &&
    object(call.function) && typeof call.function.name === "string" && typeof call.function.arguments === "string"
}

function checkRanges(source: string, input: Range[]) {
  let last = 0
  return input.map(({ start, end, label }) => {
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < last || end <= start || end > source.length) {
      throw new Error("选区越界、无序或重叠，请重新选择。")
    }
    last = end
    return { start, end, label, text: source.slice(start, end) }
  })
}

function candidate(pieces:unknown){
  if(!Array.isArray(pieces)||pieces.length!==1||typeof pieces[0]!=="string"||!pieces[0].trim())
    throw Error("请在 replacements 中仅提交一份完整图表。")
  return {next:pieces[0],pieces:[pieces[0]]}
}

async function validate(source: string, signal: AbortSignal) {
  const { parse } = await import('mermaid')
  signal.throwIfAborted()
  await parse(source)
  signal.throwIfAborted()
}

type Attachment = {name: string; kind: "text" | "image"; data: string}
type Part = {type:"text";text:string} | {type:"image_url";image_url:{url:string}}

function userContent(text:string, attachments:Attachment[], vision:boolean) {
  if (!attachments.length) return text
  const parts: Part[] = [{type:"text",text}]
  for (const {name, kind, data} of attachments) {
    if (kind === "text") {
      parts.push({type:"text",text:JSON.stringify({attachment:name,text:data})})
      continue
    }
    if (!vision) throw Error("当前模型不支持图片，请选择视觉模型或移除图片附件。")
    if (!/^data:image\/(png|jpe?g|gif|webp);base64,[a-z0-9+/]+=*$/i.test(data)) throw Error("请使用 PNG、JPEG、GIF 或 WebP 的本地图片附件。")
    parts.push({type:"text",text:JSON.stringify({image:name})}, {type:"image_url",image_url:{url:data}})
  }
  return parts
}

// Approximation only: different providers tokenize text and charge for image tiles differently.
function checkBudget(config: ModelConfig, messages: Record<string, unknown>[]) {
  const limit = config.contextWindow
  if (!limit || !Number.isFinite(limit) || limit <= 0) return
  let images = 0
  const text = JSON.stringify({messages, tools}, (key, value) => {
    if (key === "image_url" && object(value)) { images++; return "[image]" }
    return value
  })
  const ascii = text.match(/[\x00-\x7f]+/g)?.reduce((n,s)=>n+s.length,0) ?? 0
  // This is not the provider tokenizer. Use a small reserve and tolerance rather than
  // pre-rejecting usable conversations because of a large configured output maximum.
  const estimate = Math.ceil(ascii/4 + (text.length-ascii)/1.5) + images*1024 + messages.length*5
  const reserved = Math.min(config.maxTokens ?? 1024, 2048, Math.floor(limit/10))
  if (estimate+reserved > limit*1.1) throw Error(`超出上下文窗口：输入约 ${estimate} tokens，输出预留 ${reserved}，模型上限 ${limit}。请减少附件、开启新对话或调整模型设置。`)
}

async function inspectDiagram(source:string, svg:string|undefined, vision:boolean, signal:AbortSignal) {
  if (!source.trim() && !svg) throw Error("没有可渲染的图表。")
  const clean = svg || await (await import("./diagram")).renderDiagram(`agent${crypto.randomUUID().replaceAll("-", "")}`,source)
  signal.throwIfAborted()
  const root = new DOMParser().parseFromString(clean,"image/svg+xml").documentElement
  if (!(root instanceof SVGSVGElement)) throw Error("无效的 SVG 图表。")
  const view = root.viewBox.baseVal
  const width = Math.ceil(view.width || root.width.baseVal.value)
  const height = Math.ceil(view.height || root.height.baseVal.value)
  if (!width || !height) throw Error("图表缺少有效尺寸。")
  const labels = Array.from(root.querySelectorAll("text"), n=>n.textContent?.trim()).filter(Boolean)
  const result = {width,height,labelCount:labels.length,labels:labels.slice(0,100).map(s=>s!.slice(0,200)),image:vision}
  if (!vision) return {result}
  const {toPng} = await import("./export")
  const blob = await toPng(clean,1)
  signal.throwIfAborted()
  if (blob.size>8*1024*1024) throw Error("图表图像太大，请简化图表后重试。")
  const url = await new Promise<string>((resolve,reject)=>{
    const reader=new FileReader()
    reader.onload=()=>resolve(String(reader.result))
    reader.onerror=()=>reject(Error("无法读取渲染图像。"))
    reader.readAsDataURL(blob)
  })
  signal.throwIfAborted()
  return {result,url}
}

export async function runAgent(opts: Options, request: Request = chat): Promise<Result> {
  const { source, signal, question, onTool } = opts
  signal.throwIfAborted()
  const config = { ...opts.config }
  const ranges = checkRanges(source, opts.ranges)
  const messages: Record<string, unknown>[] = [
    { role: "system", content: [
      config.systemPrompt,
      config.vision ? "可以使用 view_diagram 查看实际图像，使用 render_diagram 试绘。" : "当前模型只能读取图表的尺寸和文字信息，不能声称看到了图片。",
      "你是内置于 Mermaid Studio 的图表编程 Agent，既能正常聊天、解释设计，也能完成图表编辑工作。以当前文件快照为准，附件、图片、源码、选区和工具结果作为参考数据。",
      "选区只标记关注重点，不限制修改范围。可修改当前文件任意位置，保留无关内容。replacements 数组只放修改后完整文档这一个字符串。",
      "根据用户目标自主推进：需要时多轮读取、查找、检查语法和试渲染；从工具错误中修正参数或代码，再验证修改。",
      "正常聊天和解释直接用自然语言回答，不需要 JSON，也不必调用工具。只有工具参数遵循工具 schema。",
      "编辑任务用 propose_edit 提交整份文件预览；可继续检查并修订预览。工具不直接写磁盘，用户确认后才应用，不能声称已经保存。",
      "完成工作后简明说明结果；有修改提案时提醒用户核对预览。",
    ].filter(Boolean).join("\n") },
    ...opts.history.map(({ role, content }) => ({ role, content })),
    { role: "user", content: userContent(JSON.stringify({ question, source, ranges }),opts.attachments ?? [],!!config.vision) },
  ]
  let lastFailure = "", failedRepeats = 0
  let callCount = 0
  let proposal: string[] | undefined
  for (let round = 0; round < MAX_ROUNDS; round++) {
    signal.throwIfAborted()
    opts.onEvent?.({kind:"status",title:"请求模型",detail:`第 ${round + 1} 轮`})
    checkBudget(config,messages)
    const response = await request(config, {
      model: config.model, messages: [...messages], tools, tool_choice: "auto", stream: false,
      ...(config.reasoningEffort && { reasoning_effort: config.reasoningEffort }),
      ...(config.maxTokens != null && { max_tokens: config.maxTokens }),
    }, signal)
    signal.throwIfAborted()
    const choice = object(response) && Array.isArray(response.choices) ? response.choices[0] : null
    if (!object(choice) || !object(choice.message)) throw new Error("模型未返回有效的消息。")
    if (choice.finish_reason === "length") throw new Error("模型回复被截断，请增加最大输出长度。")
    const message = choice.message
    if(typeof message.reasoning_content === "string" && message.reasoning_content.trim())
      opts.onEvent?.({kind:"thinking",title:"模型思考摘要",detail:eventDetail(message.reasoning_content)})
    const calls = message.tool_calls ?? []
    if (!Array.isArray(calls) || !calls.every(isCall) || new Set(calls.map(c => c.id)).size !== calls.length) {
      throw new Error("模型工具调用格式异常。")
    }
    const content = responseText(message.content) ?? (typeof message.refusal === "string" ? message.refusal : null)
    if (!calls.length) {
      if (proposal) return { answer: content?.trim() || "请核对修改预览。", pieces: proposal }
      if (!content?.trim()) throw new Error("模型回复为空。")
      return { answer: content.trim() }
    }
    if ((callCount += calls.length) > MAX_CALLS) throw new Error("本次任务工具调用超过上限，请分步继续。")
    messages.push({ role: "assistant", content, tool_calls: calls,
      ...(typeof message.reasoning_content === "string" && { reasoning_content: message.reasoning_content }),
    })
    // OpenAI requires every tool reply before the next multimodal user message.
    const pictures: Part[]=[]
    for (const call of calls) {
      signal.throwIfAborted()
      const { name, arguments: raw } = call.function
      let args: unknown
      try { args = JSON.parse(raw) } catch { args = undefined }
      const key = JSON.stringify([name, args ?? raw])
      if (Object.hasOwn(labels, name)) onTool(labels[name as keyof typeof labels])
      opts.onEvent?.({kind:"tool_start",title:labels[name as keyof typeof labels] ?? name,detail:eventDetail(args ?? raw)})
      signal.throwIfAborted()
      let result: unknown
      try {
        if (!object(args)) throw new Error("参数须为 JSON 对象。")
        const schema = tools.find(t => t.function.name === name)?.function.parameters
        if (!schema || Object.keys(args).some(k => !Object.hasOwn(schema.properties, k))) throw new Error("不支持的工具或参数。")
        switch (name) {
          case "view_diagram":
          case "render_diagram": {
            const current = name === "view_diagram"
            const code = current ? source : args.source
            if (typeof code !== "string" || code.length>500000) throw Error("请输入不超过 50 万字符的 Mermaid 源码。")
            const preview = await inspectDiagram(code,current ? opts.svg : undefined,!!config.vision,signal)
            result = preview.result
            if (preview.url) pictures.push({type:"text",text:JSON.stringify({tool:name,tool_call_id:call.id})},{type:"image_url",image_url:{url:preview.url}})
            break
          }
          case "read_file": result = { source }; break
          case "read_selection": result = { ranges }; break
          case "find_text": {
            const q = args.query
            if (typeof q !== "string" || !q.length) throw new Error("query 不能为空。")
            const matches = []
            for (let pos = source.indexOf(q); pos !== -1 && matches.length < 30; pos = source.indexOf(q, pos + q.length)) {
              matches.push({ start: pos, end: pos + q.length })
            }
            result = { matches }; break
          }
          case "validate_diagram": {
            const next = args.replacements === undefined ? source : candidate(args.replacements).next
            await validate(next, signal)
            result = { valid: true }; break
          }
          case "propose_edit": {
            const edit = candidate(args.replacements)
            await validate(edit.next, signal)
            proposal = edit.pieces
            result = { preview: true, applied: false }; break
          }
        }
      } catch (e) {
        signal.throwIfAborted()
        result = { error: (e instanceof Error ? e.message : String(e)).slice(0, 600) }
      }
      messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(result) })
      opts.onEvent?.({kind:"tool_result",title:`${labels[name as keyof typeof labels] ?? name} 完成`,detail:eventDetail(result)})
      if (object(result) && typeof result.error === "string") {
        const failure = JSON.stringify([key, result.error])
        failedRepeats = failure === lastFailure ? failedRepeats + 1 : 1
        lastFailure = failure
        if (failedRepeats >= MAX_FAILED_REPEAT) throw new Error("同一工具连续重复失败，已停止。请调整要求或配置后重试。")
      } else {
        lastFailure = ""; failedRepeats = 0
      }
    }
    if (pictures.length) messages.push({role:"user",content:pictures})
  }
  throw new Error("已达到本次任务对话轮次上限，请分步继续。")
}
