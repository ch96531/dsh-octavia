// SPDX-License-Identifier: LicenseRef-MITNC-1.0
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  FACT_LEDGER_TOOL,
  MAX_FACT_CHARS,
  MAX_FACTS,
  applyFactLedgerEvent,
  foldFactLedger,
  renderLedgerField,
} from '../presets/octavia/fact-ledger.mjs'

/** Build a fact_register call record in either wire shape. */
function call(args, type = 'tool/call', extra = {}) {
  return { type, data: { name: FACT_LEDGER_TOOL, arguments: args, ...extra } }
}

test('tool/call registers a trimmed fact with an optional tag', () => {
  assert.deepEqual(applyFactLedgerEvent([], call({ fact: '  hello world  ', tag: ' t1 ' })), [{ text: 'hello world', tag: 't1' }])
  assert.deepEqual(applyFactLedgerEvent([], call({ fact: 'plain' })), [{ text: 'plain', tag: undefined }])
})

test('tool/ptc-dispatch settled records register while error dispatches do not', () => {
  const settled = call({ fact: 'from ptc' }, 'tool/ptc-dispatch')
  assert.deepEqual(applyFactLedgerEvent([], settled), [{ text: 'from ptc', tag: undefined }])
  const failed = call({ fact: 'ignored' }, 'tool/ptc-dispatch', { isError: true })
  assert.deepEqual(applyFactLedgerEvent([], failed), [])
})

test('string JSON arguments parse and invalid JSON is ignored', () => {
  assert.deepEqual(applyFactLedgerEvent([], call('{"fact":"json fact"}')), [{ text: 'json fact', tag: undefined }])
  assert.deepEqual(applyFactLedgerEvent([], call('{broken')), [])
})

test('a repeated fact text is de-duplicated', () => {
  let facts = applyFactLedgerEvent([], call({ fact: 'same', tag: 'alpha' }))
  facts = applyFactLedgerEvent(facts, call({ fact: 'same' }))
  assert.deepEqual(facts, [{ text: 'same', tag: 'alpha' }])
})

test('a fact longer than MAX_FACT_CHARS is truncated', () => {
  const long = 'x'.repeat(MAX_FACT_CHARS + 40)
  const facts = applyFactLedgerEvent([], call({ fact: long }))
  assert.equal(facts.length, 1)
  assert.equal(facts[0].text.length, MAX_FACT_CHARS)
})

test('revoke removes every fact matching the tag or the exact text', () => {
  let facts = foldFactLedger([
    call({ fact: 'first', tag: 't1' }),
    call({ fact: 'second', tag: 't1' }),
    call({ fact: 'third', tag: 't2' }),
  ])
  facts = applyFactLedgerEvent(facts, call({ revoke: 't1' }))
  assert.deepEqual(facts, [{ text: 'third', tag: 't2' }])
  facts = applyFactLedgerEvent(facts, call({ revoke: 'third' }))
  assert.deepEqual(facts, [])
})

test('more than MAX_FACTS evicts the oldest entries', () => {
  let facts = []
  for (let index = 0; index < MAX_FACTS + 3; index += 1) {
    facts = applyFactLedgerEvent(facts, call({ fact: 'fact-' + index }))
  }
  assert.equal(facts.length, MAX_FACTS)
  assert.equal(facts[0].text, 'fact-3')
  assert.equal(facts[MAX_FACTS - 1].text, 'fact-' + (MAX_FACTS + 2))
})

test('empty facts, other tools and unknown events leave the ledger unchanged', () => {
  const initial = [{ text: 'kept' }]
  assert.deepEqual(applyFactLedgerEvent(initial, call({ fact: '   ' })), initial)
  assert.deepEqual(applyFactLedgerEvent(initial, call({})), initial)
  assert.deepEqual(applyFactLedgerEvent(initial, { type: 'tool/other', data: { name: FACT_LEDGER_TOOL, arguments: { fact: 'no' } } }), initial)
  assert.deepEqual(applyFactLedgerEvent(initial, { type: 'tool/call', data: { name: 'other_tool', arguments: { fact: 'no' } } }), initial)
})

test('foldFactLedger replays events in order and renderLedgerField formats the entries', () => {
  const facts = foldFactLedger([
    call({ fact: 'a' }),
    { type: 'tool/call', data: { name: 'other_tool', arguments: { fact: 'b' } } },
    call({ fact: 'c', tag: 'tc' }),
  ])
  assert.deepEqual(facts, [{ text: 'a', tag: undefined }, { text: 'c', tag: 'tc' }])
  assert.equal(renderLedgerField(facts), 'key facts: a ; c [tc]')
  assert.equal(renderLedgerField([]), undefined)
  assert.equal(renderLedgerField(undefined), undefined)
})
