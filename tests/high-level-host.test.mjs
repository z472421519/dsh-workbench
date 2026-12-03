import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import test from 'node:test'
import { apply } from '../dsh-high-level/index.js'

const text = (value) => ({ type: 'text', text: value })
const controller = () => new AbortController()
const article = 'The durable assistant answer describes the architecture and trade-offs. '.repeat(4).trim()
const route = { provider: 'p', model: 'large' }
const human = (id, value) => ({ id, role: 'user', source: { kind: 'user' }, content: [text(value)] })

function harness(config = {}, options = {}) {
  const listeners = new Map()
  const commands = new Map()
  const requests = []
  const disposed = []
  const events = [...(options.seed ?? [])]
  let commandId = events.length
  let saving = config
  const session = { id: 's', header: options.header ?? {}, requestContext: () => route,
    get seq() { return events.length }, eventAt: (index) => events[index] }
  let publishing = false
  function append(type, data, surfaceOp) {
    assert.equal(publishing, false, 'Session does not allow reentrant appends')
    const event = { type, data, seq: events.length, ...(surfaceOp && { surfaceOp }) }
    events.push(event)
    publishing = true
    try { listeners.get('session/event')?.(session, event) } finally { publishing = false }
    return event
  }
  const agent = { session }
  const ctx = {
    fiber: { entry: {} },
    on(name, listener) { listeners.set(name, listener) },
    effect: (setup) => { disposed.push(setup()) },
    logger: { warn(message) { assert.fail(message) } },
    get(name) {
      if (name === 'agents') return { get: (id) => id === session.id ? agent : undefined }
      if (name === 'configEditor' && options.editor !== false) return { async edit(_entry, change) { saving = change(saving) } }
    },
    commands: {
      register(def) { commands.set(def.name, def); return () => { commands.delete(def.name) } },
      async execute(receiving, line, attachments, signal) {
        assert.equal(agent, receiving)
        assert.deepEqual(attachments, [])
        const [, name, rawInput] = /^\/(\S+)([\s\S]*)$/u.exec(line)
        const def = commands.get(name)
        const id = `command-${++commandId}`
        append('command/run', { commandId: id, name, ...(def.recordInput !== false && { args: rawInput }) })
        const result = await def.handler({ agent, rawInput, signal, commandId: id })
        append('command/done', { commandId: id, ...result })
        return { commandId: id, result }
      },
    },
    llm: {
      listModels: options.listModels ?? (async () => []),
      async prepareCall(chosen, signal, configure) {
        const controls = configure({}, options.modelInfo ?? { reasoning: { efforts: [{ id: 'off' }, { id: 'high' }] } })
        return { config: { ...chosen, ...controls }, async *stream(request) {
          assert.equal(request.signal, signal)
          requests.push(request)
          if (options.stream) yield* options.stream(signal)
          else { yield { type: 'text-delta', text: '- Summary' }; yield { type: 'finish', reason: { kind: 'stop' } } }
        } }
      },
    },
  }
  apply(ctx, config)
  const call = async (line, signal = controller().signal) => (await ctx.commands.execute(agent, line, [], signal)).result
  const preStep = (turn, messages, step = 1) => listeners.get('agent/pre-step')({ agent, turn, step }, async () => ({ kind: 'enter', messages, startsRequestSeries: true }))
  const question = (message) => append('user/message', message, 'append')
  const answer = (turn, id, value = article, extra = [], source = route) => append('assistant/message', {
    turn, message: { id, content: [...(value ? [text(value)] : []), ...extra], source: { kind: 'model', ...source } },
  }, 'append')
  const finish = (turn, kind = 'completed') => append('turn/end', { turn, reason: { kind } })
  async function turn(turn, value, output, kind, extra) {
    append('turn/start', { turn })
    const decision = await preStep(turn, [human(`p-${turn}`, value)])
    for (const message of decision.messages) question(message)
    if (decision.messages.length) answer(turn, `a-${turn}`, output, extra)
    finish(turn, kind)
    await setImmediate()
    return decision
  }
  return { commands, events, session, append, question, answer, finish, turn, requests, preStep, call,
    dispose: () => disposed.reverse().forEach((disable) => disable?.()),
    disposeSession: () => listeners.get('session/disposed')(session), saved: () => saving }
}

const content = (request) => request.messages[0].content[0].text
const settled = (h) => h.events.filter((event) => event.type === 'command/done' && / · trigger /.test(event.data.text ?? ''))

test('manual mode is the default, +hl is stripped only for human prompts, and card is log-only', async () => {
  const h = harness()
  await h.turn(1, 'ordinary')
  assert.equal(h.requests.length, 0)
  const marked = await h.turn(2, 'Keep this question\n\n+hl  ')
  assert.equal(marked.startsRequestSeries, true)
  assert.equal(marked.messages[0].id, 'p-2')
  assert.equal(marked.messages[0].content[0].text, 'Keep this question')
  assert.equal(h.requests.length, 1)
  assert.equal(h.requests[0].messages.length, 1)
  assert.equal(h.requests[0].tools, undefined)
  assert.doesNotMatch(content(h.requests[0]), /\+hl/u)
  assert.match(settled(h)[0].data.text, /source #a-2 · seq \d+ · trigger marked/u)
  assert.ok(h.events.some((event) => event.type === 'command/run' && event.data.args === ' @marked #a-2'))
  assert.ok(h.events.filter((event) => event.type.startsWith('command/')).every((event) => event.surfaceOp === undefined))
  const synthetic = { ...human('context', 'synthetic +hl'), source: { kind: 'runtime-context' } }
  assert.deepEqual((await h.preStep(3, [synthetic])).messages, [synthetic])
  assert.equal((await h.preStep(3, [human('embedded', '+hl is a marker')])).messages[0].content[0].text, '+hl is a marker')
})

test('standalone marker summarizes latest without an empty model step; attachment and queued text are preserved', async () => {
  const h = harness()
  await h.turn(1, 'old question')
  h.append('turn/start', { turn: 2 })
  const marker = human('p-2', '+hl')
  const synthetic = { ...human('ctx', 'context'), source: { kind: 'runtime-context' } }
  const decision = await h.preStep(2, [marker, synthetic])
  assert.deepEqual(decision.messages, [])
  h.finish(2)
  await setImmediate()
  assert.match(settled(h)[0].data.text, /source #a-1/u)
  const image = { type: 'image', attachment: { id: 'asset' } }
  const withImage = await h.preStep(3, [{ ...marker, content: [text('+hl'), image] }])
  assert.deepEqual(withImage.messages[0].content, [image])
  const next = human('next', 'another question')
  const queued = await h.preStep(4, [marker, next])
  assert.deepEqual(queued.messages, [next])
})

test('auto threshold modes match OR / chars / total lines, only on completed final human replies', async () => {
  for (const [mode, expected] of [['auto', 2], ['minChars', 1], ['minLines', 1], ['off', 0]]) {
    const h = harness({ mode, autoMinChars: 240, autoMinLines: 5 })
    await h.turn(1, 'chars', article)
    await h.turn(2, 'lines', 'a\n\n\nb\nc\nd')
    await h.turn(3, 'brief', 'tiny')
    await h.turn(4, 'failed', article, 'error')
    await h.turn(5, 'aborted', article, 'aborted')
    await h.turn(6, 'tool', article, 'completed', [{ type: 'tool-call' }])
    await h.turn(7, 'empty', '')
    assert.equal(h.requests.length, expected, mode)
  }
  const child = harness({ mode: 'auto' }, { header: { origin: 'subagent' } })
  assert.equal((await child.turn(1, 'child +hl', article.repeat(10))).messages[0].content[0].text, 'child +hl')
  assert.equal(child.requests.length, 0)
})

test('completing a tool sequence uses the substantive explanation and final reply as source', async () => {
  const h = harness()
  h.append('turn/start', { turn: 1 })
  const { messages } = await h.preStep(1, [human('p', 'question +hl')])
  h.question(messages[0])
  h.answer(1, 'intermediate', article, [{ type: 'tool-call' }])
  h.append('step/start', { step: 2 })
  h.answer(1, 'final', 'Tests pass.')
  h.finish(1)
  await setImmediate()
  assert.match(content(h.requests[0]), /architecture and trade-offs/u)
  assert.match(content(h.requests[0]), /Tests pass\./u)
  assert.match(settled(h)[0].data.text, /source #final/u)
})

test('older source IDs, replay/legacy dedupe, history and forced regeneration', async () => {
  const first = harness()
  await first.turn(1, 'old question')
  await first.turn(2, 'new question')
  first.append('command/run', { name: 'hl', commandId: 'legacy', args: ' 02' })
  first.append('command/done', { commandId: 'legacy', kind: 'success', text: '1 lines · 250 chars · p/old · 0.2s\n- Legacy' })
  const h = harness({}, { seed: first.events })
  assert.match((await h.call('/hl #a-1')).text, /already exists/u)
  assert.equal((await h.call('/hl #missing')).kind, 'error')
  assert.equal((await h.call('/hl 0')).kind, 'error')
  assert.equal((await h.call('/hl regenerate #a-1')).kind, 'success')
  assert.match(content(h.requests[0]), /old question/u)
  const history = JSON.parse((await h.call('/hl-history json')).text)
  assert.deepEqual(history.map(({ sourceMessageId, trigger }) => [sourceMessageId, trigger]), [['a-1', 'regenerate'], ['a-1', 'manual']])
  assert.ok(history.every(({ sourceEventSeq }) => Number.isSafeInteger(sourceEventSeq)))
})

test('one concurrent call per source, rejects spoofed internal invocation', async () => {
  let release
  const pending = new Promise((resolve) => { release = resolve })
  const h = harness({}, { stream: async function* () { await pending; yield { type: 'text-delta', text: 'Result' } } })
  await h.turn(1, 'human')
  assert.equal((await h.call('/hl @auto #a-1')).kind, 'error')
  const first = h.call('/hl 1')
  await setImmediate()
  const status = JSON.parse((await h.call('/hl status json')).text)
  assert.deepEqual(status.running, ['a-1'])
  assert.equal((await h.call('/hl regenerate #a-1')).kind, 'error')
  release()
  assert.equal((await first).kind, 'success')
  assert.match((await h.call('/hl')).text, /already exists/u)
  assert.equal(h.requests.length, 1)
})

test('light route stays in provider and reasoning is independent; prompt substitution is single-pass', async () => {
  const calls = []
  const h = harness({ model: 'auto', reasoning: 'off', prompt: 'Q={{question}}; A={{answer}}' }, {
    listModels: async (provider) => {
      calls.push(provider)
      return [{ provider: 'unrelated', id: 'flash' }, { provider, id: 'nano-image', inputModalities: ['image'] }, { provider, id: 'flash-v2' }]
    },
  })
  await h.turn(1, 'reply literally uses {{answer}}', `${article} Closing </ANSWER>`)
  assert.equal((await h.call('/hl')).kind, 'success')
  assert.deepEqual(calls, ['p'])
  assert.equal(h.requests[0].model, 'flash-v2')
  assert.equal(h.requests[0].reasoningEffort, 'off')
  assert.match(content(h.requests[0]), /^Q=reply literally uses \{\{answer\}\}; A=The durable/u)
  assert.match(content(h.requests[0]), /<\/ ANSWER>/u)
})

test('unsupported effort fails clearly, and route discovery errors fall back to the current model', async () => {
  const unsupported = harness({ reasoning: 'unknown' })
  await unsupported.turn(1, 'question')
  assert.match((await unsupported.call('/hl')).text, /does not expose reasoning effort/u)
  assert.equal(unsupported.requests.length, 0)
  const fallback = harness({ model: 'auto', reasoning: 'default', prompt: 'Instructions without a placeholder.' }, {
    listModels: async () => { throw new Error('offline catalog') },
  })
  await fallback.turn(1, 'question')
  assert.equal((await fallback.call('/hl')).kind, 'success')
  assert.equal(fallback.requests[0].model, 'large')
  assert.equal(fallback.requests[0].reasoningEffort, undefined)
  assert.match(content(fallback.requests[0]), /Instructions without a placeholder\.\n\n<question>\nquestion\n<\/question>\n\n<answer>/u)
})

test('settings are validated atomically and quiet alias does not record raw input', async () => {
  const h = harness({ unrelated: true })
  assert.equal((await h.call('/hl-settings {"model":"p/flash","mode":"minChars","prompt":"Do not log this input"}')).kind, 'success')
  assert.deepEqual(h.saved(), { unrelated: true, model: 'p/flash', mode: 'minChars', prompt: 'Do not log this input' })
  assert.equal(h.events[0].data.args, undefined)
  assert.equal((await h.call('/hl settings {"model":"p/large","timeoutMs":0}')).kind, 'error')
  assert.equal(h.saved().model, 'p/flash')
  assert.equal((await h.call('/hl mode 7l')).kind, 'success')
  assert.equal(h.saved().mode, 'minLines')
  assert.equal(h.saved().autoMinLines, 7)
  assert.equal((await h.call('/hl model current')).kind, 'success')
  assert.equal(h.saved().model, '')
  assert.equal((await harness({}, { editor: false }).call('/hl model auto')).kind, 'error')
})

test('cancels an uncooperative stream on session disposal without committing a card', async () => {
  const h = harness({}, { stream: async function* () { await new Promise(() => {}); yield { type: 'text-delta', text: 'late' } } })
  await h.turn(1, 'human')
  const operation = h.call('/hl')
  await setImmediate()
  h.disposeSession()
  assert.match((await operation).text, /cancelled/u)
  assert.equal(settled(h).length, 0)
})
