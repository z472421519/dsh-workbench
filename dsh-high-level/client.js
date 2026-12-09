/**
 * Browser half of `dsh-high-level`.
 *
 * All mutations go through the Host `/hl` command. The session utilities
 * open a status, settings and history dialog; the transcript retains its
 * summary cards and finalized assistant message action.
 */

window.__ModuleLoader__.load({
  id: 'dsh-high-level',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useRef } = React

    // The waiting banner is a body portal so no header ancestor can clip it.
    // The loader always provides react-dom; a restricted boot falls back to an
    // inline fixed element rather than failing the whole bundle.
    let portalToBody = null
    try {
      const reactDom = require('react-dom')
      if (reactDom !== null && typeof reactDom?.createPortal === 'function') portalToBody = reactDom.createPortal
    } catch {
      portalToBody = null
    }

    const NS = 'highLevel'
    /** Body lines shown before the card is expanded. */
    const COLLAPSED_LINES = 5

    const ZERO = 'var(--dsh-content-font-delta,0px)'
    const SMALL = 'var(--dsh-content-font-size-secondary,13px)'
    /** A duration segment such as `1.2s` or `11s`, ending the detail line. */
    const DURATION = /^\d+(?:\.\d+)?s$/u

    const CSS = `
/* The card carries the harness business blue instead of the neutral code-block
   fill, so a summary reads as its own surface beside the transcript. The tint
   is mixed into the theme's own code-block token, never a literal color: light
   and dark both keep their intended weight, and the blue follows the palette
   the way every other accent in the app does.
   --dshHl-accent is the one knob. Unset, it takes the business accent; a theme
   or host page may define it on any ancestor to recolor the card without
   touching this bundle. Percentages are tuned so the existing body and header
   label steps keep their contrast on the tinted fill (>= 4.9:1 for the small
   secondary text in light, higher in dark). */
.dshHl_card{--dshHl-tint:var(--dshHl-accent,var(--dsw-alias-state-business-primary));--dshHl-surface:color-mix(in srgb, var(--dshHl-tint) 9%, var(--dsw-alias-markdown-code-block));--dshHl-edge:color-mix(in srgb, var(--dshHl-tint) 28%, transparent);display:flex;flex-direction:column;box-sizing:border-box;width:100%;border:.5px solid var(--dshHl-edge);border-radius:var(--dsw-radius-lg);background:var(--dshHl-surface);overflow:hidden}
/* A failed summary keeps the neutral fill: the red body stays the only signal,
   and an error card is never mistaken for a completed summary. The marker and
   border take the error step so no blue survives on a failed card. */
.dshHl_card[data-error]{--dshHl-tint:var(--dsw-alias-state-error-primary);--dshHl-surface:var(--dsw-alias-markdown-code-block);--dshHl-edge:var(--dsw-alias-border-l1)}
.dshHl_head{display:flex;align-items:center;gap:8px;width:100%;box-sizing:border-box;padding:8px 12px;border:none;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:${SMALL};line-height:calc(20px + ${ZERO});text-align:left;cursor:pointer}
.dshHl_head[data-static]{cursor:default}
@media (hover:hover){.dshHl_head:hover:not([data-static]){background:var(--dsw-alias-interactive-bg-hover)}}
.dshHl_head:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:-2px}
/* The leading rule repeats the fill's accent instead of the near-black (light)
   brand step, which read as a neutral marker once the card itself is blue. */
.dshHl_badge{flex:none;width:2px;height:14px;border-radius:1px;background:var(--dshHl-tint)}
.dshHl_title{flex:none}
.dshHl_meta{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-secondary)}
.dshHl_chevron{flex:none;width:12px;height:12px;transition:transform 120ms ease}
.dshHl_chevron[data-open]{transform:rotate(180deg)}
.dshHl_body{padding:0 12px 10px;color:var(--dsw-alias-label-primary);font-size:${SMALL};line-height:calc(21px + ${ZERO});white-space:pre-wrap;word-break:break-word}
.dshHl_body[data-error]{color:var(--dsw-alias-state-error-primary)}
.dshHl_more{padding:0 12px 10px;color:var(--dsw-alias-label-tertiary);font-size:calc(${SMALL} - 1px);line-height:20px}
.dshHl_shimmer{background:linear-gradient(90deg,var(--dsw-alias-label-tertiary) 0%,var(--dsw-alias-label-primary) 50%,var(--dsw-alias-label-tertiary) 100%);background-size:200% 100%;-webkit-background-clip:text;background-clip:text;color:transparent;animation:dshHl_shimmer 1.8s linear infinite}
@keyframes dshHl_shimmer{from{background-position:100% 0}to{background-position:-100% 0}}
.dshHl_action{display:inline-flex;align-items:center;justify-content:center;width:calc(28px + ${ZERO});height:calc(28px + ${ZERO});padding:6px;border:none;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer}
.dshHl_action svg{width:calc(17px + ${ZERO});height:calc(17px + ${ZERO})}
@media (hover:hover){.dshHl_action:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary)}}
.dshHl_action:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:-2px}
.dshHl_action:disabled{cursor:default;opacity:.4}
.dshHl_action[data-done]{color:var(--dsw-alias-brand-primary)}
.dshHl_failure{max-width:320px;padding-left:4px;overflow:hidden;color:var(--dsw-alias-state-error-primary);font-size:${SMALL};line-height:20px;text-overflow:ellipsis;white-space:nowrap}
.dshHl_button{display:inline-flex;align-items:center;gap:6px;min-height:28px;padding:3px 8px;border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:${SMALL};cursor:pointer}
.dshHl_utility{color:var(--dsw-alias-label-secondary);white-space:nowrap}
.dshHl_button:disabled{opacity:.5;cursor:default}
.dshHl_button:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.dshHl_button:focus-visible,.dshHl_dialog :is(input,select,textarea,summary):focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}
.dshHl_dialog{box-sizing:border-box;width:min(540px,calc(100vw - 24px));max-height:calc(100dvh - 24px);overflow:auto;padding:18px 20px;border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-l1,var(--dsw-alias-markdown-code-block));color:var(--dsw-alias-label-primary);font-size:${SMALL};line-height:1.5}
.dshHl_dialog::backdrop{background:var(--dsw-alias-mask,color-mix(in srgb,currentColor 38%,transparent))}
.dshHl_dialog h2,.dshHl_dialog h3,.dshHl_dialog p{margin:0}
.dshHl_dialog h2{font-size:calc(${SMALL} + 4px)}
.dshHl_dialog h3{font-size:calc(${SMALL} + 1px)}
.dshHl_dialog form,.dshHl_dialog section,.dshHl_history,.dshHl_fields{display:grid;gap:8px}
.dshHl_dialog section{margin-top:14px}
.dshHl_dialog label{display:grid;gap:4px;min-width:0}
.dshHl_fields{grid-template-columns:repeat(2,minmax(0,1fr))}
.dshHl_dialog :is(input,select,textarea){box-sizing:border-box;min-width:0;width:100%;padding:4px 7px;border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-markdown-code-block);color:inherit;font:inherit}
.dshHl_dialog textarea{resize:vertical}
.dshHl_between,.dshHl_controls{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.dshHl_between{justify-content:space-between}
.dshHl_notes{color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.dshHl_error{color:var(--dsw-alias-state-error-primary);overflow-wrap:anywhere}
.dshHl_history{list-style:none;margin:0;padding:0}
.dshHl_history li{padding-top:8px;border-top:1px solid var(--dsw-alias-border-l1);overflow-wrap:anywhere}
.dshHl_history summary{cursor:pointer}
.dshHl_history details,.dshHl_history p{margin-bottom:6px}
.dshHl_historyText{white-space:pre-wrap}
.dshHl_card .dshHl_controls{padding:0 12px 8px}
.dshHl_anchor:focus{outline:2px solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}
/* Fixed status bar anchored under the installed Bongo Fish widget. It is a
   portal child of <body>, so the header's own clipping cannot cut it off. */
.dshHl_wait{position:fixed;z-index:2147482999;box-sizing:border-box;display:flex;align-items:center;gap:6px;width:max-content;max-width:260px;height:26px;padding:0 9px;border:1px solid var(--dsw-alias-border-l1);border-radius:999px;background:var(--dsw-alias-markdown-code-block);color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:18px;white-space:nowrap;box-shadow:0 2px 10px color-mix(in srgb,var(--dsw-alias-label-primary) 12%,transparent);pointer-events:none}
.dshHl_waitDot{flex:none;width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-state-business-primary);animation:dshHl_waitPulse 1.1s ease-in-out infinite}
.dshHl_waitLabel{min-width:0;overflow:hidden;text-overflow:ellipsis}
.dshHl_waitTime{margin-left:auto;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}
@keyframes dshHl_waitPulse{0%,100%{opacity:.35;transform:scale(.8)}50%{opacity:1;transform:scale(1)}}
@media (prefers-reduced-motion:reduce){.dshHl_chevron{transition:none}.dshHl_shimmer{animation:none;color:var(--dsw-alias-label-tertiary)}.dshHl_waitDot{animation:none;opacity:1}}
`

    const ZH = {
      title: '高层总结',
      running: '正在总结…',
      failed: '总结失败',
      expand: '展开全部',
      collapse: '收起',
      more: '未显示的行',
      action: '追加高层总结',
      done: '已生成总结',
      info: '/hl 结果', menu: '总结', close: '关闭', latest: '总结最新回复', refresh: '刷新状态',
      loading: '正在读取总结状态…', working: '正在处理…', mode: '模式', model: '总结模型', route: '实际路由',
      reasoning: '推理强度', prompt: '自定义总结提示词', defaultPrompt: '留空使用内置提示词',
      autoMinChars: '自动总结字符阈值', autoMinLines: '自动总结行数阈值',
      manual: '仅手动', auto: '自动（字符或行数）', minChars: '自动（按字符）', minLines: '自动（按行数）', off: '关闭',
      settings: '设置', save: '保存设置', saved: '设置已保存', history: '总结历史', empty: '暂无总结。',
      fullHistory: '读取完整历史', historyNote: '默认显示已加载的总结。读取完整历史会在当前会话留下一条命令记录。',
      source: '滚动到原回复', regenerate: '重新生成', noSource: '此旧总结没有记录原回复。',
      sourceUnavailable: '原回复未显示。请在聊天中加载更早的消息后重试。',
      commandUnavailable: '此会话无法运行 /hl。', invalidResponse: '无法读取总结数据；Host 可能没有更新。',
      commandFailed: '命令失败', recordNote: '设置对整个配置生效。读取状态会将自定义提示词保存在当前会话日志中，请勿输入秘密。',
      historyRead: '已读取总结历史', statusRead: '已读取总结状态', marked: '已标记',
      waitingAction: '正在为此回复生成总结', unknown: '未记录', modelHint: 'current、auto 或 provider/id',
      reasoningHint: 'default、lowest 或模型支持的强度', generated: '重新生成',
      minReplyChars: '短回复字符阈值', minReplyLines: '短回复行数阈值', timeoutMs: '超时（毫秒）',
      maxOutputTokens: '最大输出 token 数', maxInputChars: '最大输入字符数',
      readSettings: '加载设置', plusHint: '在消息末尾添加 +hl，即可请求总结该条回复。',
      confirmHistory: '记录并加载完整历史', cancel: '取消',
      promptHint: '留空使用内置提示词。可用 {{question}} 和 {{answer}} 占位。',
      waitBanner: '正在总结回复',
    }
    const EN = {
      title: 'High-level summary',
      running: 'Summarizing…',
      failed: 'Summary failed',
      expand: 'Show all',
      collapse: 'Collapse',
      more: 'more lines',
      action: 'Add a high-level summary',
      done: 'Summary added',
      info: '/hl result', menu: 'Summary', close: 'Close', latest: 'Summarize latest reply', refresh: 'Refresh status',
      loading: 'Reading summary status…', working: 'Working…', mode: 'Mode', model: 'Summary model', route: 'Resolved route',
      reasoning: 'Reasoning effort', prompt: 'Custom summary prompt', defaultPrompt: 'Leave empty to use the built-in prompt',
      autoMinChars: 'Auto-summary character threshold', autoMinLines: 'Auto-summary line threshold',
      manual: 'Manual only', auto: 'Automatic (characters or lines)', minChars: 'Automatic (characters)', minLines: 'Automatic (lines)', off: 'Off',
      settings: 'Settings', save: 'Save settings', saved: 'Settings saved', history: 'Summary history', empty: 'No summaries yet.',
      fullHistory: 'Load full history', historyNote: 'Shows loaded summaries by default. Loading full history records a command in this session.',
      source: 'Scroll to original reply', regenerate: 'Regenerate', noSource: 'This older summary does not identify its source.',
      sourceUnavailable: 'The original reply is not visible. Load earlier messages in Chat, then try again.',
      commandUnavailable: '/hl is not available in this session.', invalidResponse: 'Could not read summary data. The Host plugin may be out of date.',
      commandFailed: 'Command failed', recordNote: 'Settings apply to this profile. Reading status records your custom prompt in this session log; do not include secrets.',
      historyRead: 'Summary history read', statusRead: 'Summary status read', marked: 'Marked',
      waitingAction: 'Summarizing this reply', unknown: 'Not recorded', modelHint: 'current, auto, or provider/id',
      reasoningHint: 'default, lowest, or a model-supported effort', generated: 'Regenerated',
      minReplyChars: 'Brief-reply filter: characters', minReplyLines: 'Brief-reply filter: lines', timeoutMs: 'Timeout (ms)',
      maxOutputTokens: 'Maximum output tokens', maxInputChars: 'Maximum input characters',
      readSettings: 'Load settings', plusHint: 'Add +hl to the end of a message to request a summary of its reply.',
      confirmHistory: 'Record and load full history', cancel: 'Cancel',
      promptHint: 'Leave empty for the built-in prompt. Use {{question}} and {{answer}} as placeholders.',
      waitBanner: 'Summarizing reply',
    }

    /**
     * Whether one Session is a subagent conversation, which exposes no slash
     * command surface.
     * @param ctx - the client plugin context.
     * @param sessionId - Session being rendered.
     * @returns true when the Session belongs to a subagent.
     */
    function isSubagentSession(ctx, sessionId) {
      const sessions = typeof ctx.get === 'function' ? ctx.get('sessions') : undefined
      if (sessions === undefined || typeof sessions.subagentAddress !== 'function') return false
      try {
        return sessions.subagentAddress(sessionId) !== undefined
      } catch {
        return false
      }
    }

    function Chevron(props) {
      return h('svg', {
        className: 'dshHl_chevron',
        viewBox: '0 0 12 12',
        'aria-hidden': true,
        ...props,
      }, h('path', {
        d: 'M2.5 4.5 6 8l3.5-3.5',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.5,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      }))
    }

    /**
     * Read a summary's detail line, if the first row is one.
     * Accepts both `<n> lines · <n> chars · …` and the older
     * `High-level summary · <n> lines · …` spelling.
     * @param rows - the reply split into lines.
     * @returns the detail line without any leading label, or '' when absent.
     */
    function detailLine(rows) {
      const first = rows[0]
      if (first === undefined || rows.length < 2) return ''
      const parts = first.split(' · ')
      if (parts.length < 3) return ''
      if (!DURATION.test(parts[parts.length - 1])) return ''
      if (parts[0] === EN.title) return parts.slice(1).join(' · ')
      return first
    }

    const MODES = ['manual', 'auto', 'minChars', 'minLines', 'off']
    const NUMBER_SETTINGS = { autoMinChars: [200], autoMinLines: [4], minReplyChars: [1], minReplyLines: [1],
      timeoutMs: [1, 120000], maxOutputTokens: [1], maxInputChars: [1] }
    const NO_ROWS = []

    function commandArgs(node) {
      return typeof node?.args === 'string' ? node.args.trim() : ''
    }

    function isGeneration(node) {
      return node?.name === 'hl' && /^(?:(?:(?:regenerate|@auto|@marked)\s+)?(?:\d+|#\S+)|regenerate)?$/u.test(commandArgs(node))
    }

    function machineRead(node) {
      const args = commandArgs(node)
      if (node?.name === 'hl') return /^(status|history)\s+json$/u.exec(args)?.[1] ?? null
      return args === 'json' && (node?.name === 'hl-status' || node?.name === 'hl-history') ? node.name.slice(3) : null
    }

    function summaryDetails(text, args = '') {
      const rows = typeof text === 'string' ? text.split('\n') : []
      const detail = detailLine(rows)
      if (!detail) return null
      let source = /^(?:regenerate\s+)?#([^\s]+)$/u.exec(args)?.[1] ?? null
      const metadata = detail.split(' · ')
      const labels = metadata.filter((part) => !/^(?:source #\S+|seq \d+|trigger \w+)$/u.test(part))
      for (const part of metadata) {
        if (!part.startsWith('source #')) continue
        try { source = decodeURIComponent(part.slice(8)) } catch { /* historical args may still identify it */ }
      }
      const trigger = metadata.find((part) => /^trigger \w+$/u.test(part))?.slice(8)
      return { meta: labels.join(' · '), body: rows.slice(1), source, trigger }
    }

    function sourceCommand(prefix, messageId) {
      return typeof messageId === 'string' && /^\S+$/u.test(messageId) ? `${prefix} #${messageId}` : null
    }

    function selectCommands(snapshot) {
      return snapshot?.legacy?.nodes ?? NO_ROWS
    }

    function runningCount(snapshot) {
      return selectCommands(snapshot).filter((node) => node.kind === 'command' && node.outcome === null && isGeneration(node)).length
    }

    function loadedHistory(nodes) {
      return nodes.flatMap((node) => {
        if (node.kind !== 'command' || node.name !== 'hl' || node.outcome?.kind !== 'success') return []
        const text = node.outcome.text
        const details = summaryDetails(text, commandArgs(node))
        return details ? [{ commandId: node.commandId, text, sourceMessageId: details.source, trigger: details.trigger }] : []
      }).reverse()
    }

    async function execute(ctx, sessionId, line, t = (key) => EN[key] ?? key) {
      try {
        const result = await ctx.remote.commands.execute(sessionId, line, [])
        if (!result.ok) return { error: result.error?.message || t('commandFailed') }
        const settled = result.value?.result
        if (!settled) return { error: t('commandUnavailable') }
        if (settled.kind === 'error') return { error: settled.text || t('commandFailed') }
        return { text: settled.text ?? '' }
      } catch (error) {
        return { error: error instanceof Error ? error.message : String(error) }
      }
    }

    function parseData(text) {
      try { return JSON.parse(text) } catch { return null }
    }

    function settingsDraft(settings) {
      return Object.fromEntries(['mode', 'model', 'reasoning', 'prompt', ...Object.keys(NUMBER_SETTINGS)].map((key) =>
        [key, settings[key] === undefined ? '' : String(settings[key])]))
    }

    function settingsPatch(original, draft) {
      const changed = Object.entries(draft).filter(([key, value]) => value !== original[key])
      return Object.fromEntries(changed.map(([key, value]) => [key, Object.hasOwn(NUMBER_SETTINGS, key) ? Number(value) : value.trim()]))
    }

    function SmallButton({ children, ...props }) {
      return h('button', { type: 'button', className: 'dshHl_button', ...props }, children)
    }

    function useElapsed(active, time) {
      const started = useRef(Date.now())
      const since = Number.isFinite(time) && time > 0 ? time : started.current
      const [elapsed, setElapsed] = useState(0)
      useEffect(() => {
        if (!active) return undefined
        const update = () => setElapsed(Math.max(0, Math.floor((Date.now() - since) / 1000)))
        update()
        const timer = setInterval(update, 1000)
        return () => clearInterval(timer)
      }, [active, since])
      return elapsed
    }

    /** Tap spacing while a summary runs; brisk enough to read as a busy cat. */
    const BONGO_TAP_MIN_MS = 180
    const BONGO_TAP_MAX_MS = 300
    /** Gap after the widget's own lift timer so the paw is visibly up between taps. */
    const BONGO_LIFT_MS = 60

    /**
     * The installed Bongo Fish widget, if it is present and exposes `slap`.
     * An absent or older widget simply disables the integration.
     * @returns the page global, or null.
     */
    function bongoWidget() {
      try {
        const fish = typeof window === 'undefined' ? null : window.dshBongoFish
        return fish && typeof fish.slap === 'function' ? fish : null
      } catch {
        // A page global that cannot even be read is treated as absent.
        return null
      }
    }

    function bongoDocument() {
      return typeof document === 'undefined' ? null : document
    }

    function bongoVisible() {
      const doc = bongoDocument()
      return doc === null || doc.visibilityState !== 'hidden'
    }

    function bongoDelay() {
      let hold
      try {
        hold = Number(bongo.fish?.config?.holdMs)
      } catch {
        hold = Number.NaN
      }
      const base = BONGO_TAP_MIN_MS + Math.floor(Math.random() * (BONGO_TAP_MAX_MS - BONGO_TAP_MIN_MS + 1))
      // A user-set hold longer than the base rhythm must not keep the paw down.
      return Number.isFinite(hold) && hold > 0 ? Math.max(base, Math.round(hold) + BONGO_LIFT_MS) : base
    }

    /**
     * One module-level driver shared by every running summary. `refs` counts
     * the components waiting, not timers, so overlapping states share one tap
     * loop and the last stop releases the widget.
     */
    const bongo = { refs: 0, timer: null, fish: null, watching: false }

    function bongoClearTimer() {
      if (bongo.timer === null) return
      clearTimeout(bongo.timer)
      bongo.timer = null
    }

    /**
     * Point the driver at the widget currently in the page.
     *
     * `toggle` claw mode has no automatic release, so a waiting cat would hold
     * its paw down between ticks; that style is left alone. Every other style
     * uses the widget's notification tap, which lifts the paw after `holdMs`.
     * @returns true when a widget is attached and can animate a wait.
     */
    function bongoSync() {
      const fish = bongoWidget()
      let usable = fish !== null
      try {
        usable = usable && fish.config?.clawMode !== 'toggle'
      } catch {
        usable = false
      }
      bongo.fish = usable ? fish : null
      return usable
    }

    function bongoSchedule() {
      if (bongo.timer !== null || bongo.refs <= 0 || bongo.fish === null || !bongoVisible()) return
      bongo.timer = setTimeout(bongoTap, bongoDelay())
    }

    function bongoTap() {
      bongo.timer = null
      if (bongo.refs <= 0 || !bongoVisible() || !bongoSync()) return
      const fish = bongo.fish
      // `play()` reads config.sound during this synchronous call, so mute only
      // for that instant. A long mute would silence real keystrokes and could
      // be persisted by the widget's own settings save.
      let config
      let sound
      try {
        config = fish.config
        sound = config?.sound
        if (config !== null && typeof config === 'object') config.sound = false
      } catch {
        config = null
      }
      try {
        fish.slap('notify', false)
      } catch {
        // A widget that was unloaded mid-wait must not break the summary.
      } finally {
        try {
          if (config !== null && typeof config === 'object' && sound !== undefined) config.sound = sound
        } catch {
          // A replaced config is no longer ours to write.
        }
      }
      bongoSchedule()
    }

    function bongoWatch() {
      if (bongo.watching) return
      const doc = bongoDocument()
      if (doc === null || typeof doc.addEventListener !== 'function') return
      try {
        doc.addEventListener('visibilitychange', bongoOnVisibility)
        bongo.watching = true
      } catch {
        // Without a listener the taps simply keep running while hidden.
      }
    }

    function bongoUnwatch() {
      if (!bongo.watching) return
      bongo.watching = false
      const doc = bongoDocument()
      try {
        doc?.removeEventListener?.('visibilitychange', bongoOnVisibility)
      } catch {
        // The page may already be tearing down.
      }
    }

    function bongoOnVisibility() {
      if (bongo.refs <= 0) return
      if (bongoVisible()) {
        if (bongoSync()) bongoSchedule()
      } else {
        bongoClearTimer()
      }
    }

    /** Start or join the shared tap loop for one running summary. */
    function bongoStart() {
      bongo.refs += 1
      if (bongoSync()) {
        bongoWatch()
        bongoSchedule()
      }
    }

    /** Leave the tap loop; the last waiter stops it. */
    function bongoStop() {
      if (bongo.refs === 0) return
      bongo.refs -= 1
      if (bongo.refs > 0) return
      bongoClearTimer()
      bongoUnwatch()
      bongo.fish = null
    }

    /**
     * Width used for the first placement before the bar has been measured.
     * The bar itself is content-sized, so this estimate only affects the very
     * first frame; the next measurement recenters it.
     */
    const BONGO_BANNER_ESTIMATE_WIDTH = 140
    /** Height that matches the fixed 26px line box of `.dshHl_wait`. */
    const BONGO_BANNER_HEIGHT = 26
    const BONGO_BANNER_GAP = 6

    /**
     * Place the waiting banner under the cat, flipping above only when the
     * viewport bottom would clip it and clamping it horizontally.
     * @param rect - the cat's visible box.
     * @param viewport - page width and height.
     * @param width - banner width in pixels.
     * @param height - banner height in pixels.
     * @returns the fixed box, or null when there is nothing to anchor to.
     */
    function bongoBannerRect(rect, viewport, width = BONGO_BANNER_ESTIMATE_WIDTH, height = BONGO_BANNER_HEIGHT) {
      if (rect === null || rect === undefined || !(rect.width > 0) || !(rect.height > 0)) return null
      if (viewport === null || viewport === undefined || !(viewport.width > 0) || !(viewport.height > 0)) return null
      const left = Math.min(
        Math.max(8, rect.left + (rect.width - width) / 2),
        Math.max(8, viewport.width - width - 8),
      )
      const below = rect.bottom + BONGO_BANNER_GAP
      const above = rect.top - height - BONGO_BANNER_GAP
      const top = below + height <= viewport.height - 8 ? below : Math.max(8, above)
      return { left: Math.round(left), top: Math.round(top), width, height }
    }

    /**
     * The cat's visible box: its drag hitbox when the widget has measured one,
     * otherwise the whole fixed root. A hidden widget anchors nothing.
     * @returns a DOMRect-like box, or null.
     */
    function bongoAnchorRect() {
      if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return null
      const root = document.getElementById('dsh-bongo-fish')
      if (root === null || root === undefined || typeof root.getBoundingClientRect !== 'function') return null
      try {
        const style = typeof getComputedStyle === 'function' ? getComputedStyle(root) : null
        if (style !== null && style.display === 'none') return null
        const hitbox = typeof root.querySelector === 'function' ? root.querySelector('.dsbf-hitbox') : null
        const box = hitbox !== null && hitbox !== undefined && typeof hitbox.getBoundingClientRect === 'function'
          ? hitbox.getBoundingClientRect()
          : root.getBoundingClientRect()
        return { left: box.left, top: box.top, bottom: box.bottom, width: box.width, height: box.height }
      } catch {
        return null
      }
    }

    /**
     * The "summarizing" bar under the Bongo Fish cat. It exists only while a
     * summary runs and follows the cat because the widget can be dragged and
     * the composer can be resized.
     * @param props - the locale `t` seat.
     */
    function BongoBanner({ t }) {
      const [rect, setRect] = useState(null)
      const element = useRef(null)
      const elapsed = useElapsed(true)
      useEffect(() => {
        const measure = () => {
          const viewport = typeof window === 'undefined'
            ? null
            : { width: window.innerWidth, height: window.innerHeight }
          // The bar is content-sized; measure it so centering uses its real
          // width instead of a fixed assumption.
          const width = element.current !== null && element.current.offsetWidth > 0
            ? element.current.offsetWidth
            : BONGO_BANNER_ESTIMATE_WIDTH
          const next = bongoBannerRect(bongoAnchorRect(), viewport, width)
          setRect((previous) => previous !== null && next !== null
            && previous.left === next.left && previous.top === next.top ? previous : next)
        }
        measure()
        const timer = setInterval(measure, 200)
        return () => { clearInterval(timer) }
      }, [])
      if (rect === null) return null
      const banner = h('div', {
        className: 'dshHl_wait',
        ref: element,
        style: { left: `${rect.left}px`, top: `${rect.top}px` },
      },
      h('span', { className: 'dshHl_waitDot', 'aria-hidden': true }),
      h('span', { className: 'dshHl_waitLabel', role: 'status' }, t('waitBanner')),
      elapsed > 0 ? h('span', { className: 'dshHl_waitTime', 'aria-hidden': true }, `${elapsed}s`) : null)
      return portalToBody === null || typeof document === 'undefined' || document.body === undefined
        ? banner
        : portalToBody(banner, document.body)
    }

    /**
     * Render one settled `/hl` summary as a collapsed card.
     * @param props - the command row owner payload plus the locale `t` seat.
     */
    function HighLevelCard(props) {
      const node = props.node
      const t = typeof props.t === 'function' ? props.t : (key) => EN[key] ?? key
      const outcome = node?.outcome ?? null
      const pending = outcome === null
      const running = pending && isGeneration(node)
      const failed = outcome?.kind === 'error'
      const [open, setOpen] = useState(false)
      const [failure, setFailure] = useState(null)
      const elapsed = useElapsed(running, node?.time)
      const args = commandArgs(node)
      const text = outcome?.text ?? ''
      const details = !pending && !failed ? summaryDetails(text, args) : null
      // Machine replies are deliberately not echoed in Chat; their raw command
      // result remains readable to Host/log consumers.
      const machine = !pending && !failed ? machineRead(node) : null
      const bodyRows = machine ? [] : details?.body ?? (text === '' ? [] : text.split('\n'))
      const expandable = !pending && !failed && bodyRows.length > COLLAPSED_LINES
      const shown = open || !expandable ? bodyRows : bodyRows.slice(0, COLLAPSED_LINES)
      const hidden = bodyRows.length - shown.length

      const title = pending ? t(running ? 'running' : 'working')
        : failed && isGeneration(node) ? t('failed')
          : t(details ? 'title' : machine ? `${machine}Read` : 'info')
      const headerMeta = running && elapsed > 0 ? `${elapsed}s` : details?.meta ?? ''
      const go = () => {
        if (!props.jump?.(details.source)) setFailure(t('sourceUnavailable'))
        else setFailure(null)
      }
      const onToggle = expandable ? () => { setOpen((value) => !value) } : undefined

      const children = [
        h('span', { key: 'badge', className: 'dshHl_badge', 'aria-hidden': true }),
        h('span', {
          key: 'title',
          className: running ? 'dshHl_title dshHl_shimmer' : 'dshHl_title',
        }, title),
        headerMeta === '' ? null : h('span', { key: 'meta', className: 'dshHl_meta' }, headerMeta),
        expandable ? h(Chevron, { key: 'chevron', 'data-open': open ? '' : undefined }) : null,
      ]
      // A header with nothing to expand is not a control: no tab stop, no
      // button semantics.
      const head = expandable
        ? h('button', {
          type: 'button',
          className: 'dshHl_head',
          'aria-expanded': open,
          title: open ? t('collapse') : t('expand'),
          onClick: onToggle,
        }, children)
        : h('div', { className: 'dshHl_head', 'data-static': '' }, children)

      return h(React.Fragment, null,
        h('style', { 'data-high-level': '' }, CSS),
        h('div', { className: 'dshHl_card', 'data-error': failed ? '' : undefined },
          head,
          bodyRows.length === 0 ? null : h('div',
            { className: 'dshHl_body', 'data-error': failed ? '' : undefined }, shown.join('\n')),
          hidden > 0 ? h('div', { className: 'dshHl_more' }, `+${hidden} ${t('more')}`) : null,
          details?.source && props.jump ? h('div', { className: 'dshHl_controls' },
            h(SmallButton, { onClick: go }, t('source')),
            failure ? h('span', { className: 'dshHl_error', role: 'status' }, failure) : null) : null))
    }

    /**
     * One icon action that summarizes this message through `/hl #<messageId>`.
     * @param props - the message identity, the injected command channel, and locale copy.
     */
    function SummaryAction(props) {
      const t = typeof props.t === 'function' ? props.t : (key) => EN[key] ?? key
      const [pending, setPending] = useState(false)
      const [failure, setFailure] = useState(null)
      const [done, setDone] = useState(false)
      const [info, setInfo] = useState(null)
      const alive = useRef(true)
      const inFlight = useRef(false)
      const anchor = useRef(null)
      useEffect(() => {
        alive.current = true
        return () => { alive.current = false }
      }, [])
      // The message action is one of the three real summary states that drive
      // the cat; cleanup covers failure, completion and unmount alike.
      useEffect(() => {
        if (!pending) return undefined
        bongoStart()
        return () => { bongoStop() }
      }, [pending])
      useEffect(() => props.track?.(props.messageId, anchor.current), [props.track, props.messageId, props.available])
      // Subagent conversations have no command surface, so the action is
      // absent there instead of failing on click.
      if (props.available === false) return null

      const line = sourceCommand('/hl', props.messageId)
      const run = () => {
        if (inFlight.current || !line) return
        inFlight.current = true
        setPending(true)
        setFailure(null)
        setInfo(null)
        void props.run(line, t).then((result) => {
          if (!alive.current) return
          if (result.error) setFailure(result.error)
          else if (summaryDetails(result.text)) setDone(true)
          else setInfo(result.text)
        }).finally(() => {
          inFlight.current = false
          if (alive.current) setPending(false)
        })
      }

      const label = pending ? t('waitingAction') : done ? t('done') : t('action')
      return h(React.Fragment, null,
        h('style', { 'data-high-level': '' }, CSS),
        h('span', { className: 'dshHl_anchor', ref: anchor, tabIndex: -1, 'aria-label': label },
          h('button', {
            type: 'button',
            className: 'dshHl_action',
            'aria-label': label,
            title: label,
            'aria-busy': pending || undefined,
            'data-done': done ? '' : undefined,
            'aria-disabled': pending || done || !line || undefined,
            onClick: done ? undefined : run,
          }, h(SummaryIcon))),
        pending ? h('span', { role: 'status', className: 'dshHl_shimmer' }, t('running')) : null,
        failure === null ? null : h('span', { className: 'dshHl_failure', role: 'status', title: failure }, failure),
        info ? h('span', { className: 'dshHl_notes', role: 'status' }, info) : null)
    }

    function SummaryIcon() {
      return h('svg', { viewBox: '0 0 16 16', width: 16, height: 16, 'aria-hidden': true, fill: 'none' },
        h('rect', { x: 2.5, y: 3.5, width: 11, height: 2, rx: 1, fill: 'currentColor' }),
        h('rect', { x: 4.5, y: 7.2, width: 7, height: 1.6, rx: 0.8, fill: 'currentColor', fillOpacity: 0.75 }),
        h('rect', { x: 4.5, y: 10.2, width: 5, height: 1.6, rx: 0.8, fill: 'currentColor', fillOpacity: 0.75 }))
    }

    function SettingsForm({ t, status, busy, onSave }) {
      const original = settingsDraft(status.settings)
      const [draft, setDraft] = useState(original)
      const field = (key, type, placeholder) => h('label', { key }, t(key), h('input', {
        type, value: draft[key], placeholder, min: NUMBER_SETTINGS[key]?.[0], max: NUMBER_SETTINGS[key]?.[1],
        step: type === 'number' ? 1 : undefined, required: type === 'number' || key === 'model' || key === 'reasoning',
        onChange: (event) => change(key, event.target.value),
      }))
      const change = (key, value) => setDraft((previous) => ({ ...previous, [key]: value }))
      const patch = settingsPatch(original, draft)
      return h('form', { onSubmit: (event) => { event.preventDefault(); if (!busy && Object.keys(patch).length) onSave(patch) } },
        h('div', { className: 'dshHl_fields' },
          h('label', null, t('mode'), h('select', { value: draft.mode, onChange: (event) => change('mode', event.target.value) },
            MODES.map((mode) => h('option', { key: mode, value: mode }, t(mode))))),
          field('model', 'text', t('modelHint')),
          field('reasoning', 'text', t('reasoningHint')),
          Object.keys(NUMBER_SETTINGS).map((key) => field(key, 'number'))),
        h('label', null, t('prompt'), h('textarea', {
          value: draft.prompt, rows: 3, placeholder: t('defaultPrompt'), onChange: (event) => change('prompt', event.target.value),
        }), h('span', { className: 'dshHl_notes' }, t('promptHint'))),
        h('div', { className: 'dshHl_controls' }, h(SmallButton, { type: 'submit', disabled: busy || Object.keys(patch).length === 0 }, t('save'))))
    }

    function SummaryHistory({ t, entries, disabled, jump, regenerate }) {
      if (!entries.length) return h('p', { className: 'dshHl_notes' }, t('empty'))
      return h('ol', { className: 'dshHl_history' }, entries.map((item, index) => {
        const details = summaryDetails(item.text)
        const source = item.sourceMessageId ?? details?.source
        const line = sourceCommand('/hl regenerate', source)
        const trigger = item.trigger ?? details?.trigger
        return h('li', { key: item.commandId ?? index },
          h('details', null, h('summary', null, details?.meta || t('title'), trigger ? ` · ${t(trigger)}` : ''),
            h('p', { className: 'dshHl_historyText' }, details ? details.body.join('\n') : item.text)),
          line ? h('div', { className: 'dshHl_controls' },
            h(SmallButton, { onClick: () => jump(source) }, t('source')),
            h(SmallButton, { onClick: () => regenerate(line), disabled }, t('regenerate')))
            : h('p', { className: 'dshHl_notes' }, t('noSource')))
      }))
    }

    function SummaryDialog({ t, running, useChat, run, jump, onClose }) {
      const dialog = useRef(null)
      const inFlight = useRef(null)
      const mounted = useRef(false)
      const [busy, setBusy] = useState(null)
      const [feedback, setFeedback] = useState(null)
      const [status, setStatus] = useState(null)
      const [revision, setRevision] = useState(0)
      const [full, setFull] = useState(null)
      const [confirmHistory, setConfirmHistory] = useState(false)
      const nodes = useChat(selectCommands)
      const elapsed = useElapsed(busy === 'running')
      // The dialog's own generation counts as a running summary even before
      // the command row reaches the session log.
      useEffect(() => {
        if (busy !== 'running') return undefined
        bongoStart()
        return () => { bongoStop() }
      }, [busy])
      useEffect(() => {
        mounted.current = true
        const element = dialog.current
        element.showModal()
        return () => {
          mounted.current = false
          if (element.open) element.close()
        }
      }, [])

      const stopWaiting = () => {
        inFlight.current = null
        if (mounted.current) setBusy(null)
      }
      const dispatch = async (kind, line, success) => {
        if (inFlight.current) return
        inFlight.current = kind
        setBusy(kind)
        setFeedback(null)
        try {
          const outcome = await run(line, t)
          if (!mounted.current) return
          if (outcome.error) setFeedback({ error: outcome.error })
          else success(outcome.text)
        } finally { stopWaiting() }
      }
      const invalid = () => setFeedback({ error: t('invalidResponse') })
      const readStatus = () => dispatch('loading', '/hl status json', (text) => {
        const data = parseData(text)
        if (!data?.settings || !MODES.includes(data.settings.mode)) { invalid(); return }
        setStatus(data)
        setRevision((value) => value + 1)
      })
      const save = (patch) => dispatch('working', `/hl-settings ${JSON.stringify(patch)}`, () => {
        setStatus((previous) => ({ ...previous, route: Object.hasOwn(patch, 'model') ? undefined : previous.route,
          settings: { ...previous.settings, ...patch } }))
        setRevision((value) => value + 1)
        setFeedback({ text: t('saved') })
      })
      const readHistory = () => dispatch('working', '/hl history json', (text) => {
        const data = parseData(text)
        if (!Array.isArray(data) || data.some((item) => typeof item?.text !== 'string')) { invalid(); return }
        setFull(data)
      })
      const generate = (line) => dispatch('running', line, (text) => {
        setFeedback({ text: summaryDetails(text) ? t(line.startsWith('/hl regenerate') ? 'generated' : 'done') : text })
      })
      const close = () => { dialog.current?.close(); onClose() }
      const go = (source) => {
        const target = jump(source, close)
        if (!target) setFeedback({ error: t('sourceUnavailable') })
      }
      const loaded = loadedHistory(nodes)
      const known = new Set(loaded.map((item) => item.commandId))
      const history = full ? [...loaded, ...full.filter((item) => !known.has(item.commandId))] : loaded
      const route = status?.route
      const blocked = busy !== null || running > 0
      return h('dialog', { className: 'dshHl_dialog', ref: dialog, 'aria-label': t('title'), onCancel: (event) => {
        event.preventDefault(); close()
      } },
      h('header', { className: 'dshHl_between' }, h('h2', null, t('title')), h(SmallButton, { autoFocus: true, onClick: close }, t('close'))),
      h('section', null, h('div', { className: 'dshHl_controls' },
        h(SmallButton, { disabled: blocked || status?.settings.mode === 'off', onClick: () => generate('/hl') }, t('latest'))),
        h('div', null, h('span', { role: 'status' }, busy ? t(busy) : running ? t('running') : feedback?.text ?? ''),
          busy === 'running' && elapsed ? h('span', { role: 'timer' }, ` ${elapsed}s`) : null),
        h('p', { className: 'dshHl_notes' }, t('plusHint')),
        feedback?.error ? h('p', { className: 'dshHl_error', role: 'alert' }, feedback.error) : null),
      h('section', null, h('div', { className: 'dshHl_between' }, h('h3', null, t('settings')),
        h(SmallButton, { disabled: blocked, onClick: readStatus }, t(status ? 'refresh' : 'readSettings'))),
        h('p', { className: 'dshHl_notes' }, t('recordNote')),
        status ? h('p', { className: 'dshHl_notes' }, `${t('mode')}: ${t(status.settings.mode)} · ${t('route')}: ${route ? `${route.provider}/${route.model}` : t('unknown')}`) : null,
        status ? h(SettingsForm, { key: revision, t, status, busy: blocked, onSave: save }) : null),
      h('section', null, h('div', { className: 'dshHl_between' }, h('h3', null, t('history')),
        h(SmallButton, { disabled: blocked, 'aria-expanded': confirmHistory, onClick: () => setConfirmHistory((value) => !value) }, t('fullHistory'))),
        h('p', { className: 'dshHl_notes' }, t('historyNote')),
        confirmHistory ? h('div', { className: 'dshHl_controls' },
          h(SmallButton, { disabled: blocked, onClick: () => { setConfirmHistory(false); readHistory() } }, t('confirmHistory')),
          h(SmallButton, { onClick: () => setConfirmHistory(false) }, t('cancel'))) : null,
        h(SummaryHistory, { t, entries: history, disabled: blocked || status?.settings.mode === 'off', jump: go, regenerate: generate })))
    }

    function SummaryUtility({ available, t = (key) => EN[key] ?? key, useChat, run, jump }) {
      const [open, setOpen] = useState(false)
      const running = useChat(runningCount)
      const waiting = Boolean(available) && running > 0
      // Pending summary commands are visible from the session header even when
      // the dialog is closed; this is the third real waiting state.
      useEffect(() => {
        if (!waiting) return undefined
        bongoStart()
        return () => { bongoStop() }
      }, [waiting])
      if (!available) return null
      return h(React.Fragment, null, h('style', { 'data-high-level': '' }, CSS),
        h(SmallButton, { className: 'dshHl_button dshHl_utility', title: t('title'), 'aria-haspopup': 'dialog',
          'aria-expanded': open, onClick: () => setOpen(true) }, h(SummaryIcon), t('menu')),
        waiting ? h(BongoBanner, { t }) : null,
        running ? h('span', { className: 'dshHl_shimmer', role: 'status' }, t('running')) : null,
        open ? h(SummaryDialog, { t, running, useChat, run, jump, onClose: () => setOpen(false) }) : null)
    }

    function makeAnchors() {
      const sessions = new Map()
      return {
        track(sessionId, messageId, element) {
          if (!element) return undefined
          const messages = sessions.get(sessionId) ?? new Map()
          sessions.set(sessionId, messages)
          const targets = messages.get(messageId) ?? new Set()
          messages.set(messageId, targets)
          targets.add(element)
          return () => {
            targets.delete(element)
            if (!targets.size) messages.delete(messageId)
            if (!messages.size) sessions.delete(sessionId)
          }
        },
        jump(sessionId, messageId, beforeJump) {
          const targets = sessions.get(sessionId)?.get(messageId)
          const target = targets && [...targets].find((element) => element.isConnected && element.getClientRects().length > 0)
          if (!target) return false
          beforeJump?.()
          target.scrollIntoView({ block: 'center', inline: 'nearest' })
          target.focus({ preventScroll: true })
          return true
        },
      }
    }

    const plugin = {
      inject: ['slots', 'remote', 'remote.commands', 'locale'],
      apply(ctx) {
        const anchors = makeAnchors()
        const jumpFor = (sessionId) => (id, beforeJump) => anchors.jump(sessionId, id, beforeJump)
        const runFor = (sessionId) => (line, t) => execute(ctx, sessionId, line, t)
        ctx.effect(() => ctx.locale.register(NS, { zh: ZH, en: EN }), 'high-level: dictionaries')

        for (const key of ['hl', 'hl-status', 'hl-history', 'hl-settings']) {
          ctx.slots.inject('conversation.chat.commandview', () => ctx.slots.register({
            name: 'conversation.chat.commandview', key, locale: NS,
            inject: (sessionId) => ({ jump: jumpFor(sessionId) }),
          }, HighLevelCard))
        }

        ctx.slots.inject('conversation.chat.assistant-actions', () => ctx.slots.register({
          name: 'conversation.chat.assistant-actions',
          id: 'high-level',
          order: 20,
          locale: NS,
          inject: (sessionId) => ({
            available: !isSubagentSession(ctx, sessionId),
            run: runFor(sessionId),
            track: (id, element) => anchors.track(sessionId, id, element),
          }),
        }, SummaryAction))

        ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
          name: 'conversation.session.header.utilities', id: 'high-level', order: 20, locale: NS,
          inject: (sessionId) => ({ available: !isSubagentSession(ctx, sessionId), run: runFor(sessionId), jump: jumpFor(sessionId) }),
        }, SummaryUtility))
      },
    }

    if (globalThis.__DSH_HIGH_LEVEL_TEST__ === true) plugin.testing = {
      CSS, detailLine, ZH, EN, summaryDetails, sourceCommand, isGeneration, runningCount, loadedHistory, settingsDraft, settingsPatch, makeAnchors,
      bongoBannerRect, bongoAnchorRect,
      bongo: {
        start: bongoStart,
        stop: bongoStop,
        state: () => ({ refs: bongo.refs, timer: bongo.timer, attached: bongo.fish !== null }),
      },
    }

    return plugin
  },
})
