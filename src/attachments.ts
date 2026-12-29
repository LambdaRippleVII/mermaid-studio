import { Unzip, UnzipInflate } from 'fflate'
import { Parser } from 'htmlparser2'

export type Attachment = { name: string; kind: 'image' | 'text'; data: string }

const MAX_FILE_BYTES = 16 * 1024 * 1024
const MAX_TEXT_CHARS = 1_000_000
const MAX_DOCX_OUTPUT = 8 * 1024 * 1024
const MAX_IMAGE_EDGE = 1800
const MAX_IMAGE_DATA_CHARS = 2_000_000

function fail(message: string): never { throw new Error(message) }
function basename(name: string) { return name.replace(/\\/g, '/').split('/').pop() || '附件' }
function checkSize(size: number) {
  if (!Number.isSafeInteger(size) || size < 0 || size > MAX_FILE_BYTES) fail('附件超过 16 MiB，请先压缩或拆分。')
}
function textAttachment(name: string, value: string): Attachment {
  const text = value.replace(/\u0000/g, '').replace(/\r\n?/g, '\n').trim()
  if (!text) fail('附件中没有可读取的文本。')
  if (text.length > MAX_TEXT_CHARS) fail('提取文本超过 100 万字符，请先缩小文档。')
  return { name, kind: 'text', data: text }
}

function imageAttachment(name: string, file: File): Promise<Attachment> {
  return createImageBitmap(file).then((bitmap): Attachment => {
    try {
      const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(bitmap.width, bitmap.height))
      const width = Math.max(1, Math.round(bitmap.width * scale))
      const height = Math.max(1, Math.round(bitmap.height * scale))
      const canvas = document.createElement('canvas')
      canvas.width = width; canvas.height = height
      const context = canvas.getContext('2d')
      if (!context) fail('无法读取图片，请转换为 PNG 或 JPEG 后重试。')
      context.fillStyle = '#fff'
      context.fillRect(0, 0, width, height)
      context.drawImage(bitmap, 0, 0, width, height)
      const data = canvas.toDataURL('image/jpeg', 0.82)
      if (data.length > MAX_IMAGE_DATA_CHARS) fail('图片压缩后仍超过 2 MB，请先缩小图片。')
      return { name, kind: 'image', data }
    } finally { bitmap.close() }
  }).catch(error => {
    if (error instanceof Error && /超过|无法读取/.test(error.message)) throw error
    throw new Error('图片无法解码，请转换为 PNG 或 JPEG 后重试。')
  })
}

export async function parseHtml(html: string): Promise<Attachment> {
  if (typeof html !== 'string') fail('HTML 内容格式无效。')
  if (html.length > MAX_TEXT_CHARS * 4) fail('HTML 附件过大，请先精简内容。')
  const chunks: string[] = []
  let chars = 0, skip = 0, depth = 0
  const parser = new Parser({
    onopentag(name) {
      if (++depth > 512) fail('HTML 嵌套过深。')
      const tag = name.toLowerCase()
      if (skip || tag === 'head' || tag === 'script' || tag === 'style' || tag === 'noscript' || tag === 'template' || tag === 'svg') { skip++; return }
      if (/^(address|article|aside|blockquote|br|dd|div|dl|dt|fieldset|figcaption|figure|footer|form|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|table|tbody|td|th|thead|tr|ul)$/.test(tag)) chunks.push('\n')
    },
    onclosetag(name) {
      depth--
      const tag = name.toLowerCase()
      if (skip) { skip--; return }
      if (/^(address|article|aside|blockquote|dd|div|dl|dt|fieldset|figcaption|figure|footer|form|h[1-6]|header|li|main|nav|ol|p|pre|section|table|tbody|td|th|thead|tr|ul)$/.test(tag)) chunks.push('\n')
    },
    ontext(value) {
      if (skip) return
      chars += value.length
      if (chars > MAX_TEXT_CHARS) fail('HTML 正文超过 100 万字符，请先精简内容。')
      chunks.push(value)
    },
  }, { decodeEntities: true, lowerCaseTags: true })
  parser.write(html); parser.end()
  return textAttachment('HTML 内容', chunks.join('').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n'))
}

async function parseDocx(file: File): Promise<Attachment> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let outputBytes = 0, documentText = '', found = false, done = false, count = 0
  const unzip = new Unzip(entry => {
    if (++count > 4096) fail('DOCX 的压缩条目过多。')
    if (entry.name !== 'word/document.xml') return
    if (found) fail('DOCX 包含重复的正文。')
    found = true
    if ((entry.originalSize ?? 0) > MAX_DOCX_OUTPUT) fail('DOCX 解压后的正文超过 8 MiB。')
    entry.ondata = (error, chunk, final) => {
      if (error) fail('DOCX 正文解压失败。')
      outputBytes += chunk.length
      if (outputBytes > MAX_DOCX_OUTPUT) { entry.terminate(); fail('DOCX 解压后的正文超过 8 MiB。') }
      documentText += decoder.decode(chunk, { stream: !final })
      done = final
    }
    entry.start()
  })
  unzip.register(UnzipInflate)
  // Feed a bounded amount per call, even when the archive lies about expanded size.
  try {
    for (let i = 0; i < bytes.length && !done; i += 1024) {
      unzip.push(bytes.subarray(i, i + 1024), i + 1024 >= bytes.length)
    }
  } catch (e) {
    if (e instanceof Error && e.message.startsWith('DOCX')) throw e
    fail('DOCX 文件结构无效或压缩异常。')
  }
  if (!found || !done) fail('DOCX 中没有完整的 Word 正文。')
  let plain = '', inText = false, depth = 0
  const parser = new Parser({
    onopentag(tag) {
      if (++depth > 512) fail('DOCX 正文嵌套过深。')
      if (tag === 'w:t') inText = true
      if (tag === 'w:tab') plain += '\t'
      if (tag === 'w:br' || tag === 'w:cr') plain += '\n'
    },
    ontext(value) {
      if (inText) plain += value
      if (plain.length > MAX_TEXT_CHARS) fail('DOCX 正文超过 100 万字符。')
    },
    onclosetag(tag) {
      depth--
      if (tag === 'w:t') inText = false
      if (tag === 'w:p') plain += '\n'
    },
  }, {xmlMode: true, decodeEntities: true})
  parser.end(documentText)
  return textAttachment(basename(file.name), plain)
}

async function parsePdf(file: File): Promise<Attachment> {
  const [pdfjs, {default: workerUrl}] = await Promise.all([
    import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ])
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl
  const bytes = new Uint8Array(await file.arrayBuffer())
  const task = pdfjs.getDocument({ data: bytes, useSystemFonts: false, maxImageSize: 0, disableFontFace: true })
  try {
    const document = await task.promise
    if (document.numPages > 300) fail('PDF 超过 300 页，请拆分后再添加。')
    const pages: string[] = []
    let chars = 0
    for (let i = 1; i <= document.numPages; i++) {
      const page = await document.getPage(i)
      const content = await page.getTextContent()
      let line = ''
      for (const item of content.items) {
        if (!item || typeof item !== 'object' || !('str' in item) || typeof item.str !== 'string') continue
        line += item.str + (item.hasEOL ? '\n' : ' ')
        if (chars + line.length > MAX_TEXT_CHARS) fail('PDF 提取文本超过 100 万字符，请缩小文档。')
      }
      page.cleanup()
      chars += line.length
      if (chars > MAX_TEXT_CHARS) fail('PDF 提取文本超过 100 万字符，请缩小文档。')
      if (line.trim()) pages.push('第 ' + i + ' 页\n' + line.trim())
    }
    return textAttachment(basename(file.name), pages.join('\n\n'))
  } catch (error) {
    if (error instanceof Error && /超过|没有可读取/.test(error.message)) throw error
    throw new Error('PDF 无法读取，请检查文件是否损坏或受密码保护。')
  } finally {
    await task.destroy().catch(() => {})
  }
}

export async function parseAttachment(file: File): Promise<Attachment> {
  if (!(file instanceof File)) fail('附件格式无效。')
  checkSize(file.size)
  const name = basename(file.name), extension = name.split('.').pop()?.toLowerCase() ?? ''
  if (file.type === 'image/svg+xml' || extension === 'svg') fail('请将 SVG 转为 PNG 后再添加。')
  if (file.type.startsWith('image/') || ['png','jpg','jpeg','webp','gif','bmp','avif'].includes(extension)) return imageAttachment(name, file)
  if (extension === 'doc') fail('暂不支持旧版 DOC，请在 Word 中另存为 DOCX 后添加。')
  if (extension === 'docx') return parseDocx(file)
  if (extension === 'pdf') return parsePdf(file)
  if (['html','htm'].includes(extension)) return parseHtml(await file.text()).then(result => ({ ...result, name }))
  if (['txt','md','markdown','mmd','mermaid','csv','json','yaml','yml','xml','log','js','ts','py','rs','java','go','c','cpp','h','css','sql','sh'].includes(extension) || file.type.startsWith('text/')) {
    if (file.type.includes('rtf')) fail('暂不支持 RTF，请另存为纯文本或 Markdown。')
    const text = await file.text()
    if (text.includes('\u0000')) fail('文件不是受支持的文本格式。')
    return textAttachment(name, text)
  }
  fail('不支持此附件格式。请使用图片、PDF、DOCX、HTML、TXT 或 Markdown。')
}