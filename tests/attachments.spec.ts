import {test, expect} from '@playwright/test'
import {strToU8, zipSync} from 'fflate'

test('离线提取 HTML、DOCX、纯文本，支持移除', async ({page}) => {
  let network = false
  await page.route('https://attachment.invalid/**', route=>{ network = true; return route.abort() })
  await page.goto('/');await page.getByLabel('AI 助手',{exact:true}).click()
  const input = page.getByTestId('attachment-input')
  const doc = zipSync({'word/document.xml':strToU8('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>订单审核</w:t></w:r></w:p></w:body></w:document>')})
  const sample = [
    {name:'示例.html',mimeType:'text/html',buffer:Buffer.from('<img src="https://attachment.invalid/img"><script>fetch("https://attachment.invalid/script")</script><p>订单审核</p>')},
    {name:'审核.docx',mimeType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',buffer:Buffer.from(doc)},
    {name:'补充.md',mimeType:'text/markdown',buffer:Buffer.from('审核流程')},
  ]
  for (const file of sample) {
    await input.setInputFiles(file)
    await expect(page.locator('.attachment')).toContainText(file.name)
    await page.locator('.attachment button').click()
    await expect(page.locator('.attachment')).toHaveCount(0)
  }
  expect(network).toBe(false)
})

test('拒绝解包后超限的 DOCX 和旧版 DOC', async ({page})=>{
  await page.goto('/');await page.getByLabel('AI 助手',{exact:true}).click()
  const input = page.getByTestId('attachment-input')
  await input.setInputFiles({ name:'旧文件.doc', mimeType:'application/msword', buffer:Buffer.from('doc') })
  await expect(page.getByText(/旧版 DOC/)).toBeVisible()
  const compressed = zipSync({'word/document.xml':new Uint8Array(8*1024*1024+1)})
  await input.setInputFiles({name:'过大.docx',mimeType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',buffer:Buffer.from(compressed)})
  await expect(page.getByText(/DOCX 解压后的正文超过/)).toBeVisible()
  await expect(page.locator('.attachment')).toHaveCount(0)
})
