import {test, expect} from '@playwright/test'
import {snapshot, renameSymbol} from '../src/symbols'
test('重命名只更新语义引用，不替换标签和注释',async()=>{
  const src='flowchart TD\n  A[A] --> B[B]\n  B --> A\n  %% A'
  const doc=await snapshot(src)
  const start=src.indexOf('A[')
  expect(doc.references(start,true)).toHaveLength(2)
  expect(doc.definition(src.lastIndexOf('--> A')+4)?.start).toBe(start)
  expect(()=>renameSymbol(doc,start,'B')).toThrow()
  expect(renameSymbol(doc,start,'Foo')).toBe('flowchart TD\n  Foo[A] --> B[B]\n  B --> Foo\n  %% A')
})