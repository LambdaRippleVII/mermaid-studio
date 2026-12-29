export type ModelConfig = {
  baseURL: string
  apiKey: string
  model: string
  maxTokens?: number
  contextWindow?: number
  vision?: boolean
  reasoningEffort?: string
  systemPrompt?: string
}

type Level = { id: string; label: string; value: string }
export type Entry = {
  id: string; model: string; displayName?: string; vision?: boolean
  contextWindow?: string | number; maxTokens?: string | number
  reasoning?: boolean; levels?: Level[]; level?: string
}
export type Role = { id: string; name: string; modelId: string; prompt: string }
export type Preferences = { providers: Provider[]; selected: string; globalPrompt: string; roles: Role[]; roleId: string }
export type Provider = {
  id: string
  name: string
  baseURL: string
  entries: Entry[]
  credential?: { address: string; value: string }
}

const storageName = 'mermaid-studio.providers.v1'

function endpoint(value: string): string {
  const url = new URL(value.trim())
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) throw Error()
  if (url.username || url.password || /[?#]/.test(value)) throw Error()
  return url.href.replace(/\/+$/, '')
}

function required(value: string, message: string) {
  if (typeof value !== 'string' || !value.trim()) throw Error(message)
  return value.trim()
}


function tokens(value: string | number | undefined, field: string) {
  if (value == null || !String(value).trim()) return undefined
  const match = /^(\d+(?:\.\d+)?)\s*([km]?)$/i.exec(String(value).trim())
  const n = match ? Number(match[1]) * (match[2] ? (match[2].toLowerCase() === "k" ? 1024 : 1048576) : 1) : NaN
  if (!Number.isSafeInteger(n) || n < 1) throw Error(`${field}须为正整数，可使用 8K 或 1M。`)
  return n
}

export function displayTokens(n?: number | string) {
  if (typeof n !== "number") return n ?? ""
  return !(n % 1048576) ? `${n / 1048576}M` : !(n % 1024) ? `${n / 1024}K` : String(n)
}

function empty(): Preferences {
  return { providers: [], selected: "", globalPrompt: "", roles: [], roleId: "" }
}

// Construct a credential-free snapshot, including when migrating the original v1 format.
function normalize(input: Preferences): Preferences {
  const ids = new Set<string>()
  function unique(id: string) {
    if (typeof id !== "string" || !id || ids.has(id)) throw Error("重复或无效的配置标识。")
    ids.add(id); return id
  }
  const names = new Set<string>()
  const providers = input.providers.map(p => {
    const name = required(p.name, "请填写服务商名称。")
    if (names.has(name)) throw Error(`服务商“${name}”已存在。`)
    names.add(name)
    let baseURL: string
    try { baseURL = endpoint(p.baseURL) }
    catch { throw Error(`请检查“${name}”的接口地址：使用 HTTPS 或本机 HTTP，不含账号、查询参数和片段。`) }
    const aliases = new Set<string>()
    const entries = p.entries.map(e => {
      const model = required(e.model, `请填写“${name}”的模型调用 ID。`)
      const displayName = e.displayName?.trim() || model
      if (aliases.has(displayName)) throw Error(`“${name}”下的显示名称“${displayName}”已存在。`)
      aliases.add(displayName)
      const contextWindow = tokens(e.contextWindow, `${displayName} 的上下文窗口`)
      const maxTokens = tokens(e.maxTokens, `${displayName} 的最大输出`)
      if (contextWindow && maxTokens && maxTokens > contextWindow) throw Error(`${displayName} 的最大输出不能超过上下文窗口。`)
      const labels = new Set<string>()
      const levels = (e.levels ?? []).map(item => {
        const label = required(item.label, `${displayName} 缺少档位名称。`)
        if (labels.has(label)) throw Error(`${displayName} 的档位名称重复。`)
        labels.add(label)
        return { id: unique(item.id), label, value: required(item.value, `${label} 缺少 API 参数值。`) }
      })
      if (e.reasoning && !levels.length) throw Error(`${displayName} 请至少添加一个推理档位。`)
      const level = levels.find(l => l.id === e.level)?.id ?? levels[0]?.id ?? ""
      return { id: unique(e.id), displayName, model, maxTokens, contextWindow, vision: !!e.vision, reasoning: !!e.reasoning, levels, level }
    })
    return { id: unique(p.id), name, baseURL, entries }
  })
  const entries = providers.flatMap(p => p.entries)
  const selected = entries.find(e => e.id === input.selected)?.id ?? entries[0]?.id ?? ""
  const roleNames = new Set<string>(["Agent"])
  const roles = (input.roles ?? []).map(r => {
    const name = required(r.name, "请填写角色名称。")
    if (roleNames.has(name)) throw Error(`角色“${name}”已存在。`)
    roleNames.add(name)
    if (!entries.some(e => e.id === r.modelId)) throw Error(`请在角色设置中为“${name}”重新绑定模型。`)
    return { id: unique(r.id), name, modelId: r.modelId, prompt: r.prompt?.trim() ?? "" }
  })
  const roleId = roles.find(r => r.id === input.roleId)?.id ?? ""
  return { providers, selected, roles, roleId, globalPrompt: input.globalPrompt?.trim() ?? "" }
}

function load(): Preferences {
  try {
    const raw = JSON.parse(localStorage.getItem(storageName) ?? "null")
    if (!raw) return empty()
    // Preserve legacy model prompts as independent roles, never as global instructions.
    if (!raw.roles) {
      raw.roles = []
      for (const p of raw.providers) for (const entry of p.entries) {
        if (!entry.systemPrompt?.trim()) continue
        const id = `legacy-${entry.id}`
        raw.roles.push({ id, modelId: entry.id, name: `${p.name} / ${entry.model}`, prompt: entry.systemPrompt })
        if (entry.id === raw.selected) raw.roleId = id
      }
    }
    return normalize(raw)
  } catch { return empty() }
}

let state = $state(load())
function save(draft: Preferences) {
  const next = normalize(draft)
  try { localStorage.setItem(storageName, JSON.stringify(next)) }
  catch { throw Error("无法写入本地存储，请检查可用空间或存储权限。") }
  next.providers.forEach((p, i) => {
    const src = draft.providers[i]
    if (src.credential?.address === src.baseURL && src.credential.value.trim())
      p.credential = { address: p.baseURL, value: src.credential.value.trim() }
  })
  state = next
}

function role() { return state.roles.find(r => r.id === state.roleId) }
function selected() { return role()?.modelId ?? state.selected }
function entry() { return state.providers.flatMap(p => p.entries).find(e => e.id === selected()) }
function persistChoice() {
  try { localStorage.setItem(storageName, JSON.stringify(normalize(state))) }
  catch { /* Keep session choices usable when local storage is unavailable. */ }
}
export const models = {
  get options() { return state.providers.flatMap(p => p.entries.map(e => ({id:e.id, label:`${p.name} / ${e.displayName || e.model}`}))) },
  get selected() { return selected() },
  set selected(id: string) {
    if (!role() && state.selected !== id && this.options.some(e => e.id === id)) {state.selected = id; persistChoice()}
  },
  get roles() { return state.roles.map(({id,name}) => ({id,name})) },
  get roleId() { return state.roleId },
  set roleId(id: string) {
    if (!id || state.roles.some(r => r.id === id)) {state.roleId = id; persistChoice()}
  },
  get levels() {
    const m = entry()
    return m?.reasoning ? (m.levels ?? []).map(({id,label}) => ({id,label})) : []
  },
  get level() { return entry()?.reasoning ? entry()?.level ?? "" : "" },
  set level(id: string) {
    const m = entry()
    if (m?.reasoning && m.levels?.some(l => l.id === id)) {m.level = id; persistChoice()}
  },
  get active(): ModelConfig | null {
    const e = entry()
    const p = state.providers.find(p => p.entries.some(item => item.id === e?.id))
    if (!p || !e) return null
    return { baseURL: p.baseURL, apiKey: p.credential?.address === p.baseURL ? p.credential.value : "",
      model: e.model, vision: !!e.vision, contextWindow: tokens(e.contextWindow, "上下文"), maxTokens: tokens(e.maxTokens, "最大输出"),
      reasoningEffort: e.reasoning ? e.levels?.find(l => l.id === e.level)?.value : undefined,
      systemPrompt: [state.globalPrompt, role()?.prompt].filter(Boolean).join("\n\n") || undefined }
  },
  draft(): Preferences { return $state.snapshot(state) },
  save
}
