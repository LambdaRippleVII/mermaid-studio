import {test,expect} from '@playwright/test'
test('打开单个图表并跨项目查找未载入文件',async({page})=>{
 await page.goto('/')
 const [picker]=await Promise.all([page.waitForEvent('filechooser'),page.getByRole('button',{name:'打开文件',exact:true}).click()])
 await picker.setFiles('tests/project/first.mmd')
 await expect(page.locator('.code h2')).toHaveText('first.mmd')
 await expect(page.locator('.drawing svg')).toContainText('订单')
 await page.locator('input[webkitdirectory]').setInputFiles('tests/project')
 await expect(page.locator('nav')).toContainText('second.mermaid')
 await page.keyboard.press('Control+Shift+f');const search=page.getByLabel('搜索图表内容')
 await search.fill('[补货]');await expect(page.locator('.hit')).toHaveCount(1)
 await page.locator('.hit').click();await expect(page.locator('.code h2')).toHaveText('nested/second.mermaid')
 await expect(page.locator('.drawing svg')).toContainText('补货')
 await page.keyboard.press('Control+f');await expect(page.locator('.find-widget')).toBeVisible()
})
test('导出按钮正常、悬停和展开态均有可读对比度',async({page})=>{
 await page.goto('/');const button=page.locator('.export-toggle')
 for(const state of ['normal','hover','expanded']){
   if(state==='hover')await button.hover();if(state==='expanded')await button.click()
   const ratio=await button.evaluate(el=>{
     function lum(color:string){const rgb=color.match(/\d+/g)!.slice(0,3).map(v=>Number(v)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);return rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722}
     const s=getComputedStyle(el),a=lum(s.color),b=lum(s.backgroundColor);return (Math.max(a,b)+.05)/(Math.min(a,b)+.05)
   });expect(ratio).toBeGreaterThanOrEqual(4.5)
 }
})
test('鼠标双向高亮且不改变选区',async({page})=>{
 await page.goto('/');const node=page.locator('.drawing [data-ast="n:A"]').first();await node.hover()
 await expect(node).toHaveClass(/hovered/);await expect(page.locator('.diagram-hover-range').first()).toBeVisible()
 await page.locator('header.bar > strong').hover();await expect(node).not.toHaveClass(/hovered/)
 await page.locator('.view-line').nth(1).getByText('提交订单',{exact:false}).first().hover();await expect(node).toHaveClass(/hovered/)
 await expect(page.locator('.scope summary')).toHaveText('当前文件全文')
})
test('光标同词与文档补全',async({page})=>{
 await page.goto('/');await page.locator('.monaco-editor .view-lines').click();await page.keyboard.press('Control+a');await page.keyboard.insertText('flowchart TD\nAlpha --> Beta\nBeta --> Gamma');await page.keyboard.press('Home');await page.keyboard.press('ArrowRight')
 await expect(page.locator('.editor-word-match')).toHaveCount(2);await page.keyboard.press('Control+End');await page.keyboard.press('Enter');await page.keyboard.type('Alp');await page.keyboard.press('Control+Space');await expect(page.locator('.suggest-widget.visible')).toContainText('Alpha')
})
test('控制系统架构示例支持模块和节点聚焦',async({page})=>{
 await page.goto('/');await page.getByLabel('示例',{exact:true}).selectOption({label:'控制系统架构'})
 const svg=page.locator('.drawing svg');await expect(svg.locator('.cluster')).toHaveCount(5);const ratio=page.getByLabel('重置缩放')
 await svg.locator('.cluster text').first().click();await expect(svg.locator('[data-focus=far]').first()).toBeVisible();await page.getByText('显示全部',{exact:true}).click()
 await svg.locator('[data-ast="n:Vote"]').click();await expect(svg.locator('.node[data-focus=near]')).toHaveCount(4);const after=await ratio.innerText();await svg.locator('[data-ast="n:Vote"]').click();await expect(ratio).toHaveText(after)
})
