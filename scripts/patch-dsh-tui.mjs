#!/usr/bin/env node
/**
 * Apply the dsh-pi brand to an installed dsh-TUI package.
 *
 * dsh-TUI exposes themes and panels, but its launchpad wordmark, splash words,
 * mascot art and bottom version label are compiled into the package. This
 * script adds a `pi` brand to the installed 0.20.x files:
 *
 *   - PI / AGENT splash words and a Pi tagline;
 *   - a Pi block-art mascot instead of the whale / girl portraits;
 *   - `✦ dsh-pi` header and `dsh-pi v…` bottom label;
 *   - the `pi` / `pi-paper` brand theme pair and brand setting option.
 *
 * It is idempotent and version-guarded: a different dsh-TUI version is left
 * untouched, and the launcher still starts. Run it after a dsh-TUI update.
 *
 * Usage: node scripts/patch-dsh-tui.mjs [dsh-tui-package-dir]
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const args = process.argv.slice(2)
const checkOnly = args.includes('--check')
const quiet = args.includes('--quiet')
const positional = args.find(arg => !arg.startsWith('--'))
const packageDir = positional ?? process.env.DSH_PI_TUI_DIR ?? join(
  process.env.DSH_HOME ?? join(homedir(), '.dsh'),
  'profiles',
  'dsh-pi',
  'node_modules',
  '@deepseek-harness-tui',
  'dsh-tui',
)

if (!existsSync(join(packageDir, 'package.json'))) {
  process.stderr.write(`dsh-pi: dsh-TUI is not installed at ${packageDir}; skipping brand patch\n`)
  process.exit(0)
}

/** dsh-pi's own version, used as the generated header fallback. */
const piVersion = (() => {
  try {
    return JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version ?? '0.0.0'
  } catch {
    return '0.0.0'
  }
})()

const pkg = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8'))
if (typeof pkg.version !== 'string' || !pkg.version.startsWith('0.20.')) {
  process.stderr.write(`dsh-pi: unsupported dsh-TUI ${String(pkg.version)}; expected 0.20.x, skipping brand patch\n`)
  process.exit(0)
}

// Stage every edit first: a missing target on a future 0.20.x release must not
// leave the TUI half-patched (for example a PiArt import without PiArt.js).
const pending = new Map()
const read = file => pending.get(file) ?? readFileSync(join(packageDir, file), 'utf8')
const stage = (file, text) => pending.set(file, text)
const replace = (file, from, to) => {
  const source = read(file)
  if (source.includes(to)) return false
  if (!source.includes(from)) {
    throw new Error(`dsh-pi brand patch: target not found in ${file}: ${from.slice(0, 80)}`)
  }
  stage(file, source.split(from).join(to))
  return true
}
const stageGenerated = (file, text) => {
  if (existsSync(join(packageDir, file)) && read(file) === text) return false
  stage(file, text)
  return true
}
const PI_EXPAND_ICON = String.raw`children: "\u26F6"`
const PI_EXPAND_HIDDEN = String.raw`children: getActiveBrand() === 'pi' ? '' : "\u26F6"`

let changed = 0
try {
  changed += Number(replace('lib/types/branding.js',
    "export const BRAND_SETTING_VALUES = ['auto', 'deepseek', 'claude', 'codex'];",
    "export const BRAND_SETTING_VALUES = ['auto', 'deepseek', 'claude', 'codex', 'pi'];"))
  changed += Number(replace('lib/types/branding.js',
    "if (forced === 'claude' || forced === 'deepseek' || forced === 'codex')",
    "if (forced === 'claude' || forced === 'deepseek' || forced === 'codex' || forced === 'pi')"))
  // Make the dsh-pi profile brand itself by default, even when launched as
  // `dsh --profile dsh-pi` without the launcher's env vars. The DSH backend is
  // the Pi surface; Claude/Codex backends keep their own brands.
  changed += Number(replace('lib/types/branding.js',
    "    return backendId === 'claude' ? 'claude' : backendId === 'codex' ? 'codex' : 'deepseek';",
    "    return backendId === 'claude' ? 'claude' : backendId === 'codex' ? 'codex' : 'pi';"))
  changed += Number(replace('lib/types/branding.js',
    "if (setting === 'claude' || setting === 'deepseek' || setting === 'codex')",
    "if (setting === 'claude' || setting === 'deepseek' || setting === 'codex' || setting === 'pi')"))
  changed += Number(replace('lib/types/branding.js',
    "    codex: Object.freeze({ top: 'CODEX', bottom: 'HARNESS', plain: 'Codex' }),\n});",
    "    codex: Object.freeze({ top: 'CODEX', bottom: 'HARNESS', plain: 'Codex' }),\n    pi: Object.freeze({ top: 'PI', bottom: 'AGENT', plain: 'Pi Agent' }),\n});"))
  changed += Number(replace('lib/types/branding.js',
    "    codex: CODEX_BRAND_THEMES,\n});",
    "    codex: CODEX_BRAND_THEMES,\n    pi: Object.freeze({ dark: 'pi', light: 'pi-paper' }),\n});"))
  changed += Number(replace('lib/types/branding.js',
    "    claude: Object.freeze({ zh: '创造精彩，守护关键。', en: \"Create what's exciting.\\nMaintain what's essential.\" }),\n});",
    "    claude: Object.freeze({ zh: '创造精彩，守护关键。', en: \"Create what's exciting.\\nMaintain what's essential.\" }),\n    pi: Object.freeze({ zh: '你的 agent，你的终端。', en: 'Your agent, your terminal.' }),\n});"))
  changed += Number(replace('lib/types/branding.js',
    "    { value: 'codex', label: 'Codex (lavender)', descriptions: { zh: 'Codex（薰衣草紫）' } },\n];",
    "    { value: 'codex', label: 'Codex (lavender)', descriptions: { zh: 'Codex（薰衣草紫）' } },\n    { value: 'pi', label: 'Pi (orange)', descriptions: { zh: 'Pi（橙）' } },\n];"))

  changed += Number(replace('lib/types/components/shimmer.js',
    "export const LAVENDER_PAPER_FLASH = { r: 122, g: 106, b: 214 }; // #7A6AD6 浅底高光",
    "export const LAVENDER_PAPER_FLASH = { r: 122, g: 106, b: 214 }; // #7A6AD6 浅底高光\n/** Pi 品牌橙阶（omp orange）：深底亮橙→琥珀→暖白；浅底深造橙→正橙。 */\nexport const PI_ORANGE = { r: 254, g: 188, b: 56 }; // #FEBC38\nexport const PI_BRIGHT = { r: 255, g: 210, b: 122 }; // #FFD27A\nexport const PI_PALE = { r: 255, g: 230, b: 180 }; // #FFE6B4\nexport const PI_FLASH = { r: 255, g: 240, b: 210 }; // #FFF0D2\nexport const PI_PAPER = { r: 180, g: 83, b: 9 }; // #B45309\nexport const PI_PAPER_LIGHT = { r: 217, g: 119, b: 6 }; // #D97706\nexport const PI_PAPER_FLASH = { r: 217, g: 119, b: 6 }; // #D97706"))

  // dsh-TUI's base splash fonts never had T (and the bold family had no G):
  // the stock DEEPSEEK/HARNESS words do not use them, but Pi's AGENT does.
  changed += Number(replace('lib/types/components/splashFonts.js',
    "    I: ['▀▀██▀▀', '··██··', '··██··', '··██··', '▄▄██▄▄'],",
    "    G: ['██▀▀▀▀', '██····', '██·▀▀▀', '██··██', '██▄▄▀▀'],\n    T: ['██████', '··██··', '··██··', '··██··', '··██··'],\n    I: ['▀▀██▀▀', '··██··', '··██··', '··██··', '▄▄██▄▄'],"))
  changed += Number(replace('lib/types/components/splashFonts.js',
    "    I: ['▀▀█▀▀', '··█··', '··█··', '··█··', '▄▄█▄▄'],",
    "    G: ['█▀▀▀▄', '█····', '█·▀▀█', '█···█', '█▄▄▄▀'],\n    T: ['█▀▀▀█', '··█··', '··█··', '··█··', '··█··'],\n    I: ['▀▀█▀▀', '··█··', '··█··', '··█··', '▄▄█▄▄'],"))
  changed += Number(replace('lib/types/components/splashFonts.js',
    "    I: ['█████', '··█··', '··█··', '··█··', '█████'],",
    "    G: ['████·', '█····', '█··██', '█···█', '████·'],\n    T: ['█████', '··█··', '··█··', '··█··', '··█··'],\n    I: ['█████', '··█··', '··█··', '··█··', '█████'],"))
  changed += Number(replace('lib/types/components/splashFonts.js',
    "    I: ['···██╗····', '···██║····', '···██║····', '···██║····', '···╚═╝····'],",
    "    G: ['·██████╗··', '██╔════╝··', '██║··███╗·', '╚██████╔╝·', '·╚═════╝··'],\n    T: ['████████╗·', '╚══██╔══╝·', '···██║····', '···██║····', '···╚═╝····'],\n    I: ['···██╗····', '···██║····', '···██║····', '···██║····', '···╚═╝····'],"))

  changed += Number(replace('lib/types/components/LogoV2.js',
    "import { ClaudeGirlArt } from './ClaudeGirl.js';",
    "import { ClaudeGirlArt } from './ClaudeGirl.js';\nimport { PiArt } from './PiArt.js';"))
  changed += Number(replace('lib/types/components/LogoV2.js',
    ", PALE, sweep } from './shimmer.js';",
    ", PALE, PI_BRIGHT, PI_FLASH, PI_ORANGE, PI_PALE, PI_PAPER, PI_PAPER_FLASH, PI_PAPER_LIGHT, sweep } from './shimmer.js';"))
  changed += Number(replace('lib/types/components/LogoV2.js',
    "    const taglineRGB = parseRGB(theme.activity) ?? ICE;",
    "    const taglineRGB = brand === 'pi' ? PI_ORANGE : parseRGB(theme.activity) ?? ICE;"))
  changed += Number(replace('lib/types/components/LogoV2.js',
    "            : undefined;\n    const brandBase = brandLadder?.base ?? wordmarkRGB;",
    "            : brand === 'pi'\n                ? (brandPaper\n                    ? { base: PI_PAPER, start: PI_PAPER, mid: PI_PAPER_LIGHT, end: PI_ORANGE, flash: PI_PAPER_FLASH }\n                    : { base: PI_ORANGE, start: PI_ORANGE, mid: PI_BRIGHT, end: PI_PALE, flash: PI_FLASH })\n                : undefined;\n    const brandBase = brandLadder?.base ?? wordmarkRGB;"))
  changed += Number(replace('lib/types/components/LogoV2.js',
    "    const claudeArt = brand === 'claude';\n    const portraitMode = whaleGirl || brand !== 'deepseek';\n    const imagesAvailable = useTerminalImages(portraitMode);\n    const portraits = useMaidPortraits(portraitMode && imagesAvailable, portraitAssetsOf(brand));",
    "    const claudeArt = brand === 'claude';\n    const piArt = brand === 'pi';\n    const portraitMode = whaleGirl || brand !== 'deepseek';\n    const imagesAvailable = useTerminalImages(portraitMode && !piArt);\n    const portraits = useMaidPortraits(portraitMode && imagesAvailable && !piArt, portraitAssetsOf(brand));"))
  changed += Number(replace('lib/types/components/LogoV2.js',
    "(claudeArt ? _jsx(ClaudeGirlArt, { width: WHALE_BOX_WIDTH }) : _jsx(WhaleGirlArt, { width: WHALE_BOX_WIDTH }))",
    "(claudeArt ? _jsx(ClaudeGirlArt, { width: WHALE_BOX_WIDTH }) : piArt ? _jsx(PiArt, { width: WHALE_BOX_WIDTH }) : _jsx(WhaleGirlArt, { width: WHALE_BOX_WIDTH }))"))
  changed += Number(replace('lib/types/components/LogoV2.js', "sweep('✦ dsh-TUI'", "sweep('✦ dsh-pi'"))
  changed += Number(replace('lib/types/screens/Launchpad.js', "`dsh-tui v${tuiVersion}`", "`dsh-pi v${tuiVersion}`"))

  // Pi's real header is a compact 4x2 half-block mark, not a giant splash.
  changed += Number(replace('lib/types/components/LogoV2.js',
    "import { PiArt } from './PiArt.js';",
    "import { PiArt } from './PiArt.js';\nimport { PiHeader } from './PiHeader.js';"))
  changed += Number(replace('lib/types/components/LogoV2.js',
    "    return (_jsxs(Box, { ref: ref, flexDirection: \"column\", marginTop: 1,",
    "    if (brand === 'pi')\n        return _jsx(PiHeader, { version: VERSION, chrome });\n    return (_jsxs(Box, { ref: ref, flexDirection: \"column\", marginTop: 1,"))
  // Pi starts directly in the transcript; the launchpad is an omp/dsh-tui
  // invention. Keep it opt-in for this profile.
  changed += Number(replace('lib/types/dsh-adapter/plugin.js',
    "    let bootedLaunchpad = config.launchpad !== false;",
    "    let bootedLaunchpad = config.launchpad === true;"))

  // Pi's composer is a bare line: no session glyph, effort prefix or expand
  // button on the input row.
  changed += Number(replace('lib/types/components/PromptInput.js',
    "import { cursorGlyphColor, getTheme } from '../theme.js';",
    "import { cursorGlyphColor, getTheme } from '../theme.js';\nimport { getActiveBrand } from '../branding.js';"))
  changed += Number(replace('lib/types/components/PromptInput.js',
    "children: HOME_BUTTON_TEXT",
    "children: getActiveBrand() === 'pi' ? '' : HOME_BUTTON_TEXT"))
  changed += Number(replace('lib/types/components/PromptInput.js',
    "_jsx(EffortChargeGlyph, { effort: channel.reasoningEffort, levels: channel.effortLevels, working: channel.working })",
    "getActiveBrand() === 'pi' ? null : _jsx(EffortChargeGlyph, { effort: channel.reasoningEffort, levels: channel.effortLevels, working: channel.working })"))
  changed += Number(replace('lib/types/components/PromptInput.js', PI_EXPAND_ICON, PI_EXPAND_HIDDEN))
  // Pi leaves one blank row between the welcome text and the composer rules.
  changed += Number(replace('lib/types/components/PromptInput.js',
    '_jsxs(Box, { flexDirection: "column", marginTop: 1, children: [floatersOpen',
    '_jsxs(Box, { flexDirection: "column", marginTop: getActiveBrand() === \'pi\' ? 2 : 1, children: [floatersOpen'))
  // Pi's composer has straight full-width rules, not a rounded card.
  changed += Number(replace('lib/types/components/EffortInputBorder.js',
    'left: "\\u256D", right: "\\u256E"',
    'left: "─", right: "─"'))
  changed += Number(replace('lib/types/components/EffortInputBorder.js',
    '_jsx(Box, { flexShrink: 0, children: children }), _jsx(BorderRow, { left: "\\u2570", right: "\\u256F"',
    '_jsx(Box, { flexShrink: 0, children: children }), _jsx(BorderRow, { left: "─", right: "─"'))
  // Pi has no dsh-tui "Context loaded" disclosure in the empty transcript.
  changed += Number(replace('lib/types/screens/Chat.js',
    "import { resolveBrand, setActiveBrand } from '../branding.js';",
    "import { getActiveBrand, resolveBrand, setActiveBrand } from '../branding.js';"))
  changed += Number(replace('lib/types/screens/Chat.js',
    "loadedContextVisible && (_jsx(LoadedContextPanel,",
    "loadedContextVisible && getActiveBrand() !== 'pi' && (_jsx(LoadedContextPanel,"))

  // Pi clipboard semantics: Ctrl+C copies a mouse selection (including the
  // scroll-window accumulator), Ctrl+X also copies it or the last assistant
  // message. Both use the same OSC 52 + native cross-terminal writer as
  // copy-on-select.
  changed += Number(replace('lib/types/screens/Chat.js',
    "const { clearSelection: clearMouseSelection, hasSelection: hasMouseSelection, getState: getMouseSelectionState, } = useSelection();",
    "const { clearSelection: clearMouseSelection, copySelectionNoClear: copyMouseSelectionNoClear, hasSelection: hasMouseSelection, getState: getMouseSelectionState, } = useSelection();"))
  changed += Number(replace('lib/types/screens/Chat.js',
    "            else if (channel.working) {\n                // First press while working only interrupts.",
    "            else if (input === 'c' && promptControllerRef.current?.consumeSelectionCopy()) {\n                exitPendingRef.current = false;\n                if (exitTimerRef.current)\n                    clearTimeout(exitTimerRef.current);\n            }\n            else if (input === 'c' && hasMouseSelection()) {\n                const text = copyMouseSelectionNoClear();\n                if (text !== '')\n                    channel.notify(t('copied-chars', { n: text.length }), { timeoutMs: 1500 });\n                exitPendingRef.current = false;\n                if (exitTimerRef.current)\n                    clearTimeout(exitTimerRef.current);\n            }\n            else if (channel.working) {\n                // First press while working only interrupts."))
  changed += Number(replace('lib/types/screens/Chat.js',
    "        else if (actionMatches('redraw', input, key)) {",
    "        else if (key.ctrl && input === 'x' && !key.meta && !key.super) {\n            const selected = hasMouseSelection() ? copyMouseSelectionNoClear() : '';\n            if (selected !== '') {\n                channel.notify(t('copied-chars', { n: selected.length }), { timeoutMs: 1500 });\n            }\n            else if (promptControllerRef.current?.consumeSelectionCopy()) {\n            }\n            else {\n                const last = [...channel.rows].reverse().find(row => row.kind === 'assistant' && typeof row.text === 'string' && row.text.trim() !== '');\n                if (last !== undefined && typeof last.text === 'string') {\n                    void setClipboard(last.text).then(raw => { if (raw)\n                        writeRaw?.(raw); });\n                    channel.notify(t('copied-chars', { n: last.text.length }), { timeoutMs: 1500 });\n                }\n            }\n            event.stopImmediatePropagation();\n        }\n        else if (actionMatches('redraw', input, key)) {"))

  // Pi's session picker is a single full-width list, not dsh-tui's
  // workspace-rail + two-pane Supervisor.
  changed += Number(replace('lib/types/screens/SessionSupervisor.js',
    "import { SpinnerGlyph } from '../components/Spinner/SpinnerGlyph.js';",
    "import { SpinnerGlyph } from '../components/Spinner/SpinnerGlyph.js';\nimport { getActiveBrand } from '../branding.js';\nimport { PiSessionPicker } from '../components/PiSessionPicker.js';"))
  changed += Number(replace('lib/types/screens/SessionSupervisor.js',
    '    return (_jsxs(Box, { flexDirection: "column", width: columns, height: rows,',
    '    if (getActiveBrand() === \'pi\')\n        return _jsx(PiSessionPicker, { columns, rows, sessions: visibleSessions, sessionIndex, selected, query, pins, liveStateOf, holderOf, onOpen: session => { void openSession(session.id); }, onNew: () => { void newSessionIn(selected); } });\n    return (_jsxs(Box, { flexDirection: "column", width: columns, height: rows,'))

  // Pi selectors use `→` for the focused row and the accent colour.
  changed += Number(replace('lib/types/components/design-system/ListItem.js',
    "import { Box, Text } from '../../ui.js';",
    "import { Box, Text } from '../../ui.js';\nimport { getActiveBrand } from '../../branding.js';"))
  changed += Number(replace('lib/types/components/design-system/ListItem.js',
    'return _jsx(Text, { color: "suggestion", children: POINTER });',
    'return _jsx(Text, { color: getActiveBrand() === \'pi\' ? \'accent\' : "suggestion", children: getActiveBrand() === \'pi\' ? "\u2192" : POINTER });'))
  changed += Number(replace('lib/types/components/design-system/ListItem.js',
    "if (isFocused)\n            return 'suggestion';",
    "if (isFocused)\n            return getActiveBrand() === 'pi' ? 'accent' : 'suggestion';"))

  // Pi's completion menu is a plain list, not the dsh-tui rounded card.
  changed += Number(replace('lib/types/components/SuggestionCard.js',
    "import { Box, Text } from '../ui.js';",
    "import { Box, Text } from '../ui.js';\nimport { getActiveBrand } from '../branding.js';"))
  changed += Number(replace('lib/types/components/SuggestionCard.js',
    '    return (_jsxs("ink-box", { style: { flexDirection: \'column\', width: \'100%\', flexShrink: 0 }, onWheel:',
    '    if (getActiveBrand() === \'pi\')\n        return (_jsxs("ink-box", { style: { flexDirection: \'column\', width: \'100%\', flexShrink: 0, paddingX: 1 }, onWheel: onWheelStep !== undefined ? handleWheel : undefined, children: [rows.map((row, index) => (_jsxs(Box, { flexDirection: "row", width: "100%", onClick: onRowPick ? () => onRowPick(index) : undefined, onMouseEnter: onRowPick ? () => setHoveredRow(index) : undefined, onMouseLeave: onRowPick ? () => setHoveredRow(current => (current === index ? -1 : current)) : undefined, backgroundColor: onRowPick !== undefined && hoveredRow === index ? \'userMessageBackgroundHover\' : undefined, children: [row] }, index))), footer === null || footer === undefined ? null : _jsx(Text, { dimColor: true, wrap: "truncate-end", children: footer })] }));\n    return (_jsxs("ink-box", { style: { flexDirection: \'column\', width: \'100%\', flexShrink: 0 }, onWheel:'))

  // Pi's tool row is a simple padded tool card; the dsh-tui card carries
  // session-specific hover/diff chrome that Pi does not show.
  changed += Number(replace('lib/types/components/messages/AssistantToolUseMessage.js',
    "import { Box, Text, useTerminalSize } from '../../ui.js';",
    "import { Box, Text, useTerminalSize } from '../../ui.js';\nimport { getActiveBrand } from '../../branding.js';\nimport { PiToolCard } from '../PiToolCard.js';"))
  changed += Number(replace('lib/types/components/messages/AssistantToolUseMessage.js',
    "    return (_jsx(Box, { ref: viewportRef, flexDirection: \"row\", justifyContent: \"space-between\", marginTop: marginTopOnTurn ? 1 : 0,",
    "    if (getActiveBrand() === 'pi')\n        return _jsx(PiToolCard, { tool, marginTopOnTurn });\n    return (_jsx(Box, { ref: viewportRef, flexDirection: \"row\", justifyContent: \"space-between\", marginTop: marginTopOnTurn ? 1 : 0,"))

  // Pi's assistant text has no leading black-circle bullet; it is just the
  // markdown block.
  changed += Number(replace('lib/types/components/messages/AssistantTextMessage.js',
    "import { Box, NoSelect, Text } from '../../ui.js';",
    "import { Box, NoSelect, Text } from '../../ui.js';\nimport { getActiveBrand } from '../../branding.js';"))
  changed += Number(replace('lib/types/components/messages/AssistantTextMessage.js',
    "export function AssistantTextMessage({ text, marginTopOnTurn, isSelected = false, isExpanded = false, }) {\n    return (_jsx(Box,",
    "export function AssistantTextMessage({ text, marginTopOnTurn, isSelected = false, isExpanded = false, }) {\n    if (getActiveBrand() === 'pi')\n        return _jsx(Box, { marginTop: marginTopOnTurn ? 1 : 0, width: '100%', backgroundColor: isSelected ? 'messageActionsBackground' : isExpanded ? 'userMessageBackgroundHover' : undefined, children: _jsx(Markdown, { children: text }) });\n    return (_jsx(Box,"))

  // Pi renders the user turn as a full-width tinted block without the
  // dsh-tui `❯` pointer.
  changed += Number(replace('lib/types/components/messages/UserPromptMessage.js',
    "import { POINTER } from '../../terminal-utils/figures.js';",
    "import { POINTER } from '../../terminal-utils/figures.js';\nimport { getActiveBrand } from '../../branding.js';"))
  changed += Number(replace('lib/types/components/messages/UserPromptMessage.js',
    "    const promptPrefix = `${POINTER} `;",
    "    const piMode = getActiveBrand() === 'pi';\n    const promptPrefix = piMode ? '' : `${POINTER} `;"))
  changed += Number(replace('lib/types/components/messages/UserPromptMessage.js',
    "    const lines = wrapWidth(text, Math.max(1, columns - prefixWidth - 3));",
    "    const lines = wrapWidth(text, Math.max(1, columns - prefixWidth - (piMode ? 2 : 3)));"))
  changed += Number(replace('lib/types/components/messages/UserPromptMessage.js',
    "backgroundColor: isSelected ? 'messageActionsBackground' : undefined, paddingRight: 1,",
    "backgroundColor: isSelected ? 'messageActionsBackground' : (piMode ? 'userMessageBackground' : undefined), width: piMode ? '100%' : undefined, paddingLeft: piMode ? 1 : 0, paddingRight: 1,"))
  changed += Number(replace('lib/types/components/messages/UserPromptMessage.js',
    'color: "userPromptLabel", bold: true, wrap: "truncate-end"',
    'color: piMode ? "text" : "userPromptLabel", bold: !piMode, wrap: "truncate-end"'))
  changed += Number(replace('lib/types/components/messages/UserPromptMessage.js',
    "children: [index === 0 ? `${POINTER} ` : continuationIndent, line]",
    "children: [index === 0 ? promptPrefix : continuationIndent, line]"))

  // Pi's footer is two plain rows (cwd, context/model) rather than the
  // dsh-tui segmented status line.
  changed += Number(replace('lib/types/screens/StatusLine.js',
    "import { getActiveBrand } from '../branding.js';",
    "import { getActiveBrand } from '../branding.js';\nimport { PiFooter } from '../components/PiFooter.js';"))
  changed += Number(replace('lib/types/screens/StatusLine.js',
    "    return (_jsx(Box, { paddingX: 1, width: columns, flexShrink: 0,",
    "    if (getActiveBrand() === 'pi')\n        return _jsx(PiFooter, { channel });\n    return (_jsx(Box, { paddingX: 1, width: columns, flexShrink: 0,"))

  const artPath = join(packageDir, 'lib/types/components/PiArt.js')
  if (!existsSync(artPath)) {
    stage('lib/types/components/PiArt.js', `/**
 * Pi mascot: a block-art pi glyph for the dsh-pi brand.
 * Generated by dsh-pi scripts/patch-dsh-tui.mjs.
 */
import React from 'react';
import { Box, Text } from '../ui.js';

const ART = Object.freeze([
  '████████████████████████████████████████',
  '████████████████████████████████████████',
  '████████████████████████████████████████',
  '        ████████        ████████        ',
  '        ████████        ████████        ',
  '        ████████        ████████        ',
  '        ████████        ████████        ',
  '        ████████        ████████        ',
  '        ████████        ████████        ',
  '        ████████        ████████        ',
  '        ████████        ████████        ',
]);

export function PiArt({ width = 40 } = {}) {
  return React.createElement(
    Box,
    { width, flexDirection: 'column', alignItems: 'center' },
    ART.map((line, index) => React.createElement(Text, { key: index, color: 'accent' }, line)),
  );
}
`)
    changed += 1
  }

  const logoPath = join(packageDir, 'lib/types/components/PiLogo.js')
  if (!existsSync(logoPath)) {
    stage('lib/types/components/PiLogo.js', `/**
 * Pi's 4x2 half-block mark, colors fixed across themes (earendil-works/pi).
 * Generated by dsh-pi scripts/patch-dsh-tui.mjs.
 */
import React from 'react';
import { Box, Text } from '../ui.js';

const CORAL = '#e48a7a';
const BLUE = '#4f8eb3';
const YELLOW = '#eab65d';

export function PiLogo() {
  return React.createElement(
    Box,
    { flexDirection: 'column', flexShrink: 0 },
    React.createElement(
      Text,
      null,
      React.createElement(Text, { color: CORAL }, '▀▀█'),
      ' ',
    ),
    React.createElement(
      Text,
      null,
      React.createElement(Text, { color: BLUE }, '█▀'),
      ' ',
      React.createElement(Text, { color: YELLOW }, '█'),
    ),
  );
}
`)
    changed += 1
  }

  const headerPath = join(packageDir, 'lib/types/components/PiHeader.js')
  const headerText = `/**
 * Pi's compact launch header: the 4x2 mark, version and key hints.
 * Generated by dsh-pi scripts/patch-dsh-tui.mjs.
 */
import React from 'react';
import { Box, Text } from '../ui.js';
import { PiLogo } from './PiLogo.js';

const HINTS = 'escape interrupt · ctrl+c/ctrl+d clear/exit · / commands · ! bash · ctrl+o more';

export function PiHeader({ version = '${piVersion}', chrome = 'full' } = {}) {
  const shown = process.env.DSH_TUI_PI_VERSION ?? version;
  const mark = React.createElement(
    Box,
    { flexDirection: 'row', alignItems: 'flex-start', gap: 1 },
    React.createElement(PiLogo),
    React.createElement(
      Box,
      { flexDirection: 'column' },
      React.createElement(Text, { dimColor: true }, 'v' + shown),
      chrome === 'minimal' ? null : React.createElement(Text, { color: 'subtle', wrap: 'truncate-end' }, HINTS),
    ),
  );
  if (chrome === 'minimal') return mark;
  return React.createElement(
    Box,
    { flexDirection: 'column', marginTop: 0, marginBottom: 1 },
    mark,
    React.createElement(Text, { color: 'subtle', wrap: 'truncate-end' }, 'Press ctrl+o to show full startup help and loaded resources.'),
    React.createElement(
      Box,
      { marginTop: 1 },
      React.createElement(Text, { color: 'text' }, 'Pi can explain its own features and look up its docs. Ask it how to use or extend Pi.'),
    ),
  );
}
`
  if (!existsSync(headerPath) || readFileSync(headerPath, 'utf8') !== headerText) {
    stage('lib/types/components/PiHeader.js', headerText)
    changed += 1
  }

  const footerPath = join(packageDir, 'lib/types/components/PiFooter.js')
  if (!existsSync(footerPath)) {
    stage('lib/types/components/PiFooter.js', `/**
 * Pi's two-row footer: cwd above, context and model below.
 * Generated by dsh-pi scripts/patch-dsh-tui.mjs.
 */
import React from 'react';
import { Box, Text } from '../ui.js';

const formatPiTokens = count => {
  if (count < 1000) return String(count);
  if (count < 10000) return (count / 1000).toFixed(1) + 'k';
  if (count < 1000000) return Math.round(count / 1000) + 'k';
  if (count < 10000000) return (count / 1000000).toFixed(1) + 'M';
  return Math.round(count / 1000000) + 'M';
};

export function PiFooter({ channel } = {}) {
  const cwd = channel?.displayCwd ?? channel?.cwd ?? '';
  const window = Number(channel?.contextWindow ?? 0);
  const usage = channel?.lastUsage;
  const used = usage === undefined
    ? 0
    : Number(usage.input ?? 0) + Number(usage.cacheRead ?? 0) + Number(usage.cacheWrite ?? 0);
  const percent = window > 0 ? (used / window * 100).toFixed(1) : '0.0';
  const context = percent + '%/' + formatPiTokens(window) + ' (auto)';
  const model = channel?.modelDisplay ?? channel?.model ?? 'no-model';
  const effort = channel?.reasoningEffort === undefined ? '' : ' • ' + channel.reasoningEffort;
  const providerName = String(channel?.provider ?? '').replace(/-official$/u, '');
  const provider = providerName === '' ? '' : '(' + providerName + ') ';
  return React.createElement(
    Box,
    { flexDirection: 'column', width: '100%', flexShrink: 0 },
    React.createElement(Text, { color: 'subtle', wrap: 'truncate-end' }, cwd),
    React.createElement(
      Box,
      { flexDirection: 'row', justifyContent: 'space-between', width: '100%' },
      React.createElement(Text, { color: 'subtle' }, context),
      React.createElement(Text, { color: 'text', wrap: 'truncate-end' }, provider + model + effort),
    ),
  );
}
`)
    changed += 1
  }

  const toolPath = join(packageDir, 'lib/types/components/PiToolCard.js')
  if (!existsSync(toolPath)) {
    stage('lib/types/components/PiToolCard.js', `/**
 * A Pi-style tool card: padded pending/success/error surface with the tool
 * name, one-line args and the rendered output.
 * Generated by dsh-pi scripts/patch-dsh-tui.mjs.
 */
import React from 'react';
import { Box, Text } from '../ui.js';

const MAX_RESULT_LINES = 10;

export function PiToolCard({ tool, marginTopOnTurn = false }) {
  const args = String(tool?.argsText ?? tool?.argsFull ?? '').trim();
  const result = String(tool?.resultText ?? tool?.resultFull ?? '').trim();
  const lines = result === '' ? [] : result.split(String.fromCharCode(10)).slice(0, MAX_RESULT_LINES);
  const state = tool?.status === 'error' ? 'error' : tool?.status === 'running' ? 'warning' : 'success';
  const mark = state === 'error' ? '✗' : state === 'running' ? '…' : '✓';
  return React.createElement(
    Box,
    { flexDirection: 'column', marginTop: marginTopOnTurn ? 1 : 1, width: '100%', paddingX: 1, backgroundColor: 'toolCardBackground' },
    React.createElement(Text, { bold: true, color: 'text', wrap: 'truncate-end' }, mark + ' ' + String(tool?.name ?? 'tool')),
    args === '' ? null : React.createElement(Text, { color: 'subtle', wrap: 'truncate-end' }, args),
    lines.map((line, index) => React.createElement(Text, { key: index, color: state === 'error' ? 'error' : 'text', wrap: 'truncate-end' }, line)),
  );
}
`)
    changed += 1
  }

  const pickerPath = join(packageDir, 'lib/types/components/PiSessionPicker.js')
  if (!existsSync(pickerPath)) {
    stage('lib/types/components/PiSessionPicker.js', `/**
 * Pi's single-list session picker.
 * Generated by dsh-pi scripts/patch-dsh-tui.mjs.
 */
import React from 'react';
import { Box, Text } from '../ui.js';
import { Divider } from './design-system/Divider.js';

const MAX_ROWS = 18;\nconst toText = value => typeof value === 'string' || typeof value === 'number' ? String(value) : '';

export function PiSessionPicker({ columns, rows, sessions, sessionIndex, selected, query, pins, liveStateOf, holderOf, onOpen, onNew }) {
  const limit = Math.max(1, Math.min(MAX_ROWS, rows - 7));
  const visible = (sessions ?? []).slice(0, limit);
  const selectedId = visible[sessionIndex]?.id;
  const heading = toText(selected?.title) === '' ? 'Sessions' : 'Sessions · ' + toText(selected.title);
  return React.createElement(
    Box,
    { flexDirection: 'column', width: columns, height: rows },
    React.createElement(Box, { height: 1, flexShrink: 0 }, React.createElement(Text, { color: 'accent', bold: true }, ' ' + heading)),
    React.createElement(Divider, { bleed: true }),
    React.createElement(Box, { height: 1, flexShrink: 0, paddingX: 1 }, React.createElement(Text, { color: 'subtle', wrap: 'truncate-end' }, (query === '' ? 'Search sessions…' : '/' + query) + '   + New session')),
    visible.length === 0 ? React.createElement(Text, { color: 'subtle', dimColor: true }, ' No sessions in this workspace.') : visible.map((session, index) => {
      const focused = session.id === selectedId || index === sessionIndex;
      const live = liveStateOf?.(session.id);
      const holder = holderOf?.(session.id);
      const pin = pins?.has(session.id) === true ? '☆ ' : '  ';
      const status = holder !== undefined ? ' occupied' : live?.live === true ? ' ' + toText(live.status) : '';
      return React.createElement(
        Box,
        { key: String(index), height: 1, flexShrink: 0, paddingX: 1, backgroundColor: focused ? 'userMessageBackgroundHover' : undefined, onClick: onOpen === undefined ? undefined : () => onOpen(session) },
        React.createElement(Text, { color: focused ? 'accent' : 'text', bold: focused, wrap: 'truncate-end' }, (focused ? '→ ' : '  ') + pin + (toText(session.title) || toText(session.id) || 'session') + status),
      );
    }),
    React.createElement(Box, { flexGrow: 1 }),
    React.createElement(Divider, { bleed: true }),
    React.createElement(Box, { height: 1, flexShrink: 0, paddingX: 1 }, React.createElement(Text, { color: 'subtle', dimColor: true }, '↑/↓ move · Enter open · Esc back')),
  );
}
`)
    changed += 1
  }

  if (checkOnly) {
    process.stdout.write(changed === 0
      ? `dsh-pi: brand patch already applied (${pkg.version})\n`
      : `dsh-pi: brand patch needs ${String(changed)} edit${changed === 1 ? '' : 's'} (${pkg.version}); run: node scripts/patch-dsh-tui.mjs\n`)
    process.exit(0)
  }

  for (const [file, text] of pending) writeFileSync(join(packageDir, file), text)

  if (!quiet) {
    process.stdout.write(changed === 0
      ? `dsh-pi: brand patch already applied (${pkg.version})\n`
      : `dsh-pi: brand patch applied to dsh-TUI ${pkg.version} (${changed} edit${changed === 1 ? '' : 's'})\n`)
  }
} catch (error) {
  process.stderr.write(`dsh-pi: brand patch failed: ${error instanceof Error ? error.message : String(error)}\n`)
  process.exit(0)
}
