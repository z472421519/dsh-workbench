/**
 * Stylesheet tests for `dsh-agent-board`.
 *
 * The rules under test cannot be verified visually from here — no renderer is
 * started — so this file asserts the stylesheet *text*: that the five classes
 * the board's markup depends on exist, that the ones that prevent layout
 * breakage carry their required declarations, and that every color resolves
 * through a theme token rather than a baked-in palette step where one exists.
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const CLIENT_PATH = fileURLToPath(new URL('../dsh-agent-board/client.js', import.meta.url))
const source = readFileSync(CLIENT_PATH, 'utf8')

/**
 * Load the bundle and return its plugin + stylesheet.
 *
 * Same capture stub as the sectioning tests: `window.__ModuleLoader__.load`
 * records the registration, the factory is called with a React stand-in, and
 * the test seam exposes `CSS`.
 * @returns the plugin object and the stylesheet text.
 */
function loadBoard() {
  const registered = []
  const window = { __ModuleLoader__: { load(registration) { registered.push(registration) } } }
  globalThis.window = window
  globalThis.__DSH_AGENT_BOARD_TEST__ = true
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    useState: (initial) => [initial, () => undefined],
    useMemo: (factory) => factory(),
    useEffect: () => undefined,
  }
  try {
    // eslint-disable-next-line no-new-func
    new Function('window', 'module', 'exports', source)(window, { exports: {} }, {})
    const plugin = registered[0].factory((name) => {
      if (name === 'react') return react
      throw new Error(`unexpected bare import: ${name}`)
    })
    return { plugin, css: plugin.testing.CSS }
  } finally {
    globalThis.__DSH_AGENT_BOARD_TEST__ = false
  }
}

const { css } = loadBoard()

/**
 * The declaration block of one class rule.
 * @param selector - class name without the leading dot, e.g. `dshAb_name`.
 * @returns the text between that selector's braces.
 */
function ruleOf(selector) {
  const match = css.match(new RegExp(`\\.${selector}\\{([^}]*)\\}`))
  assert.ok(match !== null, `missing rule .${selector}`)
  return match[1]
}

// ---------------------------------------------------------------------------
// The classes the markup emits must all be styled.
// ---------------------------------------------------------------------------

test('the stylesheet defines every class the board renders', () => {
  for (const selector of [
    'dshAb_root', 'dshAb_scroll', 'dshAb_section', 'dshAb_head', 'dshAb_chevron',
    'dshAb_headCount', 'dshAb_row', 'dshAb_glyph', 'dshAb_name', 'dshAb_time',
    'dshAb_empty', 'dshAb_rail', 'dshAb_railDot',
  ]) {
    assert.match(css, new RegExp(`\\.${selector}\\{`), `missing .${selector}`)
  }
})

test('every class the component emits has a matching rule', () => {
  // Guards against a rule being dropped in a later edit: pull the class names
  // out of the rendered tree and require a rule for each of them.
  const emitted = new Set()
  for (const match of source.matchAll(/className: '([^']+)'/g)) {
    for (const name of match[1].split(/\s+/)) if (name !== '') emitted.add(name)
  }
  assert.ok(emitted.has('dshAb_name'), 'the row still emits a title span')
  for (const name of emitted) {
    assert.match(css, new RegExp(`\\.${name}\\{`), `rendered class .${name} has no rule`)
  }
})

// ---------------------------------------------------------------------------
// The declarations that stop the row from breaking.
// ---------------------------------------------------------------------------

test('.dshAb_name shrinks and ellipsises instead of widening the row', () => {
  const body = ruleOf('dshAb_name')
  assert.match(body, /flex:1 1 auto/, 'the title must be the flexible part')
  assert.match(body, /min-width:0/, 'a flex item needs min-width:0 to shrink below content')
  assert.match(body, /overflow:hidden/)
  assert.match(body, /text-overflow:ellipsis/)
  assert.match(body, /white-space:nowrap/)
})

test('.dshAb_time is fixed-width and tabular', () => {
  const body = ruleOf('dshAb_time')
  assert.match(body, /flex:none/, 'the age must not shrink or grow')
  assert.match(body, /font-variant-numeric:tabular-nums/, 'ages must align in a column')
  assert.match(body, /color:var\(--dsw-alias-label-/, 'the age uses a theme label step')
})

test('.dshAb_empty has padding and a tertiary label color', () => {
  const body = ruleOf('dshAb_empty')
  assert.match(body, /padding:/)
  assert.match(body, /color:var\(--dsw-alias-label-tertiary\)/)
})

test('.dshAb_rail and .dshAb_railDot give the collapsed marker a real box', () => {
  const rail = ruleOf('dshAb_rail')
  assert.match(rail, /display:flex/)
  const dot = ruleOf('dshAb_railDot')
  // A dot with no width/height paints nothing at all, which is how the
  // collapsed rail silently disappeared.
  const width = dot.match(/width:(\d+)px/)
  const height = dot.match(/height:(\d+)px/)
  assert.ok(width !== null, '.dshAb_railDot needs an explicit width')
  assert.ok(height !== null, '.dshAb_railDot needs an explicit height')
  assert.ok(Number(width[1]) >= 6 && Number(width[1]) <= 12, `dot width ${width[1]}px is out of range`)
  assert.ok(Number(height[1]) >= 6 && Number(height[1]) <= 12, `dot height ${height[1]}px is out of range`)
})

// ---------------------------------------------------------------------------
// Theme tokens only.
// ---------------------------------------------------------------------------

test('the stylesheet uses no static palette steps', () => {
  // Static steps pin one theme; aliases follow light/dark and brand overrides.
  assert.ok(!css.includes('--dsw-static-'), 'CSS must not name a --dsw-static-* step')
  assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(css), 'CSS must not contain a literal hex color')
  assert.ok(!/\brgba?\(/.test(css), 'CSS must not contain a literal rgb()/rgba() color')
})

test('every color declaration in the stylesheet resolves through a token', () => {
  for (const match of css.matchAll(/(?:^|[;{])(?:background|color|border-color):([^;}]*)/g)) {
    const value = match[1].trim()
    assert.ok(
      value.startsWith('var(--') || value === 'transparent' || value === 'currentColor',
      `unexpected color value: ${value}`,
    )
  }
})

// ---------------------------------------------------------------------------
// Row styling: the leading state rail is the one trait carried over from the
// workmux reference. Everything else stays the host's own compact list look —
// no dark strip, no hairline grid, no oversized type, and no agent tag column.
// These assert rules, not pixels; nothing here starts a renderer.
// ---------------------------------------------------------------------------

test('.dshAb_row::after is the state rail and the only emphasis', () => {
  const body = ruleOf('dshAb_row::after')
  const width = body.match(/width:(\d+(?:\.\d+)?)px/)
  assert.ok(width !== null, 'the rail needs an explicit width')
  assert.ok(Number(width[1]) >= 2 && Number(width[1]) <= 4, `rail width ${width[1]}px is outside 2-4px`)
  assert.match(body, /left:0/, 'the rail sits flush against the leading edge')
  assert.match(body, /background:var\(--dshAb-tint\)/, 'the rail carries the per-state color')
})

test('the row keeps the host list look rather than the reference strip', () => {
  const body = ruleOf('dshAb_row')
  assert.match(body, /background:transparent/, 'no dark strip fill of its own')
  assert.doesNotMatch(body, /border-bottom/, 'no hairline grid between rows')
  assert.match(body, /border-radius:var\(--dsw-radius-sm\)/, 'host row radius, not a near-square corner')
  const minHeight = body.match(/min-height:(\d+)px/)
  assert.ok(minHeight !== null, 'the row needs a min-height')
  assert.ok(Number(minHeight[1]) <= 36, `row height ${minHeight[1]}px is larger than a compact list row`)
})

test('row emphasis still rides an overlay, not the fill', () => {
  const body = ruleOf('dshAb_row::before')
  assert.match(body, /background:var\(--dsw-alias-interactive-bg-hover\)/)
  assert.match(body, /opacity:0/, 'the overlay is hidden until hover or current')
})

test('the glyph and title stay at list scale', () => {
  const glyph = ruleOf('dshAb_glyph')
  const width = glyph.match(/width:(\d+)px/)
  assert.ok(width !== null, 'the glyph needs an explicit box')
  assert.ok(Number(width[1]) <= 16, `glyph width ${width[1]}px is larger than list scale`)
  const name = ruleOf('dshAb_name')
  assert.doesNotMatch(name, /font-size:1[5-9]px/, 'the title must not be enlarged past list scale')
})

test('there is no agent tag column', () => {
  // The reference's "CX" is workmux's agent type; DSH projects no such field
  // onto a Session row, so inventing a tag (from state or cwd) is out of scope.
  assert.ok(!source.includes('dshAb_tag'), 'no tag class')
  assert.ok(!source.includes('tagOf'), 'no tag derivation')
  assert.ok(!/\.dshAb_tag\{/.test(css), 'no tag rule')
})

test('the state rail and icon keep using the live COLORS mapping', () => {
  assert.match(source, /'--dshAb-tint': COLORS\[row\.state\] \?\? COLORS\.idle/)
  const glyph = source.slice(source.indexOf('function Glyph'))
  assert.match(glyph, /color: COLORS\[state\] \?\? COLORS\.idle/, 'the glyph keeps its state color')
})

test('the reduced-motion rule still covers the pulse and the chevron', () => {
  // The block holds two rules, so match to the end of the block rather than to
  // the first closing brace.
  const reduced = css.match(/@media \(prefers-reduced-motion:reduce\)\{.*?\}\}/)
  assert.ok(reduced !== null, 'the reduced-motion block must survive')
  assert.match(reduced[0], /\.dshAb_pulse\{animation:none\}/, 'the pulse is disabled under reduced motion')
  assert.match(reduced[0], /\.dshAb_chevron\{transition:none\}/)
})

test('the collapsed rail is not widened by the row restyle', () => {
  // The rail renders dots, never rows; the row's 48px height must not leak into
  // the 56px collapsed column.
  const rail = ruleOf('dshAb_rail')
  assert.match(rail, /flex-direction:column/)
  assert.match(rail, /padding:10px 0/)
})

test('the sleep threshold constant and section list are untouched by the restyle', () => {
  assert.match(source, /SLEEP_AFTER_MS = 12 \* 60 \* 60 \* 1000/)
  assert.match(source, /const SECTIONS = \['attention', 'running', 'recent', 'sleeping'\]/)
})

test('the board keeps its 12-hour sleep threshold and its four sections', () => {
  assert.match(source, /SLEEP_AFTER_MS = 12 \* 60 \* 60 \* 1000/)
  assert.match(source, /const SECTIONS = \['attention', 'running', 'recent', 'sleeping'\]/)
})

test('Nerd Font glyphs are single code points, not a plane-15 char plus a digit', () => {
  // `'\uF0134'` is U+F013 followed by the character "4"; the braced form is the
  // only correct spelling for these Private Use Area code points.
  const table = source.match(/const GLYPHS = \{([\s\S]*?)\n    \}/)
  assert.ok(table !== null, 'the glyph table must exist')
  const expected = { attention: 0xF075, done: 0xF0134, sleeping: 0xF04B2 }
  for (const [state, code] of Object.entries(expected)) {
    const line = table[1].split('\n').find((entry) => entry.includes(`${state}:`))
    assert.ok(line !== undefined, `missing glyph for ${state}`)
    assert.match(line, /\\u\{[0-9A-F]{4,5}\}/, `${state} must use the braced form`)
  }
})

test('state colors follow workmux: waiting is violet, done is green', () => {
  // workmux sidebar: waiting -> palette.accent (magenta), done -> palette.success (green).
  const colors = source.match(/const COLORS = \{([\s\S]*?)\n    \}/)
  assert.ok(colors !== null, 'the color table must exist')
  const body = colors[1]
  const attention = body.match(/attention:\s*'([^']+)'/)
  const done = body.match(/done:\s*'([^']+)'/)
  assert.ok(attention !== null && done !== null)
  assert.match(attention[1], /violet|magenta/i, 'needs-you is the violet/magenta state')
  assert.match(done[1], /success/i, 'done is the green success state')
})

test('icons load through FontFace local() and never rely on a canvas probe', () => {
  // A canvas measureText probe reads the fallback font, so it reports a width
  // for both the icon code point and a known-missing one and can never tell
  // them apart. FontFace.load() rejects when no local face exists instead.
  // Strip comments first: the rationale for dropping the probe mentions it.
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  assert.ok(!code.includes('measureText'), 'no canvas measurement in code')
  assert.ok(!code.includes('hasNerdFont'), 'no boolean cache from a probe')
  assert.match(source, /new FontFaceClass\(ICON_FAMILY, sources\)/)
  assert.match(source, /local\("/, 'sources are local() references')
  assert.ok(!/url\(["']?[^)]*\.(woff2?|ttf|otf)/.test(source), 'no bundled/remote font file')

  // The family is claimed on the glyph only after the face loaded.
  const glyph = source.slice(source.indexOf('function Glyph'))
  assert.match(glyph, /iconFace === true \? \{ fontFamily:/)
  assert.match(glyph, /iconFace === true\) \{\n\s+const glyph = GLYPHS\[state\]/, 'PUA glyphs require a loaded face')
})

test('the local face list matches families that actually exist on macOS', () => {
  for (const family of ['MesloLGL Nerd Font', 'MesloLGLDZ Nerd Font', '0xProto Nerd Font']) {
    assert.ok(source.includes(`'${family}'`), `missing known family ${family}`)
  }
})

// ---------------------------------------------------------------------------
// The add-workspace strip.
// ---------------------------------------------------------------------------

test('.dshAb_scroll inherits the leftover height instead of claiming all of it', () => {
  // The board now stacks a header above the list. `height:100%` under a flex
  // column would claim the full container and push the last rows past the
  // bottom clip, so the region has to take the remainder (flex:1 1 auto with
  // min-height:0) exactly as before the header existed.
  const body = ruleOf('dshAb_scroll')
  assert.doesNotMatch(body, /height:100%/, 'the list must not claim the whole column')
  assert.match(body, /flex:1 1 auto/, 'the list takes the space the header leaves')
  assert.match(body, /min-height:0/, 'a flex child needs min-height:0 to scroll instead of overflowing')
  assert.match(body, /overflow-y:auto/)
})

test('.dshAb_add is a real control with a title and a focus ring', () => {
  const body = ruleOf('dshAb_add')
  const width = body.match(/width:(\d+)px/)
  const height = body.match(/height:(\d+)px/)
  assert.ok(width !== null && height !== null, 'the button needs an explicit box')
  assert.ok(Number(width[1]) >= 20 && Number(width[1]) <= 28, `add button width ${width[1]}px is off list scale`)
  assert.match(css, /\.dshAb_add:focus-visible\{/, 'a keyboard reader can see the focus')
  assert.match(css, /\.dshAb_add\[disabled\]/, 'the busy state must be visibly disabled')
})

test('the add button is hidden, not dead, without a picking affordance', () => {
  // The shipped browser hid its ＋ when no directory-flow occupant was
  // composed; the board keeps that contract. It gates on the picker Factory,
  // because that Factory (not a direct `pickDirectory()` call) is what covers
  // both the native and the browse backend.
  assert.match(source, /const addAvailable = renderFactorySlot !== undefined/,
    'the control is gated on the picker Factory being renderable')
  assert.match(source, /const addButton = addAvailable/, 'and hidden when it is not')
})

test('the stylesheet is emitted on both the wide and the rail branch', () => {
  // The rail branch returns its own tree. It used to return before the
  // `<style>` element, so a folded sidebar painted UA-default controls.
  const styles = [...source.matchAll(/'data-agent-board'/g)]
  assert.equal(styles.length, 2, 'one stylesheet element per branch')
})

test('.dshAb_add survives the collapsed rail at list scale', () => {
  // The rail is 56px wide; a control wider than that would overflow it, and the
  // add button is the one interactive element the rail carries besides the dots.
  const body = ruleOf('dshAb_add')
  const width = body.match(/width:(\d+)px/)
  assert.ok(width !== null, 'the rail button needs an explicit box')
  assert.ok(Number(width[1]) <= 40, `add button width ${width[1]}px overflows the 56px rail`)
  assert.match(body, /border-radius:var\(--dsw-radius-/, 'the control follows the host radius')
})
