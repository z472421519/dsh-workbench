/**
 * Runtime-driving tests for the Bongo Fish integration in `dsh-high-level`.
 *
 * No browser is started. `client.js` is evaluated with a window stub, a fake
 * document, and controllable timers, then the driver is exercised through the
 * same page global the installed widget exposes. The widget itself is never
 * loaded or modified.
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const CLIENT_PATH = fileURLToPath(new URL('../dsh-high-level/client.js', import.meta.url))
const source = readFileSync(CLIENT_PATH, 'utf8')

/**
 * Load the browser half with fake timers and visibility, and expose its driver.
 * @returns the driver plus the page stubs the tests need.
 */
function setup() {
  const timers = new Map()
  const listeners = new Map()
  let nextTimer = 0
  const document = {
    visibilityState: 'visible',
    addEventListener(type, handler) {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type).add(handler)
    },
    removeEventListener(type, handler) {
      listeners.get(type)?.delete(handler)
    },
    getElementById(id) {
      return widgets.get(id) ?? null
    },
  }
  const widgets = new Map()
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    useState: (initial) => [initial, () => undefined],
    useEffect: () => undefined,
    useRef: (initial) => ({ current: initial }),
    Fragment: 'fragment',
  }
  let plugin
  const window = {
    __ModuleLoader__: {
      load({ factory }) { plugin = factory((name) => {
        if (name === 'react') return react
        throw new Error(`unexpected bare import: ${name}`)
      }) },
    },
  }
  const realSeam = globalThis.__DSH_HIGH_LEVEL_TEST__
  globalThis.__DSH_HIGH_LEVEL_TEST__ = true
  try {
    // eslint-disable-next-line no-new-func
    new Function('window', 'module', 'exports', 'setTimeout', 'clearTimeout', 'document', source)(
      window,
      { exports: {} },
      {},
      (fn, delay) => {
        const id = ++nextTimer
        timers.set(id, { fn, delay })
        return id
      },
      (id) => { timers.delete(id) },
      document,
    )
  } finally {
    globalThis.__DSH_HIGH_LEVEL_TEST__ = realSeam
  }

  /**
   * Install a minimal stand-in for the page global the real widget publishes.
   * @param slap - the fake slap implementation.
   * @param config - extra config fields, such as `clawMode`.
   * @returns the config and slap the driver should use.
   */
  function install(slap = () => undefined, config = { sound: true }) {
    window.dshBongoFish = { config, slap }
    return { config, slap }
  }

  /** Deliver a page event to every registered listener. */
  function fire(type) {
    for (const handler of [...(listeners.get(type) ?? [])]) handler()
  }

  return {
    bongo: plugin.testing.bongo,
    bannerRect: plugin.testing.bongoBannerRect,
    anchorRect: plugin.testing.bongoAnchorRect,
    window,
    document,
    timers,
    install,
    fire,
    setWidget: (id, element) => { widgets.set(id, element) },
    listenerCount: (type) => listeners.get(type)?.size ?? 0,
  }
}

/**
 * Run the one scheduled tap and return the delay it was scheduled with.
 * @param timers - the fake timer map from setup().
 * @returns the delay in milliseconds.
 */
function fireNext(timers) {
  const entries = [...timers.entries()]
  assert.equal(entries.length, 1, 'expected exactly one pending tap')
  const [id, entry] = entries[0]
  timers.delete(id)
  entry.fn()
  return entry.delay
}

test('an absent widget is a silent no-op with no timer or visibility listener', () => {
  const { bongo, timers, listenerCount } = setup()
  assert.doesNotThrow(() => bongo.start())
  assert.equal(timers.size, 0)
  assert.equal(listenerCount('visibilitychange'), 0)
  assert.doesNotThrow(() => bongo.stop())
  assert.deepEqual(bongo.state(), { refs: 0, timer: null, attached: false })
})

test('the first start taps within the configured rhythm using the releasing notify path', () => {
  const { bongo, timers, install } = setup()
  const seen = []
  const fish = install((...args) => { seen.push({ args, sound: fish.config.sound }) })
  bongo.start()
  assert.equal(timers.size, 1, 'the first tap is scheduled on start')
  const delays = [fireNext(timers), fireNext(timers)]
  assert.deepEqual(seen.map(({ args }) => args), [['notify', false], ['notify', false]])
  // `notify` lifts the paw after holdMs; the keyboard-only `press` path would
  // leave it held down because no matching keyup is ever sent.
  for (const { sound } of seen) assert.equal(sound, false, 'each tap is muted while it plays')
  assert.equal(fish.config.sound, true, 'sound is restored between taps for real keystrokes')
  for (const delay of delays) assert.ok(delay >= 180 && delay <= 300, `delay ${delay} outside 180-300ms`)
  bongo.stop()
  assert.equal(fish.config.sound, true)
  assert.equal(timers.size, 0)
})

test('a long user hold pushes the rhythm past the lift timer', () => {
  const { bongo, timers, install } = setup()
  install(() => undefined, { sound: true, holdMs: 400 })
  bongo.start()
  const delay = fireNext(timers)
  assert.ok(delay >= 460, `delay ${delay} leaves no visible lift before the next tap`)
  bongo.stop()
})

test('overlapping starts share one loop and one stop leaves it tapping', () => {
  const { bongo, timers, install } = setup()
  const taps = []
  const fish = install((...args) => taps.push(args))
  bongo.start()
  bongo.start()
  assert.equal(timers.size, 1, 'the second state joins the first timer')
  fireNext(timers)
  bongo.stop()
  assert.equal(fish.config.sound, true)
  assert.equal(timers.size, 1, 'one waiter remains, so tapping continues')
  fireNext(timers)
  assert.equal(taps.length, 2)
  bongo.stop()
  assert.equal(timers.size, 0)
  assert.equal(bongo.state().refs, 0)
})

test('the last stop clears the loop and a stale timer never taps again', () => {
  const { bongo, timers, install } = setup()
  const taps = []
  const fish = install((...args) => taps.push(args))
  bongo.start()
  const stale = [...timers.values()][0].fn
  bongo.stop()
  assert.equal(fish.config.sound, true)
  assert.equal(timers.size, 0)
  assert.doesNotThrow(stale)
  assert.equal(taps.length, 0)
  assert.doesNotThrow(() => bongo.stop(), 'an unmatched stop is harmless')
})

test('a throwing slap is swallowed, restores sound, and keeps its schedule', () => {
  const { bongo, timers, install } = setup()
  let calls = 0
  const fish = install(() => { calls += 1; throw new Error('detached') })
  bongo.start()
  assert.doesNotThrow(() => fireNext(timers))
  assert.equal(calls, 1)
  assert.equal(fish.config.sound, true, 'the tap restores sound even when it fails')
  assert.equal(timers.size, 1, 'a broken tap does not end the wait')
  assert.doesNotThrow(() => bongo.stop())
})

test('toggle claw mode is left alone because its taps never release', () => {
  const { bongo, timers, install, listenerCount } = setup()
  const taps = []
  install((...args) => taps.push(args), { sound: true, clawMode: 'toggle' })
  bongo.start()
  assert.equal(timers.size, 0, 'no tap loop for a style that would hold the paw down')
  assert.equal(listenerCount('visibilitychange'), 0)
  bongo.stop()
  assert.equal(taps.length, 0)
})

test('hiding the page pauses taps and showing it resumes them', () => {
  const { bongo, timers, install, document, fire, listenerCount } = setup()
  const taps = []
  const fish = install((...args) => taps.push(args))
  bongo.start()
  assert.equal(listenerCount('visibilitychange'), 1)
  document.visibilityState = 'hidden'
  fire('visibilitychange')
  assert.equal(timers.size, 0, 'a hidden page schedules no tap')
  assert.equal(fish.config.sound, true)
  document.visibilityState = 'visible'
  fire('visibilitychange')
  assert.equal(timers.size, 1)
  fireNext(timers)
  assert.equal(taps.length, 1)
  bongo.stop()
  assert.equal(listenerCount('visibilitychange'), 0, 'the listener is removed with the wait')
  assert.equal(fish.config.sound, true)
})

test('starting while hidden defers the first tap until the page is visible', () => {
  const { bongo, timers, install, document, fire } = setup()
  const taps = []
  install((...args) => taps.push(args))
  document.visibilityState = 'hidden'
  bongo.start()
  assert.equal(timers.size, 0)
  document.visibilityState = 'visible'
  fire('visibilitychange')
  assert.equal(timers.size, 1)
  fireNext(timers)
  assert.equal(taps.length, 1)
  bongo.stop()
})

test('a widget replaced mid-wait is adopted without touching the old config', () => {
  const { bongo, timers, install } = setup()
  const first = install(() => undefined)
  bongo.start()
  const secondTaps = []
  const second = install((...args) => secondTaps.push(args))
  fireNext(timers)
  assert.equal(first.config.sound, true, 'the detached widget was never muted across ticks')
  assert.equal(second.config.sound, true)
  assert.equal(secondTaps.length, 1)
  bongo.stop()
  assert.equal(second.config.sound, true)
})

test('a widget removed mid-wait stops the loop without throwing', () => {
  const { bongo, timers, install, window } = setup()
  const fish = install(() => undefined)
  bongo.start()
  window.dshBongoFish = undefined
  assert.doesNotThrow(() => fireNext(timers))
  assert.equal(fish.config.sound, true)
  assert.equal(timers.size, 0)
  assert.doesNotThrow(() => bongo.stop())
  assert.equal(bongo.state().refs, 0)
})

// ---------------------------------------------------------------------------
// Waiting banner placement
// ---------------------------------------------------------------------------

const BOX = (left, top, width, height) => ({
  left, top, width, height, bottom: top + height, right: left + width,
})

test('the banner sits centered under the cat when there is room below', () => {
  const { bannerRect } = setup()
  assert.deepEqual(
    bannerRect(BOX(100, 100, 80, 50), { width: 1200, height: 800 }, 120),
    { left: 80, top: 156, width: 120, height: 26 },
  )
})

test('a cat near the bottom flips the banner above instead of clipping it', () => {
  const { bannerRect } = setup()
  const placed = bannerRect(BOX(100, 740, 80, 40), { width: 1200, height: 800 }, 120)
  assert.equal(placed.top, 740 - 26 - 6)
})

test('the banner stays inside the viewport at the right edge', () => {
  const { bannerRect } = setup()
  const placed = bannerRect(BOX(1150, 300, 80, 40), { width: 1200, height: 800 }, 120)
  assert.equal(placed.left, 1200 - 120 - 8)
})

test('no cat or no measured viewport places nothing', () => {
  const { bannerRect } = setup()
  assert.equal(bannerRect(null, { width: 1200, height: 800 }), null)
  assert.equal(bannerRect(BOX(0, 0, 0, 0), { width: 1200, height: 800 }), null)
  assert.equal(bannerRect(BOX(10, 10, 40, 40), { width: 0, height: 800 }), null)
})

test('the cat anchor prefers the visible hitbox over the padded root', () => {
  const { anchorRect, setWidget } = setup()
  const hitbox = { getBoundingClientRect: () => BOX(12, 22, 36, 36) }
  setWidget('dsh-bongo-fish', {
    getBoundingClientRect: () => BOX(0, 0, 200, 200),
    querySelector: (selector) => (selector === '.dsbf-hitbox' ? hitbox : null),
  })
  assert.deepEqual(anchorRect(), { left: 12, top: 22, bottom: 58, width: 36, height: 36 })
})

test('a missing or hidden root anchors nothing', () => {
  const { anchorRect, setWidget } = setup()
  assert.equal(anchorRect(), null)
  setWidget('dsh-bongo-fish', null)
  assert.equal(anchorRect(), null)
})
