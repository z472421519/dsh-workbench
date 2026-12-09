# dsh-high-level

Append a high-level summary card after an assistant reply you designate, without
rewriting that reply and without adding anything to the agent's context.

This is a DeepSeek Harness port of `pi-high-level`. Its interaction design also
borrows from the maintained [Pi fork](https://github.com/gfgghgftgffg/amox_pi_extensions_lean/tree/main/packages/amox-high-level).
The DSH bundle uses the native command lifecycle rather than Pi's custom Session
entries or terminal UI.

The Host plugin handles `/hl` and model calls; the Web plugin uses DSH's
conversation slots for cards, message actions, and the **Summary** session-header
control. The bundle is developed against DSH `0.2.2-rc.5`.

## Use it

Open **Summary** in the session header for status, settings, and summary history,
or use the summary icon under a finished reply to summarize that exact message.

| Input | What it does |
|---|---|
| `Your question +hl` | Marks that prompt's reply for summary; the marker is removed before the model sees the prompt. |
| `+hl` alone | When idle, summarizes the latest reply. If DSH admits it into the current turn as a follow-up, it toggles that turn's marker; if DSH queues it for the next turn, it is handled when that turn starts. |
| `/hl` | Summarizes the latest reply unless it already has a summary. |
| `/hl <n>` or `/hl #<messageId>` | Selects the n-th most recent reply or a specific message. |
| `/hl regenerate [n or #messageId]` | Makes a new card using the current settings. |
| `/hl status`, `/hl history`, `/hl settings` | Shows summary status, current-session history, or configuration. The corresponding aliases are `/hl-status`, `/hl-history`, and `/hl-settings`. |
| `/hl model <auto\|current\|provider/id>` | Saves a model choice to the bundle's profile configuration. |

Cards survive reloads. They show five lines before expansion, with metadata for
model, source length, and elapsed time. A pending card shows an animated status
and elapsed time. Replies below both brief-reply limits are skipped. History
can scroll to an already loaded source reply without changing the session position,
or regenerate the summary using current settings.

### Automatic modes

`manual` is the default: nothing is summarized unless requested or marked with
`+hl`. `auto` summarizes a completed reply when either automatic threshold is
met; `minChars` and `minLines` check only the corresponding threshold. `off`
disables summary generation. These modes do not change the brief-reply filter.

## Looks

![A high-level summary card under a finished reply: a blue-tinted panel with the detail line "4 lines · 1252 chars" and a collapsed five-line bullet body](docs/preview.webp)

The card is tinted with the harness business blue (`--dsw-alias-state-business-primary`),
mixed 9% into the theme's code-block surface, so it reads as its own panel beside
the transcript without becoming a banner. The fill mixes into a theme surface
token rather than `transparent`, so it stays opaque over anything that scrolls
behind it, and both light and dark palettes derive their own weight from the
same rule. A failed summary drops the tint and keeps the neutral surface, so the
red body stays the only signal.

The tint is one variable, `--dshHl-accent`. Unset, it takes the business accent;
a theme or a host page may define it on any ancestor to recolor the card, and
`--dshHl-surface` / `--dshHl-edge` override the fill and border directly:

```css
/* a stronger blue, scoped to one page or one theme */
.dshHl_card { --dshHl-accent: var(--dsw-static-deepseek-400); }
```

To set it from somewhere other than the page, put the declaration in any
stylesheet that reaches the card — a theme that ships CSS, a profile-level
style, or a second tiny bundle that only injects a `<style>`. The card reads the
variable off its own element, so nothing here needs editing.

The card's labels, metadata, and body use DSH's theme text tokens. Pending
states respect the system's reduced-motion preference.

## Bongo Fish

If the installed `dsh-bongo-fish` widget is running on the page, a summary drives
it. While at least one summary is actually waiting — the message action, the
dialog's generation, or the session header's pending-command count — the bundle
calls `window.dshBongoFish.slap('notify', false)` every 180–300 ms. That is the
widget's public tap-and-release path, so the paw lifts after its `holdMs`
(default 200 ms) instead of staying held down; a longer user-set hold pushes the
rhythm out so the lift stays visible. Overlapping states share one
loop. The bundle brings no cat art, audio, or animation of its own: this is an
integration with an already-installed widget, not Pi's standalone Bongo Cat
animation component. Without the widget, or without a `slap` function, nothing
is scheduled and summary behavior is unchanged.

Each tap is muted only for the synchronous `slap()` call, by setting
`config.sound` to `false` and restoring it immediately afterwards. A longer mute
would silence real keystrokes and could be written into the widget's own saved
settings. The loop stops on success, failure, cancel, dialog close, and
component cleanup. Hiding the tab pauses the timer and becoming visible resumes
it. If the widget is replaced or removed mid-wait, the timer is cleared and the
running summary continues without an error.

The `toggle` claw style is deliberately skipped: its taps have no automatic
release, so a waiting cat would hold its paw down. Summary feedback then falls
back to the card and header indicators.

A fixed status bar also appears directly under the cat — content-sized, centered
on its visible body, clamped inside the viewport, and flipped above only when the
bottom edge would clip it. It shows the localized "summarizing" label and elapsed seconds.
The bar is a `react-dom` portal on `<body>`, so header clipping cannot cut it
off, and it follows the cat while the widget is dragged or the composer is
resized. It exists only while a summary runs and a visible Bongo Fish widget is
present; without the widget, the card's own progress state remains the feedback.

Known side effect: every driven tap calls the widget's real `slap()`, so it
increments the widget's own hit counter and 60-second tap history and notifies
any `onSlap` listeners exactly like a physical key press. The widget's
statistics will therefore include the summary animation. The driver only uses
the public page global: it does not synthesize keyboard events, call the
widget's internal layout/reset helpers, or persist configuration.

## What it costs and what it touches

- Each generated card costs one extra model request. By default the provider
  receives the visible reply text, the relevant user question, and the summary
  instructions. The reply and question are clipped before dispatch. Select an
  explicit cross-provider route only if it is appropriate for the conversation data.
- Summary requests have their own timeout and output cap, separate from the
  conversation model's settings. Automatic mode can incur this cost repeatedly.
- The card is a log-only command result: it never enters the assistant's later
  model context. The original reply remains unchanged.

## Configuration

Use **Summary → Settings → Load settings** for interactive editing. The optional fields below are
stored on the plugin's `high-level` row in the current profile, so changes
apply to all Sessions in that profile:

| Field | Default | Meaning |
|---|---|---|
| `model` | `current` | `auto` prefers a lightweight text model from the same provider and falls back to the current route. Use `provider/id` to select a different provider explicitly. A bare model ID uses the current provider. |
| `mode` | `manual` | `manual`, `auto`, `minChars`, `minLines`, or `off` |
| `autoMinChars` / `autoMinLines` | `1200` / `28` | Automatic thresholds; independent of the brief-reply filter |
| `reasoning` | `default` | Use the route default, `lowest`, or an effort ID advertised by the model. `off` requires explicit route support if the model exposes reasoning levels. |
| `prompt` | *(built-in)* | Up to 8,000 characters. Use `{{question}}` and `{{answer}}` where needed. If neither appears, the question and answer are appended. A blank value restores the built-in prompt. |
| `timeoutMs` | `30000` | Total time budget in milliseconds |
| `maxOutputTokens` | `1200` | Total completion budget, which a reasoning model also spends on hidden thinking |
| `maxInputChars` | `16000` | Reply text sent to the model, clipped in the middle |
| `minReplyChars` | `160` | Below this, a reply counts as already brief |
| `minReplyLines` | `4` | … unless it also has this many non-empty lines |

## Limits

- The card is a command row, not an inline annotation: it sits after the turn
  tail, not glued to the message bubble.
- Summarizing a message from an earlier turn still appends the card at the end
  of the Session, because that is where the log records the command.
- History is scoped to the current DSH Session and its recorded lineage; it does
  not enumerate separate forked Sessions. Load earlier chat messages before
  jumping to a source outside the current view. The current implementation uses
  DSH's synchronous session-log read API (`Session.eventAt`), which is deprecated
  but still available in `0.2.2-rc.5`.
- Reading detailed status or full history through the **Summary** dialog uses logged
  slash commands. Their results can contain the custom template or full summary
  history, even when the chat view shows only an acknowledgment. Do not put
  secrets in the custom template.
- Pi's terminal startup flags, pi-starline pill, and standalone Bongo Cat
  animation component are not part of the DSH bundle. The optional integration
  above only drives an already-installed Bongo Fish widget; without it, the
  **Summary** dialog, bundle settings, and the in-chat progress indicator remain
  the feedback.
