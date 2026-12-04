import test from 'node:test'
import assert from 'node:assert/strict'
import { buildIndex } from '../src/features/memory-core.js'
import { createMemoryRecall } from '../src/features/memory-recall.js'

const scope = 'private:10002'
const scopes = [scope]

function fixture({ vector = false, reranker } = {}) {
  const guesses = Array.from({ length: 12 }, (_, i) => ({ id: `g${i}`, text: '茶园 茶园 茶园 speculative', importance: 1, status: 'guess' }))
  const items = [...guesses, { id: 'fact', text: '茶园', importance: 0.5 }]
    .map((it) => ({ ...it, scope, at: Date.now() }))
  const idx = buildIndex(items)
  return createMemoryRecall({
    session: { recordHits() {} },
    indexCache: { indexFor: () => idx, personaVisible: () => true },
    crud: {}, getConfig: () => ({ memory: { recallCount: 1 } }),
    vec: {
      enabled: () => vector,
      searchScopes: async (_query, _scopes, { topK }) => items.slice(0, topK).map((it) => ({
        id: it.id, scope, cos: it.status === 'guess' ? 0.99 : 0.7,
      })),
    },
    reranker,
  })
}

test('BM25 和纯向量召回均可从高分 guess 之后补入确定事实', async () => {
  assert.deepEqual(fixture().recall('茶园', { scopes, limit: 1 }).map((h) => h.it.id), ['fact'])
  const vector = fixture({ vector: true })
  assert.deepEqual((await vector.recallFused('unrelated', { scopes, limit: 1 })).map((h) => h.it.id), ['fact'])
})

test('双通道 guess 不能靠 RRF 挤掉单通道事实，精排过滤和层内次序仍生效', async () => {
  let filterFact = false
  const reranker = {
    enabled: () => true,
    status: () => ({ topN: 3 }),
    rerank: async (_q, hits) => {
      assert.equal(hits.length, 3)
      assert.equal(hits[0].it.id, 'fact')
      return hits.filter((h) => !filterFact || h.it.status === 'guess').reverse()
    },
  }
  const recall = fixture({ vector: true, reranker })
  const options = { scopes, limit: 2 }
  const ranked = await recall.recallFused('speculative', options)
  assert.equal(ranked[0].it.id, 'fact')
  assert.equal(ranked[1].it.status, 'guess')
  filterFact = true
  const onlyGuesses = await recall.recallFused('speculative', options)
  assert.equal(onlyGuesses.length, 2)
  assert.equal(onlyGuesses[0].it.id, ranked[1].it.id)
})
