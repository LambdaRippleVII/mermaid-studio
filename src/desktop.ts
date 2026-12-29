import { invoke, isTauri } from '@tauri-apps/api/core'

export const isDesktop = isTauri()
type Project = { name: string; paths: string[] }
type Session = Project & { id: number }
let active: Session | null = null
let opening = false

export async function chooseProject(): Promise<Project | null> {
  if (opening) throw new Error('已有文件夹选择窗口')
  opening = true
  try {
    const project = await invoke<Session | null>('choose_project')
    if (!project) return null
    active = project
    return { name: project.name, paths: project.paths }
  } finally {
    opening = false
  }
}

function session() {
  if (!active || opening) throw new Error('请先完成项目选择')
  return active.id
}

export async function readDiagram(path: string): Promise<string> {
  const id = session()
  const text = await invoke<string>('read_diagram', { id, path })
  if (session() !== id) throw new Error('项目已切换')
  return text
}

export async function saveDiagram(path: string, text: string, original: string | null): Promise<void> {
  await invoke('save_diagram', { id: session(), path, text, original })
}

export type SingleFile = { id: string; name: string; text: string }
let filePicker = false
export async function chooseFile(): Promise<SingleFile | null> {
  if(filePicker) throw new Error("已有文件选择窗口")
  filePicker=true
  try { return await invoke<SingleFile | null>("choose_file") } finally { filePicker=false }
}
export async function startupFile(): Promise<SingleFile | null> { return invoke<SingleFile | null>("startup_file") }
export async function saveSingle(id: string, text: string, original: string): Promise<void> { await invoke("save_single", {id,text,original}) }
export async function windowsIntegration(action: "defaults"|"add"|"remove"): Promise<string> { return invoke<string>("windows_integration", {action}) }

