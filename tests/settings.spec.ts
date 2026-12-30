import {test,expect,type Page} from '@playwright/test'
async function setup(page:Page){await page.goto('/');await page.locator('header button[title="设置"]').click();return page.locator('dialog.settings')}
test('供应商折叠及多模型卡片不互相隐藏，取消保留原配置',async({page})=>{
 const dlg=await setup(page);await dlg.getByRole('button',{name:'新增服务商',exact:true}).click();const p=dlg.getByTestId('provider-item').first()
 await expect(p).toHaveAttribute('open','');await p.getByLabel('服务商名称',{exact:true}).fill('本地');await p.getByLabel('接口地址',{exact:true}).fill('https://example.test/v1')
 await p.getByLabel('调用名称',{exact:true}).fill('first');await p.getByRole('button',{name:'新增模型',exact:true}).click();const cards=p.getByTestId('model-entry');await expect(cards).toHaveCount(2);await expect(cards.first()).toBeVisible();await cards.last().getByLabel('调用名称',{exact:true}).fill('second')
 await dlg.getByRole('button',{name:'保存',exact:true}).click();await page.locator('header button[title="设置"]').click();await expect(p).not.toHaveAttribute('open','');await p.locator('summary').click();await expect(cards).toHaveCount(2)
 await cards.first().getByLabel('调用名称',{exact:true}).fill('discarded');await dlg.getByRole('button',{name:'取消',exact:true}).click();await page.locator('header button[title="设置"]').click();await p.locator('summary').click();await expect(cards.first().getByLabel('调用名称',{exact:true})).toHaveValue('first')
})
test('获取模型支持筛选多选和ID去重，已有参数不被覆盖',async({page})=>{
 await page.route('https://example.test/v1/models',r=>r.fulfill({json:{data:[{id:'existing'},{id:'new-a'},{id:'new-a'},{id:'new-b'}]}}))
 const dlg=await setup(page);await dlg.getByRole('button',{name:'新增服务商',exact:true}).click();const p=dlg.getByTestId('provider-item').last();await p.getByLabel('服务商名称',{exact:true}).fill('测试');await p.getByLabel('接口地址',{exact:true}).fill('https://example.test/v1');await p.getByLabel('调用名称',{exact:true}).fill('existing');await p.getByLabel('最大输出 Token',{exact:true}).fill('32K')
 await p.getByRole('button',{name:'获取可用模型',exact:true}).click();await expect(p.getByLabel('选择模型 existing',{exact:true})).toBeDisabled();await p.getByLabel('搜索可用模型',{exact:true}).fill('new-');await p.getByRole('button',{name:'全选当前结果',exact:true}).click();await p.getByRole('button',{name:'添加选中模型',exact:true}).click()
 const cards=p.getByTestId('model-entry');await expect(cards).toHaveCount(3);await expect(cards.first().getByLabel('最大输出 Token',{exact:true})).toHaveValue('32K');await expect(cards.nth(1).getByLabel('图片识别',{exact:true})).not.toBeChecked();await expect(cards.nth(1).getByLabel('支持思考',{exact:true})).not.toBeChecked()
})
test('关闭或改接口地址时丢弃迟到模型列表',async({page})=>{
 let unblock:()=>void=()=>{};const wait=new Promise<void>(ok=>unblock=ok);await page.route('https://example.test/v1/models',async route=>{await wait;await route.fulfill({json:{data:[{id:'late-model'}]}}).catch(()=>{})})
 const dlg=await setup(page);await dlg.getByRole('button',{name:'新增服务商',exact:true}).click();const p=dlg.getByTestId('provider-item').first();await p.getByLabel('接口地址',{exact:true}).fill('https://example.test/v1');await p.getByRole('button',{name:'获取可用模型',exact:true}).click();await expect(p.getByText('正在获取模型列表…')).toBeVisible();await p.getByLabel('接口地址',{exact:true}).fill('https://other.test/v1');unblock();await expect(p.getByRole('region',{name:'可用模型选择'})).toHaveCount(0);await expect(p.getByLabel('选择模型 late-model',{exact:true})).toHaveCount(0)
})