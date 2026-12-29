import { createLanguageService, type DocumentSnapshot } from '@mermaid-js/language-service'

const service = createLanguageService()
const uri = 'file:///outline.mmd'
let ready: Promise<void> | undefined
export async function snapshot(source: string) {
  await (ready ??= service.preload())
  const last = service.get(uri)
  return last?.text === source ? last : service.update(uri, source)
}

export function renameSymbol(doc: DocumentSnapshot, offset: number, name: string) {
  const next = name.trim()
  if (!next) throw Error('名称不能为空。')
  const result = doc.rename(offset, next)
  if ('refused' in result) throw Error(result.refused.includes('already') ? `“${next}”已存在，请换一个名称。` : `无法重命名：${result.refused}`)
  let text = doc.text
  for (const {range, newText} of [...result.edits].sort((a,b)=>b.range.start-a.range.start)) {
    text = text.slice(0,range.start) + newText + text.slice(range.end)
  }
  return text
}