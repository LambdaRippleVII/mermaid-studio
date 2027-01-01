import { renderPrefs, type Appearance } from './renderPrefs.svelte'
import { styleDiagram } from './palette'
import DOMPurify from 'dompurify'
import { createMermaid } from 'mermaid'
import { createLanguageService, type DocumentSnapshot, type Range } from '@mermaid-js/language-service'

type Box = { left: number; top: number; width: number; height: number }
type Target = { start: number; end: number; label: string }
export function fallbackRanges(source:string,id:string): Range[] {
  const raw=id.replace(/^n:/,'').replace(/@\d+$/,'')
  if(!raw)return []
  if(raw.startsWith('group:')){
    const name=raw.slice(6).replace(/[.*+?^${}()|[\]\\]/g,'\\$&')
    const lines=source.split(/\n/), offsets:number[]=[];let offset=0
    for(const line of lines){offsets.push(offset);offset+=line.length+1}
    const start=lines.findIndex(line=>new RegExp(`^\\s*subgraph\\s+${name}(?:\\b|\\[)`).test(line))
    if(start<0)return []
    let depth=0,end=start
    for(let i=start;i<lines.length;i++){
      if(/^\s*subgraph\b/.test(lines[i]))depth++
      if(/^\s*end\s*$/.test(lines[i])&&--depth===0){end=i;break}
    }
    return [{start:offsets[start],end:offsets[end]+lines[end].length}]
  }
  const escaped=raw.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')
  const re=new RegExp(`(?<![\\p{L}\\p{N}_-])${escaped}(?=\\s*(?:[\\[({>]|--|&|$))`,'gu')
  const ranges:Range[]=[]
  for(const match of source.matchAll(re)){
    const start=match.index??-1
    if(start<0)continue
    const lineStart=source.lastIndexOf('\n',start-1)+1
    const lineEnd=source.indexOf('\n',start)<0?source.length:source.indexOf('\n',start)
    if(lineEnd>lineStart)ranges.push({start:lineStart,end:lineEnd})
    if(ranges.length>=8)break
  }
  return ranges
}
function createEngine(prefs:Appearance){
  const instance=createMermaid()
  instance.initialize({
  theme:prefs.theme,
  ...(prefs.layout==="auto" ? {} : {layout:prefs.layout}),
  securityLevel:'stricter', output:{ dataAst:true, cssVariables:false }, linkSchemes:[],
  themeVariables:{fontFamily:'Microsoft YaHei UI, Noto Sans SC, Segoe UI, sans-serif',fontSize:'15px'},
  flowchart:{...(prefs.curve==="auto" ? {} : {curve:prefs.curve}),wrappingWidth:192,diagramPadding:16,nodeSpacing:44,rankSpacing:64,subGraphTitleMargin:{top:6,bottom:6}}
  })
  return instance
}
let settings=renderPrefs.current
let engine=createEngine(settings)
const service = createLanguageService()

export async function renderDiagram(id: string, source: string): Promise<string> {
  const prefs=renderPrefs.current
  if(prefs!==settings){engine=createEngine(prefs);settings=prefs}
  const { svg } = await engine.render(id, source)
  const fragment = DOMPurify.sanitize(svg, {
    USE_PROFILES: { svg: true }, RETURN_DOM_FRAGMENT: true,
    FORBID_TAGS: ['script', 'style', 'foreignObject', 'image', 'animate', 'animateTransform', 'set'],
    FORBID_ATTR: ['style', 'href', 'xlink:href', 'target'],
    ADD_ATTR: ['data-ast', 'data-id'],
  })
  const root = fragment?.firstElementChild
  if (!fragment || root?.localName !== 'svg' || root.namespaceURI !== 'http://www.w3.org/2000/svg' || fragment.childElementCount !== 1) throw Error('渲染结果不是有效的 SVG。')
  styleDiagram(root,prefs)
  return new XMLSerializer().serializeToString(root)
}

// A repeated reference may share a drawing with its declaration. Prefer the occurrence
// whose range includes a label, never a different shape with its own numbered ID.
function declaration(doc: DocumentSnapshot, id: string, drawn: Set<string>): Range | undefined {
  const first = doc.rangeOf(id)
  if (!first || !id.startsWith('n:') || /@\d+$/.test(id)) return first
  const refs = new Map(doc.references(first.start).map(r => [r.start, r.end]))
  const labeled = (r: Range) => (refs.get(r.start) ?? r.end) < r.end
  if (labeled(first)) return first
  for (let i = 2; ; i++) {
    const next = `${id}@${i}`
    const range = doc.rangeOf(next)
    if (!range) return first
    if (!drawn.has(next) && labeled(range)) return range
  }
}

// A diagonal edge’s bounding box includes large areas of empty canvas. Sample the
// actual path in viewport coordinates for clicks; boxes only select enclosed edges.
function edgeHit(el: Element, box: Box, click: boolean) {
  const b = el.getBoundingClientRect()
  if (!click) return b.left >= box.left && b.top >= box.top &&
    b.right <= box.left + box.width && b.bottom <= box.top + box.height
  const paths = el instanceof SVGGeometryElement ? [el] : el.querySelectorAll<SVGGeometryElement>("path, line, polyline")
  for (const path of paths) {
    const matrix = path.getScreenCTM()
    if (!matrix) continue
    const length = path.getTotalLength()
    const scale = Math.max(Math.hypot(matrix.a, matrix.b), Math.hypot(matrix.c, matrix.d))
    const steps = Math.min(2048, Math.max(1, Math.ceil(length * scale / 4)))
    for (let i = 0; i <= steps; i++) {
      const p = path.getPointAtLength(length * i / steps).matrixTransform(matrix)
      if (Math.hypot(p.x - box.left, p.y - box.top) <= 5) return true
    }
  }
  return false
}

function hits(el: Element, box: Box, click: boolean): boolean {
  if (el.classList.contains('participant')) {
    return Array.from(el.querySelectorAll('rect, text, circle, polygon')).some(part => hits(part, box, click))
  }
  const b = el.getBoundingClientRect()
  const slop = click ? 5 : 0
  if ((!b.width && !b.height) || b.right < box.left - slop || b.left > box.left + box.width + slop ||
      b.bottom < box.top - slop || b.top > box.top + box.height + slop) return false
  if (el.classList.contains('edge')) return edgeHit(el, box, click)
  return b.right >= box.left && b.left <= box.left + box.width &&
    b.bottom >= box.top && b.top <= box.top + box.height
}

export async function selectDiagram(svg: SVGSVGElement, source: string, box: Box): Promise<Target[]> {
  svg.querySelectorAll('.picked').forEach(el => el.classList.remove('picked'))
  if (![box.left, box.top, box.width, box.height].every(Number.isFinite) || box.width < 0 || box.height < 0) return []
  const click = box.width <= 4 && box.height <= 4
  const groups = new Map<string, Element[]>()
  const edges = new Map<string, string>()
  for (const el of svg.querySelectorAll('[data-ast]')) {
    const id = el.getAttribute('data-ast')
    if (!id) continue
    const group = groups.get(id) ?? []
    group.push(el); groups.set(id, group)
    const key = el.getAttribute('data-id')
    if (key && el.classList.contains('edge')) edges.set(key, id)
  }
  for (const el of svg.querySelectorAll('.edgeLabel[data-id]:not([data-ast])')) {
    const id = edges.get(el.getAttribute('data-id')!)
    if (id) groups.get(id)?.push(el)
  }
  const chosen = [...groups].filter(([, elements]) => elements.some(el => {
    // Do not select enclosing containers when clicking an object inside.
    if (el.matches('.cluster, .fragment, .box, .rect, .loopSection')) return click && el.classList.contains('cluster')
    return hits(el, box, click)
  }))
  if (!chosen.length || (click && chosen.length !== 1)) return []
  const type = engine.detectType(source)
  await service.preload({ types: [type] })
  const doc = service.update('file:///selection.mmd', source)
  if (doc.text !== source) return []
  const drawn = new Set(groups.keys())
  const targets: Target[] = []
  for (const [id] of chosen) {
    const r = declaration(doc, id, drawn) ?? fallbackRanges(source,id)[0]
    if (!r || r.start < 0 || r.end <= r.start || r.end > source.length) return []
    targets.push({ start: r.start, end: r.end, label: id })
  }
  // A selected edge may already include one or both endpoint declarations.
  const result: Target[] = []
  for (const item of targets.sort((a,b) => a.start - b.start || b.end - a.end)) {
    const last = result.at(-1)
    if (!last || item.start >= last.end) result.push(item)
    else {
      last.end = Math.max(last.end, item.end)
      last.label += '、' + item.label
    }
  }
  for (const [, elements] of chosen) for (const el of elements) el.classList.add('picked')
  return result
}
