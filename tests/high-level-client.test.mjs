import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const source = readFileSync(new URL('../dsh-high-level/client.js', import.meta.url), 'utf8')

function setup(respond = () => ({ ok: false })) {
  const slots = new Map()
  const calls = []
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    useState: (initial) => [initial, () => {}],
    useEffect: () => {},
    useRef: (initial) => ({ current: initial }),
    Fragment: 'fragment',
  }
  const ctx = {
    get: () => ({ subagentAddress: (sessionId) => sessionId === 'child' ? ['child'] : undefined }),
    remote: { commands: { execute: (...args) => { calls.push(args); return respond(...args) } } },
    effect: (fn) => fn(),
    locale: { register: () => () => {} },
    slots: {
      inject: (_slot, fn) => fn(),
      register: (options, component) => {
        slots.set(options.key ?? options.name, { options, component })
        return () => slots.delete(options.key ?? options.name)
      },
    },
  }
  const window = { __ModuleLoader__: { load: ({ factory }) => {
    const plugin = factory((id) => { assert.equal(id, 'react'); return react })
    plugin.apply(ctx)
    window.testing = plugin.testing
  } } }
  new Function('window', 'globalThis', source)(window, { __DSH_HIGH_LEVEL_TEST__: true })
  return { slots, calls, ...window.testing }
}

const legacy = 'High-level summary · 1 lines · 644 chars · vendor/flash · 1.5s\n- Earlier result'
const modern = '1 lines · 644 chars · vendor/flash · source #id%3Awith%2520 · seq 42 · trigger marked · 1.5s\n- New result'
const command = (args, outcome, name = 'hl', commandId = `${name}:${args}`) => ({
  kind: 'command', name, args, outcome, commandId,
})
const card = (text) => ({ kind: 'success', text })

function textOf(element) {
  if (typeof element === 'string') return element
  if (Array.isArray(element)) return element.map(textOf).join(' ')
  if (element?.type === 'style') return ''
  return element?.children ? textOf(element.children) : ''
}

function renderRow(slots, node) {
  const slot = slots.get(node.name)
  return textOf(slot.component({ node, ...slot.options.inject('session') }))
}

test('keeps legacy summary rows readable and decodes only the new metadata token', () => {
  const { summaryDetails } = setup()
  assert.equal(summaryDetails(legacy).source, null)
  assert.equal(summaryDetails(legacy, '#old-id').source, 'old-id')
  assert.deepEqual(summaryDetails(modern), {
    meta: '1 lines · 644 chars · vendor/flash · 1.5s', body: ['- New result'], source: 'id:with%20', trigger: 'marked',
  })
  assert.equal(summaryDetails(modern.replace('id%3Awith%2520', '%xx'), '#old-id').source, 'old-id')
  assert.equal(summaryDetails('A high-level summary already exists for #id.'), null)
})

test('classifies manual, marked, automatic and regenerate rows as generation only', () => {
  const { isGeneration, runningCount, slots } = setup()
  const pending = ['', '2', '#id', 'regenerate', 'regenerate #id', ' @marked #id', ' @auto #id'].map((line) => command(line, null))
  assert.ok(pending.every(isGeneration))
  const info = command('status json', null)
  assert.equal(isGeneration(info), false)
  assert.equal(runningCount({ legacy: { nodes: [...pending, info, command('', card(modern))] } }), pending.length)
  assert.match(renderRow(slots, pending.at(-1)), /Summarizing/)
  assert.doesNotMatch(renderRow(slots, info), /Summarizing/)
  assert.match(renderRow(slots, command('@marked #id', { kind: 'error', text: 'provider error' })), /Summary failed.*provider error/)
})

test('machine commands do not echo settings prompts or complete history in Chat', () => {
  const { slots } = setup()
  for (const [name, args, label] of [
    ['hl', 'status json', 'status'], ['hl-status', 'json', 'status'], ['hl', 'history json', 'history'], ['hl-history', 'json', 'history'],
  ]) {
    const row = renderRow(slots, command(args, card('{"prompt":"SHOULD_NOT_RENDER"}'), name))
    assert.match(row, new RegExp(`Summary ${label} read`))
    assert.doesNotMatch(row, /SHOULD_NOT_RENDER/)
  }
  assert.match(renderRow(slots, command('status', card('human status'))), /human status/)
  assert.match(renderRow(slots, command('', card(legacy))), /Earlier result/)
  assert.match(renderRow(slots, command('', card(modern))), /New result/)
})

test('loaded history excludes controls, failures and pending work, and is newest first', () => {
  const { loadedHistory } = setup()
  const rows = loadedHistory([command('#old', card(legacy)), command('status json', card('{}')), command('2', null),
    command('@auto #new', card(modern)), command('#x', { kind: 'error', text: legacy })])
  assert.deepEqual(rows.map(({ sourceMessageId }) => sourceMessageId), ['id:with%20', 'old'])
})

test('settings sends only changed fields with numeric types; source selectors keep exact opaque IDs', () => {
  const { settingsDraft, settingsPatch, sourceCommand } = setup()
  const initial = settingsDraft({ model: 'auto', prompt: 'Custom\n{{answer}}', autoMinLines: 28 })
  assert.deepEqual(settingsPatch(initial, { ...initial, autoMinLines: '32', prompt: '' }), { autoMinLines: 32, prompt: '' })
  assert.equal(sourceCommand('/hl regenerate', 'id:with%20'), '/hl regenerate #id:with%20')
  assert.equal(sourceCommand('/hl regenerate', 'invalid selector'), null)
})

test('source scroll is limited to visible mounted anchors in the addressed session', () => {
  const { makeAnchors } = setup()
  const anchors = makeAnchors()
  const actions = []
  const element = {
    isConnected: true, getClientRects: () => [1],
    scrollIntoView: (options) => actions.push(['scroll', options.block]),
    focus: (options) => actions.push(['focus', options.preventScroll]),
  }
  const dispose = anchors.track('session-a', 'id', element)
  assert.equal(anchors.jump('session-b', 'id'), false)
  assert.equal(anchors.jump('session-a', 'id', () => actions.push('close')), true)
  assert.deepEqual(actions, ['close', ['scroll', 'center'], ['focus', true]])
  dispose()
  assert.equal(anchors.jump('session-a', 'id'), false)
})

test('uses session-scoped native slots and handles command and transport failures', async () => {
  const { slots, calls } = setup((_sessionId, line) => {
    if (line === '/hl history json') return { ok: true, value: { result: card('[]') } }
    if (line === '/hl') return { ok: true, value: { result: { kind: 'error', text: 'brief' } } }
    if (line === '/hl #bad') return { ok: false, error: { message: 'denied' } }
    throw new Error('offline')
  })
  const utility = slots.get('conversation.session.header.utilities').options
  assert.equal(utility.inject('child').available, false)
  assert.equal(slots.get('conversation.chat.assistant-actions').options.inject('child').available, false)
  const { run } = utility.inject('session-a')
  assert.deepEqual(await run('/hl history json'), { text: '[]' })
  assert.deepEqual(calls[0], ['session-a', '/hl history json', []])
  assert.deepEqual(await run('/hl'), { error: 'brief' })
  assert.deepEqual(await run('/hl #bad'), { error: 'denied' })
  assert.deepEqual(await run('/hl #other'), { error: 'offline' })
})
