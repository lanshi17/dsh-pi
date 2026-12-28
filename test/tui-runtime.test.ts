import assert from 'node:assert/strict'
import { test } from 'node:test'
import { TUI } from '#omp-tui'

test('the bundled OMP terminal survives a resize with ANSI rows', t => {
  let resize: (() => void) | undefined
  const writes: string[] = []
  const terminal = {
    columns: 80,
    rows: 24,
    write(data: string) { writes.push(data) },
    start(_input: (data: string) => void, onResize: () => void) { resize = onResize },
    stop() {},
    async drainInput() {},
    setTitle() {},
    onAppearanceChange() {},
  }
  const ui = new TUI(terminal, false)
  t.after(() => ui.stop())
  ui.setFrameProvider({
    renderFrame() { return { viewport: ['\x1b[31mhello\x1b[0m', 'world'] } },
    acknowledgeHistory() {},
    beginHistoryReplay() {},
  })
  ui.start()
  ui.renderNow()
  terminal.columns = 40
  assert.ok(resize)
  resize()
  terminal.columns = 60
  resize()
  ui.renderNow()

  assert.ok(writes.some(chunk => chunk.includes('hello')))
})
