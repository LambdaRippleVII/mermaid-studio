export const themes = {default:"模块分色",forest:"森林",neutral:"石墨",neo:"新蓝图"} as const
export const layouts = {auto:"跟随源码",layered:"分层布局",swimlane:"泳道布局"} as const
export const lines = {auto:"跟随源码",rounded:"圆角正交",step:"直角正交",basis:"平滑曲线"} as const
export type Appearance = {
  theme:keyof typeof themes; layout:keyof typeof layouts; curve:keyof typeof lines
  overrides:Record<string,string>
}
const key='mermaid-studio.render.v1'
export function defaults(): Appearance { return {theme:"default",layout:"auto",curve:"auto",overrides:{}} }
function clean(input:Appearance){
  const result=defaults()
  if(Object.hasOwn(themes,input.theme)) result.theme=input.theme
  if(Object.hasOwn(layouts,input.layout)) result.layout=input.layout
  if(Object.hasOwn(lines,input.curve)) result.curve=input.curve
  result.overrides=Object.fromEntries(Object.entries(input.overrides??{}).filter(([id,color])=>id.startsWith("group:") && typeof color==="string" && /^#[0-9a-f]{6}$/i.test(color)))
  return result
}
function restore(){
  try{return clean(JSON.parse(localStorage.getItem(key)??"{}"))}catch{return defaults()}
}
let current=$state.raw(restore())
let revision=$state(0)
export const renderPrefs={
  get revision(){return revision},
  get current(){return current},
  draft(){return {...current,overrides:{...current.overrides}}},
  apply(input:Appearance){
    current=clean(input); revision++
    try{localStorage.setItem(key,JSON.stringify(current))}catch{/* Session-only when storage is unavailable. */}
  }
}