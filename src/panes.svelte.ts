type Pane = 'tree' | 'code' | 'ai'
type Widths = Record<Pane, number>
const key = 'mermaid-studio.panes.v1'
const defaults: Widths = { tree: 208, code: 430, ai: 332 }
function restore(): Widths {
  try {
    const value = JSON.parse(localStorage.getItem(key) || '{}') as Partial<Widths>
    return { tree: bounded(value.tree, defaults.tree, 148, 420), code: bounded(value.code, defaults.code, 240, 860), ai: bounded(value.ai, defaults.ai, 280, 620) }
  } catch { return { ...defaults } }
}
function bounded(value: unknown, fallback: number, min: number, max: number) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback
}
const viewport = $state({ width: typeof window === 'undefined' ? 1440 : window.innerWidth })
const widths = $state<Widths>(typeof localStorage === 'undefined' ? { ...defaults } : restore())
if (typeof window !== 'undefined') window.addEventListener('resize', () => { viewport.width = window.innerWidth })
let visible: Record<Pane, boolean> = { tree: true, code: true, ai: true }
function store() { try { localStorage.setItem(key, JSON.stringify(widths)) } catch { /* storage may be disabled */ } }
let actual={...defaults,canvas:280}
function tracks(tree: boolean, code: boolean, ai: boolean) {
  visible = { tree, code, ai }
  const compact = viewport.width < 1040
  const shown: (Pane|"canvas")[] = []
  if (tree) shown.push('tree')
  if (code) shown.push('code')
  shown.push('canvas')
  if (ai) shown.push('ai')
  const gutters = shown.length - 1
  const minima: Record<string, number> = { tree: 148, code: 240, canvas: 280, ai: 280 }
  const available = Math.max(0, viewport.width - gutters * (compact ? 0 : 6))
  if (compact || shown.reduce((n, pane) => n + minima[pane], 0) > available) {
    const compactTracks: string[] = []
    if (tree) { compactTracks.push('clamp(148px,14vw,244px)'); compactTracks.push('0px') }
    if (code) { compactTracks.push('minmax(0,3fr)'); compactTracks.push('0px') }
    compactTracks.push('minmax(0,4fr)')
    if (ai) { compactTracks.push('0px'); compactTracks.push('clamp(280px,24vw,420px)') }
    return compactTracks.join(' ')
  }
  const fitted = { ...widths }
  let overflow = shown.filter((pane): pane is Pane => pane !== 'canvas').reduce((sum, pane) => sum + fitted[pane], minima.canvas) - available
  for (const pane of ['code', 'ai', 'tree'] as Pane[]) {
    if (!shown.includes(pane) || overflow <= 0) continue
    const cut = Math.min(overflow, fitted[pane] - minima[pane]); fitted[pane] -= cut; overflow -= cut
  }
  const free = Math.max(minima.canvas, available - shown.filter((pane): pane is Pane => pane !== 'canvas').reduce((sum, pane) => sum + fitted[pane], 0))
  actual={...fitted,canvas:free}
  const result: string[] = []
  for (let index = 0; index < shown.length; index++) {
    const pane = shown[index]
    result.push(pane === 'canvas' ? `minmax(${minima.canvas}px, ${free}px)` : `minmax(${minima[pane]}px, ${fitted[pane]}px)`)
    if (index < shown.length - 1) result.push('6px')
  }
  return result.join(' ')
}
function adjacent(pane: Pane) {
  if (pane === 'ai') return visible.ai ? 'canvas' : null
  if (pane === 'tree') return visible.code ? 'code' : 'canvas'
  return pane === 'code' ? 'canvas' : null
}
function resize(pane: Pane, delta: number) {
  if (viewport.width < 1040 || !visible[pane]) return
  const next = adjacent(pane)
  if (!next) return
  const min: Record<string, number> = { tree: 148, code: 240, canvas: 280, ai: 280 }
  const max: Record<string, number> = { tree: 420, code: 860, canvas: Infinity, ai: 620 }
  const signed = pane === 'ai' ? -delta : delta
  const limit = Math.min(max[pane]-actual[pane], actual[next]-min[next])
  const lower = Math.max(min[pane]-actual[pane],actual[next]-max[next])
  const change = Math.max(lower, Math.min(limit,signed))
  if (!change) return
  for (const p of ["tree","code","ai"] as Pane[]) if(visible[p]) widths[p]=actual[p]
  widths[pane]+=change
  if(next!=="canvas")widths[next]-=change
  store()
}
function reset(pane: Pane) {
  if (viewport.width < 1040) return
  resize(pane,(defaults[pane]-actual[pane])*(pane==='ai'?-1:1))
}
export const panes = {
  columns: tracks, resize, reset,
  get compact() { return viewport.width < 1040 },
  get width() { return widths },
}