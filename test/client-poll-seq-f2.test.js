// 审计 U-2 / F2：面板轮询防乱序覆盖——重叠的 /state 回包只能被「最后发出」的那个消费。
// 15s 超时引入后，「上一轮超时挂着的 fetch」与「下一轮新 fetch」会在途重叠：
// 旧回包迟到时 revRef（只防保存）拦不住，必须自增的请求序号把迟到包作废。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const PAGE = readFileSync(new URL('../client/src/shell/page.js', import.meta.url), 'utf8')

test('F2：reload 用 pollSeqRef 序号守卫，迟到回包直接丢弃', () => {
  assert.match(PAGE, /const pollSeqRef = useRef\(0\)/, '需要按请求自增的序号 ref')
  assert.match(PAGE, /const seq = \+\+pollSeqRef\.current/, '每次 /state 领取序号')
  assert.match(PAGE, /seq !== pollSeqRef\.current/, '回包消费点比对最新序号')
  // 守卫必须同时保留原有两道防线
  assert.match(PAGE, /if \(!aliveRef\.current \|\| rev !== revRef\.current \|\| seq !== pollSeqRef\.current\) return/)
})

test('F2：序号守卫只加在 /state 消费路径（save 的 rev 失效逻辑不动）', () => {
  // save() 仍走 revRef.current += 1 让在途轮询作废（既有行为）
  assert.match(PAGE, /revRef\.current \+= 1/)
  const reloadBody = PAGE.slice(PAGE.indexOf('const reload = useCallback'), PAGE.indexOf('useEffect(() => {\n    aliveRef.current = true'))
  assert.match(reloadBody, /get\('\/state'\)/)
  assert.ok((reloadBody.match(/pollSeqRef/g) || []).length >= 2, 'reload 内领取+比对成对出现')
})
