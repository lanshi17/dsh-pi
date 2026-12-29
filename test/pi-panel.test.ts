import assert from 'node:assert/strict'
import { test } from 'node:test'
import { visibleWidth } from '#omp-tui'
import {
  FULL_PAGE_OVERLAY,
  openRowsPanel,
  panelViewportRows,
  PiPanel,
  sectionRow,
  type PanelRow,
  type PiPanelDeps,
} from '../src/terminal/components/panels.ts'
import { createPalette } from '../src/terminal/core/theme.ts'
import { setLocale } from '../src/terminal/core/i18n.ts'
import type { TuiOverlayHost } from '../src/terminal/extension/types.ts'

function host(rows: number, columns = 80): TuiOverlayHost {
  let invalidated = 0
  return {
    signal: new AbortController().signal,
    viewport: { columns, rows },
    theme: {} as TuiOverlayHost['theme'],
    display: (value: string) => value,
    invalidate: () => { invalidated += 1 },
    close: () => {},
    get invalidated() { return invalidated },
  } as unknown as TuiOverlayHost
}

function interactiveHost(rows: number, columns = 80): { host: TuiOverlayHost; closed: () => number } {
  let closes = 0
  return {
    host: {
      signal: new AbortController().signal,
      viewport: { columns, rows },
      theme: {} as TuiOverlayHost['theme'],
      display: (value: string) => value,
      invalidate: () => {},
      close: () => { closes += 1 },
    } as unknown as TuiOverlayHost,
    closed: () => closes,
  }
}

function panel(rows: readonly PanelRow[], hostRows = 12, columns = 80, color = false): PiPanel {
  return new PiPanel(rows, createPalette(color), host(hostRows, columns), '⬢ Panel')
}

test('PiPanel wraps long rows inside a rounded frame instead of truncating them', () => {
  const text = 'long goal text '.repeat(12).trim()
  const component = panel([{ text, tone: 'dim' }], 14, 32)
  const lines = component.render(32)
  assert.ok(lines[0]?.startsWith('╭'), 'top border opens rounded frame')
  assert.ok(lines.at(-1)?.startsWith('╰'), 'bottom border closes rounded frame')
  for (const line of lines) assert.ok(visibleWidth(line) <= 32, `line overflows: ${JSON.stringify(line)}`)
  const body = lines.slice(1, -3).map(line => line.replace(/^│\s*|\s*│$/gu, '').trim()).join(' ')
  assert.ok(body.includes(text), 'the whole row survives wrapping')
})

test('PiPanel scrolls by display line and clamps at both ends', () => {
  const rows = Array.from({ length: 12 }, (_, index) => ({ text: `row ${String(index)}` }))
  const component = panel(rows, 8)
  const viewport = 4
  const first = component.render(80).join('\n')
  assert.ok(first.includes('row 0'))
  component.handleInput('\x1b[6~')
  const second = component.render(80).join('\n')
  assert.ok(second.includes(`row ${String(viewport)}`), 'PageDown moves by one viewport')
  assert.ok(!second.includes('row 0'))
  component.handleInput('\x1b[6~')
  component.handleInput('\x1b[6~')
  const tail = component.render(80).join('\n')
  assert.ok(tail.includes('row 11'), 'the last page stays clamped')
  component.handleInput('\x1b[H')
  assert.ok(component.render(80).join('\n').includes('row 0'))
  component.handleInput('\x1b[F')
  assert.ok(component.render(80).join('\n').includes('row 11'))
})

test('PiPanel underlines search hits without breaking the row tone', () => {
  const component = panel([{ text: 'turn 2 · you       a TOKEN b', tone: 'accent', highlight: 'token' }], 12, 80, true)
  const line = component.render(80)[1] ?? ''
  assert.match(line, /\x1b\[4mTOKEN\x1b\[24m/u, 'the original case is underlined')
  assert.match(line, /\x1b\[95m/u, 'the accent tone still wraps the row')
})

test('PiPanel selects rows, keeps them visible and activates on Enter', () => {
  const rows: PanelRow[] = Array.from({ length: 20 }, (_, index) => ({ text: `row ${String(index)}` }))
  const { host, closed } = interactiveHost(10)
  let activated = -1
  const component = new PiPanel(rows, createPalette(false), host, 'Panel', {
    activate: (controller) => {
      activated = controller.index
      controller.close()
    },
  })
  assert.match(component.render(80).join('\n'), /❯ row 0/u)
  component.handleInput('\x1b[B')
  assert.match(component.render(80).join('\n'), /❯ row 1/u)
  component.handleInput('\x1b[F')
  const tail = component.render(80).join('\n')
  assert.match(tail, /❯ row 19/u)
  assert.ok(tail.includes('row 19'), 'End scrolls the selected row into view')
  component.handleInput('\x1b[H')
  assert.match(component.render(80).join('\n'), /❯ row 0/u)
  component.handleInput('\r')
  assert.equal(activated, 0)
  assert.equal(closed(), 1)
})

test('PiPanel can refresh rows in place without closing', () => {
  const { host, closed } = interactiveHost(12)
  const component = new PiPanel(
    [{ text: 'one' }, { text: 'two' }],
    createPalette(false),
    host,
    'Panel',
    {
      actionLabel: 'toggle',
      activate: (controller) => {
        controller.setRows([{ text: 'ONE updated' }, { text: 'two' }])
      },
    },
  )
  component.handleInput('\r')
  const text = component.render(80).join('\n')
  assert.match(text, /ONE updated/u)
  assert.match(text, /Enter toggle/u)
  assert.equal(closed(), 0)
})

test('PiPanel exposes a remove action that can refresh rows and title', () => {
  const { host, closed } = interactiveHost(12)
  const component = new PiPanel(
    [{ text: 'one' }, { text: 'two' }],
    createPalette(false),
    host,
    'Panel',
    {
      actionLabel: 'insert',
      activate: () => {},
      remove: (controller) => {
        controller.setRows([{ text: 'remaining' }])
        controller.setTitle('Panel · 1')
      },
    },
  )
  assert.match(component.render(80).join('\n'), /d remove/u)
  component.handleInput('d')
  const text = component.render(80).join('\n')
  assert.match(text, /remaining/u)
  assert.match(text, /Panel · 1/u)
  assert.equal(closed(), 0)
})

test('PiPanel skips non-selectable header rows', () => {
  const { host } = interactiveHost(12)
  let activated = -1
  const component = new PiPanel(
    [
      { text: '— turn 1 —', tone: 'accent', bold: true, selectable: false },
      { text: 'a' },
      { text: '— turn 2 —', tone: 'accent', bold: true, selectable: false },
      { text: 'b' },
    ],
    createPalette(false),
    host,
    'Panel',
    { activate: controller => { activated = controller.index } },
  )
  assert.match(component.render(80).join('\n'), /❯ a/u)
  component.handleInput('\x1b[B')
  assert.match(component.render(80).join('\n'), /❯ b/u)
  component.handleInput('\r')
  assert.equal(activated, 3)
})

test('PiPanel honours an initial selected row', () => {
  const { host } = interactiveHost(12)
  const component = new PiPanel(
    [{ text: 'first' }, { text: 'second' }],
    createPalette(false),
    host,
    'Panel',
    { activate: () => {}, initialIndex: 1 },
  )
  assert.match(component.render(80).join('\n'), /❯ second/u)
})

test('PiPanel exposes h to hide and restore a row in place', () => {
  const { host } = interactiveHost(12)
  let hidden = false
  const component = new PiPanel(
    [{ text: 'card' }],
    createPalette(false),
    host,
    'Panel',
    {
      actionLabel: 'toggle',
      activate: () => {},
      toggleHidden: controller => {
        hidden = !hidden
        controller.setRows([{ text: hidden ? '· card' : 'card', tone: hidden ? 'dim' : undefined }])
      },
    },
  )
  assert.match(component.render(80).join('\n'), /h hide\/show/u)
  component.handleInput('h')
  assert.equal(hidden, true)
  assert.match(component.render(80).join('\n'), /· card/u)
  component.handleInput('h')
  assert.equal(hidden, false)
})

test('PiPanel interactive footer and long title fit a narrow width', () => {
  const { host } = interactiveHost(12)
  const component = new PiPanel(
    [{ text: 'only row' }],
    createPalette(false),
    host,
    '⬢ Tool cards · 12 · 2 running · 1 failed · 3 hidden',
    { activate: () => {} },
  )
  const lines = component.render(28)
  for (const line of lines) assert.ok(visibleWidth(line) <= 28, `line overflows: ${JSON.stringify(line)}`)
  assert.match(lines.join('\n'), /Enter/u)
  assert.match(lines[0] ?? '', /…/u)
})

test('PiPanel reports the visible line range and localizes Chinese footers', () => {
  const rows = Array.from({ length: 20 }, (_, index) => ({ text: `row ${String(index)}` }))
  const component = panel(rows, 8)
  const lines = component.render(80)
  assert.match(lines.at(-2) ?? '', /1–4\/20/u)

  try {
    setLocale('zh')
    const { host } = interactiveHost(12)
    const zhPanel = new PiPanel([{ text: '一项' }], createPalette(false), host, '面板', {
      actionLabel: '打开',
      activate: () => {},
      remove: () => {},
      toggleHidden: () => {},
      run: () => {},
    })
    const footer = zhPanel.render(90).at(-2) ?? ''
    assert.match(footer, /↑\/↓ 移动 · Enter 打开 · d 删除 · h 隐藏\/显示 · r 运行 · Home\/End · Esc 关闭/u)
    const zhApply = new PiPanel([{ text: 'violet' }], createPalette(false), host, '主题', {
      actionLabel: 'apply',
      activate: () => {},
    })
    assert.match(zhApply.render(90).at(-2) ?? '', /↑\/↓ 移动 · Enter 应用 · Home\/End · Esc 关闭/u)
  } finally {
    setLocale('en')
  }
})

test('PiPanel honors overlay maxHeight and margin so bottom border and footer are never clipped', () => {
  assert.equal(panelViewportRows(34, { maxHeight: '90%', margin: 1 }), 26)
  assert.equal(panelViewportRows(24, { maxHeight: '95%', margin: 1 }), 18)
  assert.equal(panelViewportRows(30, { maxHeight: 12, margin: 1 }), 8)

  const rows = Array.from({ length: 80 }, (_, index) => ({ text: `line ${String(index)}` }))
  const component = new PiPanel(rows, createPalette(false), host(34, 90), '⬢ Status', undefined, {
    maxHeight: '90%',
    margin: 1,
  })
  const lines = component.render(80)
  assert.equal(lines.length, 30, 'total rendered lines must fit within floor(34 * 0.90) = 30')
  assert.ok(lines[0]?.startsWith('╭'), 'top border preserved')
  assert.match(lines.at(-2) ?? '', /1–26\/80/u, 'footer with scroll range stays visible')
  assert.ok(lines.at(-1)?.startsWith('╰'), 'bottom border never clipped')
})

test('PiPanel full-page layout fills the whole viewport without a dialog border', () => {
  const rows = Array.from({ length: 10 }, (_, index) => ({ text: `row ${String(index)}` }))
  const component = new PiPanel(
    rows,
    createPalette(false),
    host(20, 80),
    '⬢ Page',
    { actionLabel: 'change', activate: () => {} },
    FULL_PAGE_OVERLAY,
  )
  const lines = component.render(80)
  assert.equal(lines.length, 20, 'page fills every viewport row')
  for (const line of lines) {
    assert.equal(visibleWidth(line), 80, `line does not fill width: ${JSON.stringify(line)}`)
  }
  assert.match(lines[0] ?? '', /^ {2}⬢ Page/u)
  assert.match(lines[1] ?? '', /^─{80}$/u)
  assert.match(lines.at(-2) ?? '', /^─{80}$/u)
  assert.match(lines.at(-1) ?? '', /Esc/u)
  assert.doesNotMatch(lines.join('\n'), /[╭╮╰╯]/u)
})

test('PiPanel page status line acknowledges actions with a non-color glyph cue', () => {
  const rows: PanelRow[] = Array.from({ length: 6 }, (_, index) => ({ text: `row ${String(index)}` }))
  const component = new PiPanel(
    rows,
    createPalette(false),
    host(12, 40),
    '⬢ Page',
    {
      actionLabel: 'change',
      footerHint: '↑↓ select · Enter change · Esc close',
      activate: controller => {
        controller.notify('Saved preference', 'success')
      },
    },
    FULL_PAGE_OVERLAY,
  )
  component.setStatus('Select an option with Enter.', 'dim')
  assert.match(component.render(40).join('\n'), /• Select an option with Enter\./u)
  component.handleInput('\r')
  const lines = component.render(40)
  assert.equal(lines.length, 12)
  for (const line of lines) assert.equal(visibleWidth(line), 40)
  assert.match(lines.join('\n'), /✓ Saved preference/u)
  assert.match(lines.at(-1) ?? '', /Esc close/u)
})

test('openRowsPanel defaults every command page to the full-page overlay and icon title', () => {
  let request: Parameters<PiPanelDeps['overlayManager']['open']>[0] | undefined
  const deps = {
    isDisposed: () => false,
    requestRender: () => {},
    palette: createPalette(false),
    overlayManager: {
      open(next: Parameters<PiPanelDeps['overlayManager']['open']>[0]): unknown {
        request = next
        return {
          state: 'active',
          closed: Promise.resolve({ reason: 'closed' }),
          close: () => Promise.resolve({ reason: 'closed' }),
        }
      },
    },
  } as unknown as PiPanelDeps
  openRowsPanel(deps, 'Data center', [sectionRow('Heading')])
  assert.ok(request)
  assert.deepEqual(request.options, FULL_PAGE_OVERLAY)
  const host = {
    signal: new AbortController().signal,
    viewport: { columns: 80, rows: 24 },
    theme: {} as never,
    display: (value: string) => value,
    invalidate: () => {},
    close: () => {},
  }
  const component = request.create(host)
  assert.match(component.render(80)[0] ?? '', /^ {2}⬢ Data center/u)
})

test('PiPanel shows an empty state and fits its footer at medium widths', () => {
  const empty = panel([], 12, 80)
  const emptyText = empty.render(40).join('\n')
  assert.match(emptyText, /No items/u)
  assert.ok(empty.render(40).every(line => visibleWidth(line) <= 40))

  const { host } = interactiveHost(12)
  const component = new PiPanel(
    [{ text: 'one' }],
    createPalette(false),
    host,
    'Panel',
    {
      actionLabel: 'an exceptionally long action label',
      activate: () => {},
      remove: () => {},
      toggleHidden: () => {},
      run: () => {},
    },
  )
  const lines = component.render(48)
  assert.ok(lines.every(line => visibleWidth(line) <= 48))
  assert.match(lines.join('\n'), /Enter/u, 'essential action remains visible when secondary hints do not fit')
  assert.match(lines.join('\n'), /Esc/u)
})
