import {test,expect} from '@playwright/test'
test('标签切换、撤销、关闭和右键副本',async({page})=>{
 await page.goto('/'); const tabs=page.locator('.file-tabs .name')
 await page.locator('.view-lines').first().click();await page.keyboard.press('Control+End');await page.keyboard.type('Alpha')
 await page.getByLabel('新建图表').click();await expect(tabs).toHaveCount(2);await tabs.first().click();await expect(page.locator('.scope pre')).toContainText('Alpha')
 await page.locator('.view-lines').first().click();await page.keyboard.press('Control+z');await expect(page.locator('.scope pre')).not.toContainText('Alpha')
 await tabs.last().click({button:'right'});await page.getByText('创建副本',{exact:true}).click();await expect(tabs).toHaveCount(3)
 await page.locator('.file-tabs .close').last().click();await expect(tabs).toHaveCount(2);await expect(page.locator('.project nav')).toContainText('副本')
})
test('分栏拖动、键盘调整与刷新恢复',async({page})=>{
 await page.goto('/');await page.getByLabel('AI 助手',{exact:true}).click();const bar=page.locator('.splitter').last();const width=()=>page.locator('.assistant-host').evaluate(el=>el.clientWidth);const before=await width();const b=(await bar.boundingBox())!
 await page.mouse.move(b.x+3,b.y+70);await page.mouse.down();await page.mouse.move(b.x-37,b.y+70,{steps:4});await page.mouse.up();await expect.poll(width).toBe(before+40)
 await page.reload();await page.getByLabel('AI 助手',{exact:true}).click();await expect.poll(width).toBe(before+40);await page.locator('.splitter').last().press('Home');await expect.poll(width).toBe(before)
})
test('大纲定位、引用重命名与缩略图',async({page})=>{
 await page.goto('/');const svg=page.locator('.drawing svg');await expect(svg).toContainText('提交订单')
 await page.getByRole('button',{name:'大纲',exact:true}).click();await page.getByLabel('查找引用 B',{exact:true}).click();await expect(page.locator('.reference')).toHaveCount(3)
 await page.locator('.reference').last().click();await expect(svg.locator('[data-focus=near]')).toHaveCount(4)
 await page.getByText('显示全部',{exact:true}).click();await page.getByText('缩略图',{exact:true}).click();const map=page.locator('canvas.minimap');await expect(map).toBeVisible();const prev=await svg.boundingBox();await map.click({position:{x:16,y:22}});await expect.poll(async()=>(await svg.boundingBox())?.x).not.toBe(prev?.x)
 await page.getByLabel('重命名 B',{exact:true}).click();await page.getByLabel('将 B 重命名为').fill('Stock');await page.locator('.outline form').getByText('确定').click();await expect(svg.locator('[data-ast="n:Stock"]')).toHaveCount(1)
})
