/**
 * PTY fixture: a minimal pi-tui app that exercises the real suspend/restore
 * sequence, a paint-time accent override and a clean shutdown.
 *
 * Keys: s = suspend (runs a child that prints SUSPENDED, then restores),
 *       c = set the accent override, q = quit.
 */
import { spawnSync } from 'node:child_process'
import { TUI, Text } from '#omp-tui'
import { createPalette, setAccentOverride } from '../../src/terminal/core/theme.ts'
import { withSuspendedUi } from '../../src/terminal/chat/session/suspend.ts'
import { createScreenController, ScrollbackSafeTerminal } from '../../src/terminal/core/screen.ts'

const terminal = new ScrollbackSafeTerminal()
const ui = new TUI(terminal, false)
const palette = createPalette(true, 'dark', 'ansi')
const screen = createScreenController(terminal, { fullscreen: true, exitTranscript: false })
const header = new Text('ready', 0, 0)

ui.addChild(header)
screen.enter()
ui.start()

const render = (phase) => {
  header.setText(`ready ${phase} ${palette.accent('ACCENT')}`)
  ui.requestRender(true)
}
render('boot')

ui.addInputListener(data => {
  if (data === 's') {
    void (async () => {
      await withSuspendedUi({
        drain: async () => {},
        stop: () => ui.stop(),
        leave: () => screen.leave(),
        enter: () => screen.enter(),
        start: () => ui.start(),
        renderFull: () => ui.requestRender(true),
        focus: () => {},
      }, () => {
        spawnSync('sh', ['-c', "printf 'SUSPENDED\\n'"], { stdio: 'inherit' })
      })
      render('after-suspend')
    })()
    return { consume: true }
  }
  if (data === 'c') {
    setAccentOverride('#ff0000')
    render('color')
    return { consume: true }
  }
  if (data === 'q') {
    ui.stop()
    screen.leave()
    process.exit(0)
  }
  return undefined
})
