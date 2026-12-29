import { invoke, isTauri } from '@tauri-apps/api/core'
import type { ModelConfig } from './providers.svelte'

const limit = 16 * 1024 * 1024
const types: Record<string, string> = {
  mmd: 'text/plain;charset=utf-8', mermaid: 'text/plain;charset=utf-8',
  svg: 'image/svg+xml', png: 'image/png', md: 'text/markdown;charset=utf-8',
}

function endpoint(base: string): string {
  let url: URL
  try { url = new URL(base.trim()) } catch { throw Error('模型接口地址无效。') }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:'))
    throw Error('请使用 HTTPS 或本机 HTTP 服务。')
  if (url.username || url.password || url.search || url.hash) throw Error('接口地址不能包含凭据、参数或锚点。')
  url.pathname = url.pathname.replace(/\/+$/, '')
  if (!url.pathname.endsWith('/chat/completions')) url.pathname = url.pathname.replace(/\/+$/, '') + '/chat/completions'
  return url.href
}

async function browserChat(url: string, key: string, payload: string, signal: AbortSignal) {
  const response = await fetch(url, {
    method: 'POST', redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer',
    headers: { 'Content-Type': 'application/json', ...(key ? {Authorization: `Bearer ${key}`} : {}) },
    body: payload, signal,
  }).catch(() => { throw Error('无法连接模型，请检查地址、网络及浏览器跨域设置。') })
  if (!response.ok) throw Error(`模型服务返回 HTTP ${response.status}`)
  const reader = response.body?.getReader()
  if (!reader) throw Error('模型未返回内容。')
  let size = 0, output = ''
  const decoder = new TextDecoder()
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > limit) { void reader.cancel(); throw Error('模型回复过大。') }
      output += decoder.decode(value, {stream:true})
    }
    return output + decoder.decode()
  } finally { reader.releaseLock() }
}

export async function chat(config: ModelConfig, body: Record<string, unknown>, signal: AbortSignal): Promise<any> {
  signal.throwIfAborted()
  const url = endpoint(config.baseURL)
  const key = config.apiKey?.trim() ?? ''
  if (/[^\x21-\x7e]/.test(key)) throw Error('密钥格式不正确。')
  const payload = JSON.stringify({ model: config.model, ...body, stream:false })
  if (new TextEncoder().encode(payload).length > limit) throw Error('请求过大，请缩小选区。')
  const native = isTauri()
  const id = crypto.randomUUID()
  const timeout = AbortSignal.timeout(125000)
  const stop = AbortSignal.any([signal, timeout])
  const abort = () => {
    if (native) void invoke('cancel_chat', { id }).catch(() => {})
  }
  stop.addEventListener('abort', abort, {once:true})
  try {
    const raw = native
      ? await invoke<string>('chat_request', { id, url, key, payload })
      : await browserChat(url, key, payload, stop)
    stop.throwIfAborted()
    try { return JSON.parse(raw) } catch { throw Error('模型服务未返回有效 JSON。') }
  } catch (error) {
    if (signal.aborted) throw new DOMException('请求已取消。', 'AbortError')
    if (timeout.aborted) throw Error('模型请求超时。')
    throw error instanceof Error ? error : Error(String(error))
  } finally { stop.removeEventListener('abort', abort) }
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
