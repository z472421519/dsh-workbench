/** Host-side, log-only high-level summaries using DSH's command lifecycle. */
export const name = 'high-level'
export const inject = ['commands', 'llm']

const DEFAULT_TIMEOUT_MS = 30_000
// A total completion budget: reasoning tokens share it with visible output.
const DEFAULT_MAX_OUTPUT_TOKENS = 1_200
const DEFAULT_PROMPT = [
  'Summarize one assistant reply at a high level.',
  "Write 3 to 5 short bullet lines in the reply's own language.",
  'State the conclusion, the key decision or trade-off, and the concrete result or next step.',
  'Do not repeat intermediate steps, tool names, code blocks, or long file lists.',
  'Do not add a title or a preamble.',
].join('\n')
const MAX_PROMPT_CHARS = 8_000
const MODE_NAMES = ['manual', 'auto', 'minChars', 'minLines', 'off']
const LIGHTWEIGHT = /\b(?:haiku|flash|mini|nano|instant)\b/iu
const NUMBERS = {
  timeoutMs: [DEFAULT_TIMEOUT_MS, 1, 120_000],
  maxOutputTokens: [DEFAULT_MAX_OUTPUT_TOKENS, 1, Number.MAX_SAFE_INTEGER],
  maxInputChars: [16_000, 1, Number.MAX_SAFE_INTEGER],
  minReplyChars: [160, 1, Number.MAX_SAFE_INTEGER],
  minReplyLines: [4, 1, Number.MAX_SAFE_INTEGER],
  autoMinChars: [1_200, 200, Number.MAX_SAFE_INTEGER],
  autoMinLines: [28, 4, Number.MAX_SAFE_INTEGER],
}
const USAGE = 'Usage: /hl [n | #messageId | regenerate [n|#messageId] | status [json] | history [json] | model | mode | reasoning | prompt | min-chars | min-lines | settings]'

const success = (text) => ({ kind: 'success', text })
const failure = (text) => ({ kind: 'error', text })
const errorText = (error) => error instanceof Error ? error.message : String(error)

function settings(input) {
  const config = input ?? {}
  const model = typeof config.model === 'string' ? config.model.trim() : ''
  const result = {
    model: !model || model === 'default' ? 'current' : model,
    mode: MODE_NAMES.includes(config.mode) ? config.mode : 'manual',
    reasoning: (typeof config.reasoning === 'string' && config.reasoning.trim()) || 'default',
    prompt: typeof config.prompt === 'string' ? config.prompt.trim().slice(0, MAX_PROMPT_CHARS) : '',
  }
  for (const [key, [fallback, min, max]] of Object.entries(NUMBERS)) {
    const value = config[key]
    result[key] = typeof value === 'number' && Number.isFinite(value) && value > 0
      ? Math.max(min, Math.min(max, Math.round(value))) : fallback
  }
  return result
}

function normalizePatch(patch) {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('Expected a settings JSON object.')
  const out = {}
  for (const [key, value] of Object.entries(patch)) {
    if (Object.hasOwn(NUMBERS, key)) {
      const [, min, max] = NUMBERS[key]
      if (!Number.isSafeInteger(value) || value < min || value > max) {
        throw new Error(`${key} must be an integer ${max === Number.MAX_SAFE_INTEGER ? `≥ ${min}` : `between ${min} and ${max}`}.`)
      }
      out[key] = value
      continue
    }
    if (!['model', 'mode', 'reasoning', 'prompt'].includes(key)) throw new Error(`Unknown setting: ${key}.`)
    if (typeof value !== 'string') throw new Error(`${key} must be text.`)
    const text = value.trim()
    if (key === 'mode') {
      if (!MODE_NAMES.includes(text)) throw new Error(`Mode must be one of: ${MODE_NAMES.join(', ')}.`)
    } else if (key === 'prompt') {
      if (text.length > MAX_PROMPT_CHARS) throw new Error(`Prompt must be at most ${MAX_PROMPT_CHARS} characters.`)
    } else if (text.length > 256 || (text && !/^\S+$/u.test(text)) || (key === 'model' && /^\/|\/$/u.test(text))) {
      throw new Error(`${key} must be a single model or effort identifier.`)
    }
    out[key] = key === 'model' && (!text || text === 'default' || text === 'current') ? ''
      : key === 'reasoning' && !text ? 'default' : text
  }
  return out
}

function textOf(content) {
  if (typeof content === 'string') return content.trim()
  if (!Array.isArray(content)) return ''
  return content.filter((block) => block?.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text.trim()).filter(Boolean).join('\n\n')
}

function lineCount(text) {
  return text.split(/\r?\n/u).filter((line) => line.trim()).length
}

function isBrief(text, config) {
  return text.length < config.minReplyChars && lineCount(text) < config.minReplyLines
}

function shouldAuto(text, config) {
  if (isBrief(text, config)) return false
  const chars = text.length >= config.autoMinChars
  const lines = text.split(/\r?\n/u).length >= config.autoMinLines
  return config.mode === 'auto' ? chars || lines : config.mode === 'minChars' ? chars : config.mode === 'minLines' && lines
}

/** The last nonempty text block must end in a standalone +hl token. */
function stripMarker(content) {
  if (!Array.isArray(content)) return undefined
  const index = content.findLastIndex((block) => block?.type === 'text' && block.text.trim())
  if (index < 0) return undefined
  const text = content[index].text.trimEnd()
  if (!/(?:^|\s)\+hl$/u.test(text)) return undefined
  const before = text.slice(0, -3).trimEnd()
  return content.flatMap((block, i) => i !== index ? [block] : before ? [{ ...block, text: before }] : [])
}

/** Clip to a hard bound including the omission marker. */
function clip(text, limit) {
  if (text.length <= limit) return text
  const marker = '\n\n[...middle omitted...]\n\n'
  if (limit <= marker.length + 1) return text.slice(0, limit)
  const head = Math.floor((limit - marker.length) / 2)
  return `${text.slice(0, head)}${marker}${text.slice(-(limit - head - marker.length))}`
}

function summaryPrompt(reply, config) {
  const answer = clip(reply.text, config.maxInputChars).replace(/<\/(answer|question|reply)>/giu, '</ $1>')
  const question = clip(reply.question, 1_200).replace(/<\/(answer|question|reply)>/giu, '</ $1>')
  const template = config.prompt || DEFAULT_PROMPT
  // One pass: literal placeholder strings in the source are not expanded.
  if (/\{\{(?:question|answer)\}\}/u.test(template)) {
    return template.replace(/\{\{(question|answer)\}\}/gu, (_, key) => key === 'question' ? question : answer)
  }
  return [template, ...(question ? ['', '<question>', question, '</question>'] : []), '', '<answer>', answer, '</answer>'].join('\n')
}

function routeValue(value) {
  if (typeof value?.provider === 'string' && value.provider && typeof value?.model === 'string' && value.model) {
    return { provider: value.provider, model: value.model }
  }
  return undefined
}

function routeOf(session) {
  return routeValue(session.requestContext?.()) ?? routeValue(session.requestHeader?.()?.config)
}

/** Choose auto within the source provider only; explicit provider/id can cross. */
async function chooseRoute(ctx, current, model, signal) {
  if (model === 'current') return current
  if (model === 'auto') {
    if (current && typeof ctx.llm.listModels === 'function') {
      try {
        const models = await waitFor(ctx.llm.listModels(current.provider), signal)
        const light = models.find((candidate) => candidate.provider === current.provider && LIGHTWEIGHT.test(candidate.id)
          && (!candidate.inputModalities || candidate.inputModalities.includes('text')))
        if (light) return { provider: current.provider, model: light.id }
      } catch (error) {
        if (signal.aborted) throw error
        // Catalog is advisory and can be temporarily unavailable.
      }
    }
    return current
  }
  const slash = model.indexOf('/')
  if (slash > 0) return { provider: model.slice(0, slash), model: model.slice(slash + 1) }
  return current && { provider: current.provider, model }
}

function reasoningFor(model, spec, route) {
  if (spec === 'default') return undefined
  const levels = model?.reasoning?.efforts ?? []
  if (spec === 'lowest') return levels[0]?.id
  if (spec === 'off') {
    const off = levels.find(({ id }) => id === 'off' || id === 'none' || id === 'disabled')
    if (off) return off.id
    if (levels.length === 0) return undefined
  } else if (levels.some(({ id }) => id === spec)) return spec
  throw new Error(`${route.provider}/${route.model} does not expose reasoning effort "${spec}"${levels.length ? ` (available: ${levels.map(({ id }) => id).join(', ')})` : ''}; use "default" or "lowest".`)
}

/** End the foreground wait even when an adapter ignores cancellation. */
async function waitFor(promise, signal) {
  if (signal.aborted) {
    // The caller may already have started work: consume any late rejection.
    void Promise.resolve(promise).catch(() => {})
    signal.throwIfAborted()
  }
  let listener
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      listener = () => reject(signal.reason)
      signal.addEventListener('abort', listener, { once: true })
    })])
  } finally {
    signal.removeEventListener('abort', listener)
  }
}

async function requestSummary(ctx, current, reply, config, signal) {
  signal.throwIfAborted()
  const route = await chooseRoute(ctx, current, config.model, signal)
  if (!route) throw new Error('no recorded model route yet; send one message first')
  const call = await ctx.llm.prepareCall(route, signal, (controls, model) => {
    const effort = reasoningFor(model, config.reasoning, route)
    return { ...controls, maxTokens: config.maxOutputTokens, ...(effort === undefined ? {} : { reasoningEffort: effort }) }
  })
  signal.throwIfAborted()
  const request = {
    ...call.config,
    messages: [{ role: 'user', content: [{ type: 'text', text: summaryPrompt(reply, config) }] }],
    signal,
  }
  let text = ''
  let streamFailure
  let truncated = false
  for await (const chunk of call.stream(request)) {
    signal.throwIfAborted()
    if (chunk.type === 'text-delta') text += chunk.text
    if (chunk.type === 'finish' && ['error', 'aborted'].includes(chunk.reason.kind)) {
      streamFailure = chunk.reason.failure ?? { message: chunk.reason.kind }
    }
    if (chunk.type === 'finish' && chunk.reason.kind === 'max-tokens') truncated = true
  }
  if (streamFailure) throw new Error(streamFailure.message ?? streamFailure.code ?? 'model request failed')
  const summary = text.trim()
  if (!summary) {
    throw new Error(truncated
      ? `the model used the whole ${config.maxOutputTokens}-token budget before writing a summary; raise maxOutputTokens or lower reasoning in the "high-level" configuration`
      : 'the model returned no summary text')
  }
  return { summary, route }
}

/** Keep the legacy first-line grammar; metadata stays in the command log. */
function cardText(summary, route, reply, trigger, elapsedMs) {
  const seconds = (elapsedMs / 1000).toFixed(elapsedMs < 10_000 ? 1 : 0)
  const detail = [`${lineCount(summary)} lines`, `${reply.text.length} chars`, `${route.provider}/${route.model}`]
  if (reply.id) detail.push(`source #${encodeURIComponent(reply.id)}`)
  if (Number.isSafeInteger(reply.seq)) detail.push(`seq ${reply.seq}`)
  detail.push(`trigger ${trigger}`, `${seconds}s`)
  return `${detail.join(' · ')}\n${summary}`
}

function parseCard(text) {
  if (typeof text !== 'string') return undefined
  const newline = text.indexOf('\n')
  if (newline < 0) return undefined
  const detail = text.slice(0, newline)
  if (!/^(?:High-level summary · )?\d+ lines · \d+ chars · .+ · \d+(?:\.\d+)?s$/u.test(detail)) return undefined
  const encoded = / · source #([^\s]+) · /u.exec(detail)?.[1]
  let id
  if (encoded !== undefined) {
    try { id = decodeURIComponent(encoded) } catch { /* damaged historical metadata */ }
  }
  const seq = / · seq (\d+) · /u.exec(detail)?.[1]
  return { id, seq: seq === undefined ? undefined : Number(seq), trigger: / · trigger (\w+) · /u.exec(detail)?.[1] ?? 'manual' }
}

function selectReply(state, argument) {
  const byId = /^#(\S+)$/u.exec(argument)
  if (byId) return state.byId.get(byId[1])
  if (!argument) return state.replies.at(-1)
  if (/^\d+$/u.test(argument) && Number(argument) > 0) return state.replies[state.replies.length - Number(argument)]
  return undefined
}

/**
 * Incremental index of the durable log, including replies dropped by compaction.
 * The current Session point-read API is marked deprecated; it still returns the
 * committed live/seed log synchronously, which also makes turn/end targeting exact.
 */
function sessionState(cache, session, config) {
  let state = cache.get(session)
  if (!state) {
    state = { offset: 0, replies: [], byId: new Map(), question: '', questionId: undefined,
      latestAssistant: undefined, latestToolText: undefined, runs: new Map(), history: [], cards: new Map() }
    cache.set(session, state)
  }
  while (state.offset < session.seq) {
    const event = session.eventAt(state.offset++)
    if (!event) continue
    const { type, data, seq } = event
    if (type === 'turn/start') {
      state.latestAssistant = undefined
      state.latestToolText = undefined
      state.question = ''
      state.questionId = undefined
    } else if (type === 'user/message' && event.surfaceOp === 'append' && data.source?.kind === 'user') {
      state.question = textOf(data.content)
      state.questionId = data.id
      state.latestToolText = undefined
    } else if (type === 'assistant/message' && event.surfaceOp === 'append') {
      const message = data.message
      const id = message?.id
      const text = textOf(message?.content)
      const tools = Array.isArray(message?.content) && message.content.some((block) => block?.type === 'tool-call')
      state.latestAssistant = { id, turn: data.turn, tools, interrupted: data.interrupted === true, text }
      if (!text) continue
      const reply = { id, seq, text, question: state.question,
        route: routeValue(message.source), previousText: state.latestToolText }
      if (tools && !isBrief(text, config)) state.latestToolText = text
      else if (!tools) state.latestToolText = undefined
      state.replies.push(reply)
      if (id) state.byId.set(id, reply)
    } else if (type === 'command/run' && data.name === 'hl') {
      const args = data.args?.trim() ?? ''
      // Legacy result text had no source. The accepted selector at run time is its best available link.
      state.runs.set(data.commandId, selectReply(state, args))
    } else if (type === 'command/done' && state.runs.has(data.commandId)) {
      const legacy = state.runs.get(data.commandId)
      state.runs.delete(data.commandId)
      const card = data.kind === 'success' && parseCard(data.text)
      if (!card) continue
      const reply = card.id ? state.byId.get(card.id) : legacy
      const row = { commandId: data.commandId, sourceMessageId: card.id ?? reply?.id ?? null,
        sourceEventSeq: card.seq ?? reply?.seq ?? null, trigger: card.trigger, text: data.text }
      state.history.push(row)
      if (row.sourceMessageId) state.cards.set(row.sourceMessageId, row)
    }
  }
  return state
}

function withSubstantiveReply(reply, config) {
  return isBrief(reply.text, config) && reply.previousText && !isBrief(reply.previousText, config)
    ? { ...reply, text: `${reply.previousText}\n\n${reply.text}` } : reply
}

async function saveSettings(ctx, patch) {
  try {
    const next = normalizePatch(patch)
    if (!Object.keys(next).length) return failure('No high-level settings were supplied.')
    const editor = ctx.get?.('configEditor')
    const entry = ctx.fiber?.entry
    if (!entry || !editor) return failure('High-level settings were not changed: configuration cannot be saved in this profile.')
    await editor.edit(entry, (current) => ({ ...current, ...next }))
    return success('High-level settings saved.')
  } catch (error) {
    return failure(`Could not save high-level settings: ${errorText(error)}`)
  }
}

function parseSettings(ctx, json) {
  try {
    return saveSettings(ctx, JSON.parse(json))
  } catch {
    return failure('Expected a settings JSON object.')
  }
}

/** Register commands and non-blocking completed-turn observation. */
export function apply(ctx, config = {}) {
  const cache = new WeakMap()
  const states = new WeakMap()
  const owner = new AbortController()
  const runtime = settings(config)
  const stateFor = (session) => {
    let state = states.get(session)
    if (!state) {
      state = { owner: new AbortController(), operations: new Map(), scheduled: new Map(), marker: undefined }
      states.set(session, state)
    }
    return state
  }
  ctx.effect(() => () => owner.abort(), 'high-level: cancel owned work')

  async function summarize(invocation, reply, trigger) {
    const session = invocation.agent.session
    const runtimeState = stateFor(session)
    if (runtime.mode === 'off') return failure('High-level summaries are turned off.')
    if (runtimeState.operations.has(reply.id)) return failure('A high-level summary is already running for this reply.')
    if (trigger !== 'regenerate' && sessionState(cache, session, runtime).cards.has(reply.id)) {
      return success(`A high-level summary already exists for #${reply.id}. Use /hl history to view it or /hl regenerate #${reply.id} to regenerate it.`)
    }
    if (isBrief(reply.text, runtime)) {
      return failure(`That reply is already brief (under ${runtime.minReplyChars} characters and ${runtime.minReplyLines} lines); nothing to summarize.`)
    }
    const timeout = AbortSignal.timeout(runtime.timeoutMs)
    const signal = AbortSignal.any([invocation.signal, timeout, owner.signal, runtimeState.owner.signal])
    const startedAt = Date.now()
    const operation = { commandId: invocation.commandId }
    runtimeState.operations.set(reply.id, operation)
    try {
      const current = trigger === 'auto' || trigger === 'marked' || runtime.model === 'auto'
        ? reply.route ?? routeOf(session) : routeOf(session) ?? reply.route
      const { summary, route } = await waitFor(requestSummary(ctx, current, reply, runtime, signal), signal)
      return success(cardText(summary, route, reply, trigger, Date.now() - startedAt))
    } catch (error) {
      if (invocation.signal.aborted || owner.signal.aborted || runtimeState.owner.signal.aborted) return failure('High-level summary cancelled.')
      if (timeout.aborted) return failure(`High-level summary timed out after ${Math.round(runtime.timeoutMs / 1000)}s.`)
      return failure(`High-level summary failed: ${errorText(error)}`)
    } finally {
      // Normal release is on command/done, when a concurrent call can already see the card.
      // The timer also releases after an append failure or when no lifecycle observer exists.
      const release = () => {
        if (runtimeState.operations.get(reply.id) === operation) runtimeState.operations.delete(reply.id)
      }
      if (invocation.commandId === undefined) release()
      else setTimeout(release, 0).unref?.()
    }
  }

  async function handler(invocation, alias) {
    const argument = invocation.rawInput.trim()
    const session = invocation.agent.session
    const runtimeState = stateFor(session)
    if (alias === 'settings') return argument ? parseSettings(ctx, argument) : success(settingsText())
    const input = alias ? `${alias}${argument ? ` ${argument}` : ''}` : argument
    if (input === 'status' || input === 'status json') {
      const signal = AbortSignal.any([invocation.signal, owner.signal, AbortSignal.timeout(Math.min(3_000, runtime.timeoutMs))])
      const route = await chooseRoute(ctx, routeOf(session), runtime.model, signal).catch(() => null)
      if (input.endsWith(' json')) return success(JSON.stringify({ settings: runtime, route: route ?? null, running: [...runtimeState.operations.keys()] }))
      const count = sessionState(cache, session, runtime).history.length
      return success(`high-level · model=${runtime.model} (${route ? `${route.provider}/${route.model}` : 'no recorded route'})\n${settingsText()}\n${count} saved ${count === 1 ? 'summary' : 'summaries'} · ${runtimeState.operations.size} running · key=/hl`)
    }
    if (input === 'history' || input === 'history json') {
      const history = [...sessionState(cache, session, runtime).history].reverse()
      if (input.endsWith(' json')) return success(JSON.stringify(history))
      if (!history.length) return success('No high-level summaries in this Session yet.')
      return success(['High-level history (newest first):', ...history.map(({ sourceMessageId, trigger, text }) =>
        `${sourceMessageId ? `#${sourceMessageId}` : '(source unavailable)'} · ${trigger} · ${text.split('\n')[1].slice(0, 180)}`)].join('\n'))
    }
    if (input === 'settings') return success(settingsText())
    if (input.startsWith('settings ')) return parseSettings(ctx, input.slice(9))
    const field = /^(model|mode|reasoning|thinking|prompt|min-chars|min-lines|timeout)(?:\s+([\s\S]+))?$/u.exec(input)
    if (field) {
      const [, name, value] = field
      const key = ({ 'min-chars': 'autoMinChars', 'min-lines': 'autoMinLines', timeout: 'timeoutMs', thinking: 'reasoning' })[name] ?? name
      if (value === undefined) return success(`high-level ${name}: ${key === 'prompt' ? (runtime.prompt ? 'custom template' : 'built-in') : runtime[key]}`)
      if (key === 'mode') {
        const spec = value.toLowerCase()
        const amount = /^(\d+)\s*([cl])(?:hars?|ines?)?$/u.exec(spec)
        if (amount) return saveSettings(ctx, amount[2] === 'c'
          ? { mode: 'minChars', autoMinChars: Number(amount[1]) }
          : { mode: 'minLines', autoMinLines: Number(amount[1]) })
        return saveSettings(ctx, { mode: ({ minchars: 'minChars', 'min-chars': 'minChars', minlines: 'minLines', 'min-lines': 'minLines' })[spec] ?? spec })
      }
      const next = key === 'prompt' && value === 'default' ? '' : Object.hasOwn(NUMBERS, key) && /^\d+$/u.test(value) ? Number(value) : value
      return saveSettings(ctx, { [key]: next })
    }

    const internal = /^@(auto|marked) #(\S+)$/u.exec(input)
    if (internal) {
      const scheduled = runtimeState.scheduled.get(input)
      if (!scheduled) return failure(USAGE)
      runtimeState.scheduled.delete(input)
      return summarize(invocation, scheduled, internal[1])
    }
    const regeneration = /^regenerate(?:\s+(.*))?$/u.exec(input)
    const selector = regeneration ? (regeneration[1] ?? '') : input
    if (!/^(?:|#\S+|\d+)$/u.test(selector)) return failure(USAGE)
    const index = sessionState(cache, session, runtime)
    const reply = selectReply(index, selector)
    if (!reply) {
      if (selector.startsWith('#')) return failure(`No assistant reply with message id ${selector.slice(1)} is in this Session.`)
      if (!index.replies.length) return failure('No assistant reply to summarize yet.')
      return failure(`This Session has ${index.replies.length} assistant replies; ${selector} is out of range.`)
    }
    return summarize(invocation, regeneration || !selector ? withSubstantiveReply(reply, runtime) : reply,
      regeneration ? 'regenerate' : 'manual')
  }

  function settingsText() {
    return `mode=${runtime.mode} · reasoning=${runtime.reasoning} · auto thresholds=${runtime.autoMinChars} chars / ${runtime.autoMinLines} lines\ntimeout=${Math.round(runtime.timeoutMs / 1000)}s · maxOutputTokens=${runtime.maxOutputTokens} · prompt=${runtime.prompt ? 'custom' : 'built-in'}`
  }

  for (const [command, alias, description] of [
    ['hl', undefined, 'Append a high-level summary card for one assistant reply'],
    ['hl-history', 'history', 'Show this Session’s high-level summary history'],
    ['hl-status', 'status', 'Show high-level summary status'],
    ['hl-settings', 'settings', 'Show or save high-level summary settings'],
  ]) {
    ctx.effect(() => ctx.commands.register({
      name: command, description,
      input: { hint: alias === 'settings' ? '[JSON settings patch]' : alias ? '[json]' : USAGE.slice(11) },
      ...(alias === 'settings' ? { recordInput: false } : {}),
      handler: (invocation) => handler(invocation, alias),
    }), `high-level: /${command} command`)
  }

  function schedule(session, reply, trigger) {
    if (!reply?.id || owner.signal.aborted) return
    const state = stateFor(session)
    const args = `@${trigger} #${reply.id}`
    if (state.operations.has(reply.id) || state.scheduled.has(args) || sessionState(cache, session, runtime).cards.has(reply.id)) return
    const agent = ctx.get?.('agents')?.get(session.id)
    if (agent?.session !== session) return
    state.scheduled.set(args, reply)
    // The Session rejects reentrant appends from a session/event observer.
    // We also let turn settlement proceed without waiting for a second LLM call.
    queueMicrotask(async () => {
      try {
        const signal = AbortSignal.any([owner.signal, state.owner.signal])
        if (!signal.aborted) await ctx.commands.execute(agent, `/hl ${args}`, [], signal)
      } catch (error) {
        if (!owner.signal.aborted && !state.owner.signal.aborted) ctx.logger?.warn(`high-level: ${errorText(error)}`)
      } finally {
        state.scheduled.delete(args)
      }
    })
  }

  ctx.on?.('agent/pre-step', async ({ agent, turn, step }, next) => {
    const decision = await next()
    const session = agent.session
    if (decision.kind !== 'enter' || runtime.mode === 'off' || session.header?.origin === 'subagent') return decision
    const state = stateFor(session)
    const messages = []
    let changed = false
    for (const message of decision.messages) {
      if (message.source?.kind !== 'user') {
        messages.push(message)
        continue
      }
      const content = stripMarker(message.content)
      if (content === undefined) {
        state.marker = { turn, id: message.id, marked: false }
        messages.push(message)
      } else {
        changed = true
        if (content.some((block) => block.type !== 'text' || block.text.trim())) {
          state.marker = { turn, id: message.id, marked: true }
          messages.push({ ...message, content })
        } else if (step === 1 && !decision.messages.some((other) => other !== message && other.source?.kind === 'user')) {
          state.marker = { turn, standalone: true }
          // A first pre-step with no messages opens no model request.
          return { ...decision, messages: [] }
        } else {
          const marked = !(state.marker?.turn === turn && state.marker.marked)
          state.marker = { turn, marked }
        }
      }
    }
    return changed ? { ...decision, messages } : decision
  })

  ctx.on?.('session/event', (session, event) => {
    if (event.type === 'command/done') {
      const state = states.get(session)
      if (state) for (const [id, operation] of state.operations) {
        if (operation.commandId === event.data.commandId) state.operations.delete(id)
      }
      return
    }
    if (event.type !== 'turn/end' || session.header?.origin === 'subagent' || runtime.mode === 'off') return
    const state = states.get(session)
    const marker = state?.marker?.turn === event.data.turn ? state.marker : undefined
    if (marker) state.marker = undefined
    if (event.data.reason.kind !== 'completed' || (!marker && runtime.mode === 'manual')) return
    const index = sessionState(cache, session, runtime)
    if (marker?.standalone) {
      const reply = index.replies.at(-1)
      if (reply) schedule(session, withSubstantiveReply(reply, runtime), 'marked')
      return
    }
    const final = index.latestAssistant
    // Do not summarize empty final steps, tool-call steps, aborted turns, or synthetic continuations.
    if (!final?.id || final.turn !== event.data.turn || final.tools || final.interrupted || !final.text || index.questionId === undefined) return
    const reply = index.byId.get(final.id)
    if (!reply) return
    const exchange = withSubstantiveReply(reply, runtime)
    if (marker?.marked && (!marker.id || index.questionId === marker.id)) schedule(session, exchange, 'marked')
    else if (shouldAuto(exchange.text, runtime)) schedule(session, exchange, 'auto')
  })
  ctx.on?.('session/disposed', (session) => states.get(session)?.owner.abort())
}
