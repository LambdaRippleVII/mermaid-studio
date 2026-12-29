import {createLanguageService, type Range} from "@mermaid-js/language-service"
import {createMermaid} from "mermaid"

const service = createLanguageService()
const detector = createMermaid()
const uri = "file:///hover.mmd"

export async function hoverIndex(root: SVGSVGElement, text: string) {
  const shapes = new Map<string, Element[]>()
  const edges = new Map<string,string>()
  for (const el of root.querySelectorAll("[data-ast]")) {
    const id = el.getAttribute("data-ast")!
    const group = shapes.get(id) ?? []
    group.push(el); shapes.set(id,group)
    const key = el.getAttribute("data-id")
    if (key && el.classList.contains("edge")) edges.set(key,id)
  }
  for (const el of root.querySelectorAll(".edgeLabel[data-id]:not([data-ast])")) {
    const id = edges.get(el.getAttribute("data-id")!)
    if (id) shapes.get(id)?.push(el)
  }
  if (!shapes.size) return null
  await service.preload({types:[detector.detectType(text)]})
  if (!root.isConnected) return null
  const cached = service.get(uri)
  const doc = cached?.text === text ? cached : service.update(uri,text)
  const mentions = new Map<string,Range[]>()
  function ranges(id:string) {
    const known = mentions.get(id)
    if (known) return known
    const result: Range[] = []
    for (let n=1; ; n++) {
      const key = n===1 ? id : `${id}@${n}`
      const r = doc.rangeOf(key)
      if (!r) break
      if ((n===1 || !shapes.has(key)) && r.start>=0 && r.end>r.start && r.end<=text.length) result.push(r)
      if (/@\d+$/.test(id)) break
    }
    mentions.set(id,result)
    return result
  }
  function at(offset:number) {
    if (!Number.isInteger(offset) || offset<0 || offset>=text.length) return
    for (const id of doc.astAt(offset)) {
      if (shapes.has(id)) return id
      const base=id.replace(/@\d+$/,"")
      if (shapes.has(base)) return base
    }
  }
  function target(el:Element) {
    const owner=el.closest("[data-ast],.edgeLabel[data-id]")
    if (!owner || !root.contains(owner)) return
    return owner.getAttribute("data-ast") ?? edges.get(owner.getAttribute("data-id")??"")
  }
  return {shapes, ranges, at, target}
}