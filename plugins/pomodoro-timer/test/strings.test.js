// The generated string table and the lookup that falls back to zh.

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { LANG_LABELS, resolveLang, translate } from '../ui/lib/i18n.js'
import { FALLBACK_LANG, STRINGS } from '../ui/lib/strings.js'

test('every language carries the keys the panel uses', () => {
  const keys = Object.keys(STRINGS[FALLBACK_LANG])
  assert.ok(keys.length > 0)
  assert.deepEqual(Object.keys(LANG_LABELS), Object.keys(STRINGS))
  for (const [lang, table] of Object.entries(STRINGS)) {
    assert.deepEqual(Object.keys(table), keys, `${lang} has the same keys as ${FALLBACK_LANG}`)
  }
})

test('an unknown language falls back to zh, and an unknown key returns itself', () => {
  assert.equal(FALLBACK_LANG, 'zh')
  assert.equal(resolveLang('xx'), 'zh')
  assert.equal(resolveLang(null), 'zh')
  assert.equal(resolveLang('constructor'), 'zh', 'a stored value cannot select a prototype property')

  assert.equal(translate('xx', 'state.idle.btn'), STRINGS.zh['state.idle.btn'])
  assert.equal(translate('en', 'state.idle.btn'), 'Start')
  assert.equal(translate('ja', 'state.idle.btn'), '作業開始')
  assert.equal(translate('ko', 'state.idle.btn'), '작업 시작')
  assert.equal(translate('zh', 'no.such.key'), 'no.such.key')
})

test('placeholders are substituted and an unknown one is left alone', () => {
  assert.equal(translate('zh', 'state.idle.sub', { m: '25 分钟' }), '准备开始 · 一个工作段 25 分钟')
  assert.equal(translate('en', 'state.paused.sub', { c: '12:30' }), 'Paused · 12:30 left')
  assert.equal(translate('zh', 'unit.minutes', { n: 5 }), '5 分钟')
  assert.equal(translate('zh', 'state.idle.sub'), '准备开始 · 一个工作段 {m}')
  assert.equal(translate('zh', 'state.idle.sub', {}), '准备开始 · 一个工作段 {m}')
})
