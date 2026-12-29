// Mermaid 13 writes flat sibling layers, not nested SVG groups. Match node centres
// to the smallest enclosing cluster in diagram units, even before mounting the SVG.
import type { Appearance } from './renderPrefs.svelte'
const colors = [
  ['#f0f5ff','#dceaff','#4a70ab','#234777'],
  ['#edf9f6','#d0f1e8','#2d8573','#14584e'],
  ['#f6f2fc','#e9def9','#8863ae','#5b3981'],
  ['#fff3ee','#ffdfd3','#ba684a','#843f2e'],
  ['#edf7fb','#d6eef8','#3e819f','#215876'],
  ['#f5f8eb','#e6efc9','#728e43','#445b26']
] as const

function diamond(shape:Element) {
  // Rounded diamonds use four quadratic corners with control points on the axes.
  if (shape.localName==='path') {
    const corners=Array.from((shape.getAttribute('d')??'').matchAll(/Q(-?[\d.]+)[,\s]+(-?[\d.]+)/g), m=>[Number(m[1]),Number(m[2])])
    return corners.length===4 && corners.every(([x,y])=>(x===0)!==(y===0)) && new Set(corners.map(([x,y])=>`${Math.sign(x)},${Math.sign(y)}`)).size===4
  }
  const pts = shape.getAttribute('points')?.trim().split(/[\s,]+/).map(Number)
  return pts?.length===8 && pts[0]===pts[4] && pts[3]===pts[7] && pts[2]!==pts[6] && pts[1]!==pts[5]
}

function mix(hex:string,base:number,amount:number){
  const channels=[1,3,5].map(i=>Math.round(base+(parseInt(hex.slice(i,i+2),16)-base)*amount))
  return `rgb(${channels.join(",")})`
}
function modules(root:Element,prefs:Appearance) {
  const sequence={default:[0,1,2,3,4,5],forest:[1,5,4],neutral:[6],neo:[4,2,0]}[prefs.theme]
  const extra:string[]=[]
  const boxes = Array.from(root.querySelectorAll(':scope > .clusters > .cluster'), (cluster, index) => {
    const rect = cluster.querySelector(':scope > rect.swimlane-body, :scope > rect:not(.swimlane-title)')
    const size = (key: string) => Number(rect?.getAttribute(key))
    const x=size('x'), y=size('y'), w=size('width'), h=size('height')
    const key='group:'+(cluster.getAttribute('data-id')||cluster.getAttribute('data-ast')||cluster.textContent?.trim()||index)
    cluster.setAttribute('data-studio-key',key)
    const color=prefs.overrides[key]
    let tone=String(sequence[index%sequence.length])
    if(color&&/^#[a-f0-9]{6}$/i.test(color)){
      tone=`custom-${index}`
      extra.push(`${scope} [data-module="${tone}"]{--paper:${mix(color,255,.08)};--card:${mix(color,255,.21)};--pen:${mix(color,0,.8)};--title:${mix(color,0,.46)}}`)
    }
    cluster.setAttribute('data-module',tone)
    return { x,y,right:x+w,bottom:y+h,area:w*h,tone }
  }).sort((a,b)=>a.area-b.area)
  for (const node of root.querySelectorAll(':scope > .nodes > .node')) {
    const coords = /^translate\(([^)]+)\)/.exec(node.getAttribute('transform') ?? '')
    const [x,y] = (coords?.[1] ?? '').trim().split(/[\s,]+/).map(Number)
    const owner = boxes.find(b=>b.area>0 && b.x<=x && x<=b.right && b.y<=y && y<=b.bottom)
    node.setAttribute('data-module',owner?.tone ?? (boxes.length ? 'neutral' : String(sequence[0])))
    if (Array.from(node.querySelectorAll('polygon,path')).some(diamond)) node.setAttribute('data-decision','true')
  }
  return extra.join('\n')
}

// CSS never incorporates source IDs, labels, declarations or arbitrary paint values.
const scope = 'svg.mermaid-paper.mermaid-flowchart'
const rules = [
  `${scope}{--paper:#f4f6f8;--card:#e8edf3;--pen:#687e96;--title:#30425b}`,
  ...colors.map(([paper,card,pen,title],i)=>`${scope} [data-module="${i}"]{--paper:${paper};--card:${card};--pen:${pen};--title:${title}}`),
  `${scope} .clusters .cluster>rect{fill:var(--paper);stroke:var(--pen);stroke-opacity:.75;stroke-width:1.35;rx:10px}`,
  `${scope} .cluster>rect.swimlane-title{fill:var(--card)}`,
  `${scope} .cluster text{fill:var(--title);font-weight:600}`,
  `${scope} .nodes .node :is(rect,polygon,circle,ellipse,path)[fill]:not([fill=none]){fill:var(--card);stroke:var(--pen);stroke-width:1.6}`,
  `${scope} .nodes .node text{fill:#152d43}`,
  `${scope} .nodes .node[data-decision] :is(path,polygon)[fill]:not([fill=none]){fill:#ffe8ab;stroke:#ad7008;stroke-width:2}`,
  `${scope} .nodes .node[data-decision] text{fill:#613b00;font-weight:600}`,
  `${scope} .edgePaths .edge:not(.edge-thickness-invisible)>path:not(.marker){fill:none;stroke:#52687d;stroke-width:1.65}`,
  `${scope} .edgePaths .edge.edge-thickness-thick>path:not(.marker){stroke-width:3}`,
  `${scope} .edgePaths .edge .marker[fill]{fill:#334e68;stroke:none}`,
  `${scope} .edgePaths .edge .marker:not([fill]){fill:none;stroke:#334e68}`,
  `${scope} .edgeLabel rect{fill:#fff;stroke:#c9d6e2;stroke-width:1;rx:5px}`,
  `${scope} .edgeLabel text{fill:#344a60}`,
].join('\n')

export function styleDiagram(root:Element,prefs:Appearance){
  root.classList.add('mermaid-paper')
  if(!root.classList.contains('mermaid-flowchart'))return
  const custom=modules(root,prefs)
  const style = document.createElementNS('http://www.w3.org/2000/svg','style')
  style.textContent=rules+'\n'+custom
  root.prepend(style)
}