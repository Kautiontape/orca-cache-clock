import { assert, test } from 'orca/testing'
import { describe, parseTail, rowOf, HOUR, FIVE_MIN, type Chat } from './cache'

const row = (timestamp: string, usage: object, extra: object = {}) =>
  JSON.stringify({ type: 'assistant', timestamp, message: { model: 'claude-opus-5-5', usage }, ...extra })

test('reads the newest main-loop request, its size and a 1h cache from a transcript tail', () => {
  const tail = [
    'ut off line"}',
    row('2026-12-01T10:00:00.000Z', { input_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 900, cache_creation: { ephemeral_1h_input_tokens: 900, ephemeral_5m_input_tokens: 0 } }),
    JSON.stringify({ type: 'user', timestamp: '2026-12-01T10:01:00.000Z' }),
    row('2026-12-01T10:02:00.000Z', { input_tokens: 10, cache_read_input_tokens: 150000, cache_creation_input_tokens: 0, cache_creation: { ephemeral_1h_input_tokens: 0, ephemeral_5m_input_tokens: 0 } }),
    row('2026-12-01T10:03:00.000Z', { input_tokens: 1, cache_read_input_tokens: 9 }, { isSidechain: true }),
    ''
  ].join('\n')
  assert.deepEqual(parseTail(tail), { at: Date.parse('2026-12-01T10:02:00.000Z'), tokens: 150010, ttl: HOUR, model: 'claude-opus-5-5' })
})

test('a 5 minute cache write gives a 5 minute lifetime, and no request gives null', () => {
  const tail = row('2026-12-01T10:00:00.000Z', { input_tokens: 1, cache_creation_input_tokens: 4, cache_creation: { ephemeral_5m_input_tokens: 4 } })
  assert.equal(parseTail(tail)?.ttl, FIVE_MIN)
  assert.equal(parseTail('{"type":"user"}\n'), null)
})

const chat = (title: string, idleMs: number, now: number, isWorking = false): Chat => ({
  title,
  isWorking,
  last: { at: now - idleMs, tokens: 180_000, ttl: HOUR, model: 'm' }
})

test('one chat: time left, a warning near the end, and cold with its idle time', () => {
  const now = Date.parse('2026-12-01T12:00:00.000Z')
  assert.equal(describe([chat('a', 18 * 60000, now)], now).text, 'Cache 42m left')
  assert.equal(describe([chat('a', 18 * 60000, now)], now).tone, 'success')
  assert.equal(describe([chat('a', 55 * 60000, now)], now).tone, 'warning')
  const cold = describe([chat('a', 200 * 60000, now)], now)
  assert.equal(cold.text, 'Cache cold 3h 20m')
  assert.equal(cold.tone, 'danger')
  assert.equal(describe([chat('a', 200 * 60000, now, true)], now).text, 'Cache warm')
})

test('several chats: counts in the item, one line each in the tooltip', () => {
  const now = Date.parse('2026-12-01T12:00:00.000Z')
  const status = describe([chat('first', 60000, now), chat('second', 56 * 60000, now), chat('third', 5 * HOUR, now)], now)
  assert.equal(status.text, 'Cache 1 warm · 1 ending · 1 cold')
  assert.equal(status.tone, 'warning')
  assert.equal(status.lines.length, 3)
  assert.ok(status.lines[2]?.startsWith('third: cold, idle 5h 0m · 180k'))
  assert.equal(describe([], now).text, 'Cache –')
})

test('a row for the panel: a badge label, and where the chat is with its size and expiry', () => {
  const now = Date.parse('2026-12-01T12:00:00.000Z')
  const warm = rowOf('s1', 'w1', chat('a', 18 * 60000, now), 'open', now)
  assert.equal(warm.phase, 'warm')
  assert.equal(warm.label, '42m left')
  assert.ok(warm.detail.startsWith('Open · 180k · warm until '))
  const cold = rowOf('s2', 'w1', chat('b', 200 * 60000, now), 'closed', now)
  assert.equal(cold.label, 'cold 3h 20m')
  assert.ok(cold.detail.startsWith('Not running · 180k · expired '))
  const live = rowOf('s3', null, chat('c', 0, now, true), 'working', now)
  assert.equal(live.label, 'working')
  assert.equal(live.detail, 'Working · 180k')
})
