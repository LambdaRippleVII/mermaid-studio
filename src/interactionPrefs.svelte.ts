export const zoomModes = { off: "不自动放大", gentle: "轻微放大", fit: "自动适配" } as const
export const motionModes = { off: "关闭动画", fast: "快速", normal: "标准", slow: "慢速" } as const
export const relationModes = { direct: "直接关系", upstream: "上游关系", downstream: "下游关系", all: "全部关系" } as const
export type InteractionPrefs = {
  zoom: keyof typeof zoomModes
  motion: keyof typeof motionModes
  relationHighlight: boolean
  relationMode: keyof typeof relationModes
  flowAnimation: boolean
}

const key = "mermaid-studio.interaction.v1"
export function defaults(): InteractionPrefs { return { zoom: "off", motion: "normal", relationHighlight: true, relationMode: "direct", flowAnimation: true } }
function clean(input: Partial<InteractionPrefs> | null | undefined): InteractionPrefs {
  const result = defaults()
  if (input?.zoom && Object.hasOwn(zoomModes, input.zoom)) result.zoom = input.zoom as InteractionPrefs["zoom"]
  if (input?.motion && Object.hasOwn(motionModes, input.motion)) result.motion = input.motion as InteractionPrefs["motion"]
  if (typeof input?.relationHighlight === "boolean") result.relationHighlight = input.relationHighlight
  if (input?.relationMode && Object.hasOwn(relationModes, input.relationMode)) result.relationMode = input.relationMode as InteractionPrefs["relationMode"]
  if (typeof input?.flowAnimation === "boolean") result.flowAnimation = input.flowAnimation
  return result
}
function restore() {
  try { return clean(JSON.parse(localStorage.getItem(key) ?? "null")) } catch { return defaults() }
}

let current = $state<InteractionPrefs>(restore())
let revision = $state(0)
export const interactionPrefs = {
  get current() { return current },
  get revision() { return revision },
  draft() { return { ...current } },
  apply(input: InteractionPrefs) {
    current = clean(input); revision++
    try { localStorage.setItem(key, JSON.stringify(current)) } catch { /* session-only */ }
  },
}
