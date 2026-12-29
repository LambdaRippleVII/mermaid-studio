import { deflate } from 'pako'
import { saveExport } from './transport'

export type Scale = 1 | 2 | 3 | 4
export type Format = 'png' | 'svg' | 'mmd' | 'md'
const utf8 = new TextEncoder()

export function asMarkdown(source: string) {
  // Avoid closing the block when a diagram contains Markdown labels.
  let length = 3
  for (const match of source.matchAll(/`+/g)) length = Math.max(length, match[0].length + 1)
  const fence = "`".repeat(length)
  return `${fence}mermaid\n${source}${source.endsWith("\n") ? "" : "\n"}${fence}\n`
}

export function liveEditorLink(source: string) {
  const state = { code: source, mermaid: JSON.stringify({ theme: "default" }), autoSync: true, updateDiagram: true }
  const bytes = deflate(utf8.encode(JSON.stringify(state)), { level: 9 })
  let binary = ""
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192))
  }
  const data = btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "")
  return `https://mermaid.live/edit#pako:${data}`
}

// Only accepts the sanitized SVG returned by renderDiagram, never the live DOM with selection highlights.
export async function toPng(svg: string, scale: Scale): Promise<Blob> {
  const root = new DOMParser().parseFromString(svg, "image/svg+xml").documentElement
  if (!(root instanceof SVGSVGElement)) throw Error("图表尚未就绪。")
  const view = root.viewBox.baseVal
  const width = Math.ceil((view.width || root.width.baseVal.value) * scale)
  const height = Math.ceil((view.height || root.height.baseVal.value) * scale)
  if (!(width > 0 && height > 0)) throw Error("无法确定图表尺寸。")
  if (width > 16384 || height > 16384 || width * height > 32_000_000) {
    throw Error("图片过大，请降低倍率或导出 SVG。")
  }
  root.setAttribute("width", String(width))
  root.setAttribute("height", String(height))
  const data = new XMLSerializer().serializeToString(root)
  const url = URL.createObjectURL(new Blob([data], { type: "image/svg+xml;charset=utf-8" }))
  const canvas = document.createElement("canvas")
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext("2d")
    if (!context) throw Error("无法创建画布。")
    context.fillStyle = "#ffffff"
    context.fillRect(0, 0, width, height)
    context.drawImage(image, 0, 0, width, height)
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(blob => blob ? resolve(blob) : reject(Error("无法编码 PNG。")), "image/png")
    })
  } finally {
    URL.revokeObjectURL(url)
    canvas.width = canvas.height = 0
  }
}

export async function exportFile(format: Format, filename: string, source: string, svg: string, scale: Scale) {
  const leaf = filename.split(/[\\/]/).pop() || "图表"
  const base = leaf.replace(/\.(?:mermaid|mmd)$/i, "") || "图表"
  const name = format === "mmd" && /\.mermaid$/i.test(leaf) ? leaf : `${base}.${format}`
  const bytes = format === "png"
    ? new Uint8Array(await (await toPng(svg, scale)).arrayBuffer())
    : utf8.encode(format === "md" ? asMarkdown(source) : format === "svg" ? svg : source)
  return saveExport(name, bytes)
}

export function copyImage(svg: string, scale: Scale) {
  if (!navigator.clipboard?.write || !window.ClipboardItem) throw Error("无法复制图像，请导出 PNG。")
  return navigator.clipboard.write([new ClipboardItem({ "image/png": toPng(svg, scale) })])
}
