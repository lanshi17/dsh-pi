import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  assistantAnswerAt,
  classifyMultiplexer,
  clipboardFacts,
  clipboardSequences,
  assistantAnswerText,
  codeBlocks,
  codeExtension,
  codeLanguages,
  lastCodeBlock,
  nativeClipboardCommands,
  normalizeLanguage,
  parseCodeBlocks,
  SCREEN_PASSTHROUGH_CHUNK,
  selectCodeBlock,
  wrapScreenPassthrough,
  wrapTmuxPassthrough,
  MAX_CLIPBOARD_CHARS,
  osc52Sequence,
  recordAssistantAnswer,
} from '../src/terminal/core/clipboard.ts'

test('osc52Sequence wraps base64 in the clipboard escape', () => {
  assert.equal(osc52Sequence('hello'), '\x1b]52;c;aGVsbG8=\x07')
  assert.equal(osc52Sequence('你好'), `\x1b]52;c;${Buffer.from('你好', 'utf8').toString('base64')}\x07`)
})

test('osc52Sequence caps very large payloads', () => {
  const sequence = osc52Sequence('x'.repeat(MAX_CLIPBOARD_CHARS + 10))
  const payload = sequence.slice('\x1b]52;c;'.length, -1)
  assert.equal(Buffer.from(payload, 'base64').toString('utf8').length, MAX_CLIPBOARD_CHARS)
})

test('recordAssistantAnswer keeps newest first and drops duplicates', () => {
  let history: string[] = []
  history = recordAssistantAnswer(history, 'first')
  history = recordAssistantAnswer(history, 'second')
  assert.deepEqual(history, ['second', 'first'])
  history = recordAssistantAnswer(history, 'first')
  assert.deepEqual(history, ['first', 'second'])
  assert.deepEqual(recordAssistantAnswer(history, '   '), history)
  assert.deepEqual(recordAssistantAnswer(['a', 'b', 'c'], 'd', 3), ['d', 'a', 'b'])
})

test('assistantAnswerAt is one-based and bounds checked', () => {
  const history = ['latest', 'older']
  assert.equal(assistantAnswerAt(history, 1), 'latest')
  assert.equal(assistantAnswerAt(history, 2), 'older')
  assert.equal(assistantAnswerAt(history, 0), undefined)
  assert.equal(assistantAnswerAt(history, 3), undefined)
  assert.equal(assistantAnswerAt(history, 1.5), undefined)
})

test('parseCodeBlocks keeps info-string languages and normalizeLanguage folds aliases', () => {
  assert.deepEqual(parseCodeBlocks('```ts\nconst a = 1\n```\n~~~python\nprint(1)\n~~~'), [
    { language: 'ts', body: 'const a = 1' },
    { language: 'python', body: 'print(1)' },
  ])
  assert.equal(normalizeLanguage('TS'), 'typescript')
  assert.equal(normalizeLanguage('bash'), 'shell')
  assert.equal(normalizeLanguage('rust'), 'rust')
})

test('selectCodeBlock resolves newest, positional and language selectors', () => {
  const answers = ['```ts\nthree\n```', '```ts\none\n```\n```py\ntwo\n```']
  assert.deepEqual(selectCodeBlock(answers, ''), { block: { language: 'ts', body: 'three' }, label: 'last' })
  assert.deepEqual(selectCodeBlock(answers, '2'), { block: { language: 'py', body: 'two' }, label: '#2' })
  assert.deepEqual(selectCodeBlock(answers, 'ts'), { block: { language: 'ts', body: 'three' }, label: 'typescript' })
  assert.equal(selectCodeBlock(answers, 'rust'), undefined)
  assert.equal(selectCodeBlock(answers, '0'), undefined)
  assert.deepEqual(codeLanguages(answers), ['typescript', 'python'])
})

test('codeExtension maps known languages and falls back to txt', () => {
  assert.equal(codeExtension('ts'), 'ts')
  assert.equal(codeExtension('javascript'), 'js')
  assert.equal(codeExtension('bash'), 'sh')
  assert.equal(codeExtension('rust'), 'rs')
  assert.equal(codeExtension('unknown-lang'), 'txt')
  assert.equal(codeExtension(''), 'txt')
})

test('codeBlocks returns every completed block in document order', () => {
  assert.deepEqual(codeBlocks('```\none\n```\ntext\n~~~\ntwo\n~~~'), ['one', 'two'])
  assert.deepEqual(codeBlocks('```\nunclosed'), [])
})

test('lastCodeBlock returns the last complete backtick or tilde block', () => {
  assert.equal(lastCodeBlock('before\n```js\nconst a = 1\n```\nafter'), 'const a = 1')
  assert.equal(lastCodeBlock('```\nfirst\n```\ntext\n~~~\nsecond\n~~~'), 'second')
  assert.equal(lastCodeBlock('```\nunclosed'), undefined)
  assert.equal(lastCodeBlock('no fence here `inline`'), undefined)
  assert.equal(lastCodeBlock('````\n```\nnested\n```\n````'), '```\nnested\n```')
})

test('assistantAnswerText keeps text blocks and drops reasoning/tool blocks', () => {
  const content = [
    { type: 'reasoning', text: 'thinking' },
    { type: 'text', text: 'answer' },
    { type: 'tool-call', id: 'c1', name: 'bash', arguments: '{}' },
    { type: 'text', text: 'more' },
  ] as never
  assert.equal(assistantAnswerText(content), 'answermore')
})

test('clipboardFacts reports lines, bytes and truncation', () => {
  assert.deepEqual(clipboardFacts(''), { lines: 0, bytes: 0, truncated: false })
  assert.deepEqual(clipboardFacts('a\nb'), { lines: 2, bytes: 3, truncated: false })
  assert.deepEqual(clipboardFacts('你好'), { lines: 1, bytes: 6, truncated: false })
  assert.deepEqual(clipboardFacts('x'.repeat(MAX_CLIPBOARD_CHARS + 1)), {
    lines: 1,
    bytes: MAX_CLIPBOARD_CHARS + 1,
    truncated: true,
  })
})

test('classifyMultiplexer prefers session markers over TERM', () => {
  assert.equal(classifyMultiplexer({ TMUX: '/tmp/tmux-1000/default,1,0', TERM: 'screen-256color' }), 'tmux')
  assert.equal(classifyMultiplexer({ STY: '1234.pts-0.host', TERM: 'xterm-256color' }), 'screen')
  assert.equal(classifyMultiplexer({ ZELLIJ: '0', TERM: 'xterm-256color' }), 'zellij')
  assert.equal(classifyMultiplexer({ TERM: 'tmux-256color' }), 'tmux')
  assert.equal(classifyMultiplexer({ TERM: 'screen.xterm-256color' }), 'screen')
  assert.equal(classifyMultiplexer({ TERM: 'xterm-kitty' }), null)
  assert.equal(classifyMultiplexer({}), null)
})

test('wrapTmuxPassthrough doubles every ESC of the payload', () => {
  const wrapped = wrapTmuxPassthrough(osc52Sequence('hi'))
  assert.equal(wrapped, `\x1bPtmux;\x1b\x1b]52;c;aGk=\x07\x1b\\`)
})

test('wrapScreenPassthrough chunks under the DCS string limit', () => {
  const long = 'x'.repeat(SCREEN_PASSTHROUGH_CHUNK * 2 + 1)
  const chunks = wrapScreenPassthrough(long).match(/\x1bP[^\x1b]*\x1b\\/gu) ?? []
  assert.equal(chunks.length, 3)
  const payload = chunks.map(chunk => chunk.slice(2, -2)).join('')
  assert.equal(payload, long)
  assert.equal(chunks[0]!.length, SCREEN_PASSTHROUGH_CHUNK + 4)
})

test('clipboardSequences keeps the plain write for a direct terminal and for tmux', () => {
  const plain = osc52Sequence('body')
  assert.equal(clipboardSequences('body'), plain)
  assert.equal(clipboardSequences('body', null), plain)
  assert.equal(clipboardSequences('body', 'zellij'), plain)
  // tmux 3.3+ drops an envelope when allow-passthrough is off, but may still
  // keep the plain write in its own paste buffer: both are sent.
  assert.equal(clipboardSequences('body', 'tmux'), plain + wrapTmuxPassthrough(plain))
  // screen discards an unforwarded OSC, so it gets the envelope alone.
  assert.equal(clipboardSequences('body', 'screen'), wrapScreenPassthrough(plain))
})

test('nativeClipboardCommands keeps the platform writers in preference order', () => {
  const all = (): boolean => true
  assert.deepEqual(nativeClipboardCommands('darwin', {}, all), [
    { command: 'pbcopy', args: [], env: { LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8' } },
  ])
  assert.deepEqual(nativeClipboardCommands('win32', {}, all), [{ command: 'clip', args: [] }])
  assert.deepEqual(nativeClipboardCommands('linux', { WSL_DISTRO_NAME: 'Ubuntu' }, command => command === 'clip.exe'), [
    { command: 'clip.exe', args: [] },
  ])
  assert.deepEqual(nativeClipboardCommands('linux', { TERMUX_VERSION: '0.118' }, all), [
    { command: 'termux-clipboard-set', args: [] },
  ])
  assert.deepEqual(nativeClipboardCommands('linux', { WAYLAND_DISPLAY: 'wayland-0' }, command => command === 'wl-copy'), [
    { command: 'wl-copy', args: [] },
  ])
  assert.deepEqual(nativeClipboardCommands('linux', { DISPLAY: ':0' }, command => command === 'xclip'), [
    { command: 'xclip', args: ['-selection', 'clipboard'] },
  ])
  assert.deepEqual(nativeClipboardCommands('linux', { DISPLAY: ':0' }, command => command === 'xsel'), [
    { command: 'xsel', args: ['--clipboard', '--input'] },
  ])
  assert.deepEqual(nativeClipboardCommands('freebsd', {}, all), [])
})

test('over SSH, copy only targets the client even if the server has a desktop', () => {
  assert.deepEqual(nativeClipboardCommands('linux', { SSH_TTY: '/dev/pts/1', DISPLAY: ':0' }, () => true), [])
  assert.deepEqual(nativeClipboardCommands('darwin', { SSH_CONNECTION: 'remote' }, () => true), [])
})

test('nativeClipboardCommands only returns writers that are installed', () => {
  // A stock GNOME desktop has no wl-copy/xclip; the write used to go to a
  // missing binary and the copy silently did nothing.
  assert.deepEqual(nativeClipboardCommands('linux', { WAYLAND_DISPLAY: 'wayland-0' }, () => false), [])
  assert.deepEqual(nativeClipboardCommands('linux', {}, () => false), [])
})

test('nativeClipboardCommands falls back to GPaste with a session bus address', () => {
  const gpasteOnly = (command: string): boolean => command === 'gpaste-client'
  // A VTE terminal ignores OSC 52, so GPaste is the route that still copies.
  assert.deepEqual(
    nativeClipboardCommands('linux', { WAYLAND_DISPLAY: 'wayland-0', XDG_RUNTIME_DIR: '/run/user/1000' }, gpasteOnly),
    [{ command: 'gpaste-client', args: [], env: { DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1000/bus' } }],
  )
  // A session already carrying the address keeps it.
  assert.deepEqual(
    nativeClipboardCommands('linux', { DBUS_SESSION_BUS_ADDRESS: 'unix:path=/tmp/bus' }, gpasteOnly),
    [{ command: 'gpaste-client', args: [], env: { DBUS_SESSION_BUS_ADDRESS: 'unix:path=/tmp/bus' } }],
  )
  // No runtime dir and no address: still worth a try, the daemon may be reachable.
  assert.deepEqual(
    nativeClipboardCommands('linux', {}, gpasteOnly),
    [{ command: 'gpaste-client', args: [] }],
  )
  // An installed desktop writer is preferred; the caller takes the first one.
  assert.deepEqual(
    nativeClipboardCommands('linux', { WAYLAND_DISPLAY: 'wayland-0' }, command => command === 'wl-copy' || command === 'gpaste-client'),
    [{ command: 'wl-copy', args: [] }, { command: 'gpaste-client', args: [] }],
  )
})

test('nativeClipboardCommands resolves writers from the PATH it is given', t => {
  // The injected probe above only proves the plumbing; this exercises the
  // shipped probe, which is what decides whether a copy fires at a binary that
  // does not exist. A stock GNOME desktop ships neither wl-copy nor xclip.
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-clipboard-'))
  t.after(() => { rmSync(dir, { recursive: true, force: true }) })
  const install = (name: string): void => {
    const path = join(dir, name)
    writeFileSync(path, '#!/bin/sh\nexit 0\n', 'utf8')
    chmodSync(path, 0o755)
  }
  const empty = join(dir, 'nothing')
  install('gpaste-client')

  // Nothing installed on this PATH: the candidate list must not survive.
  assert.deepEqual(nativeClipboardCommands('linux', { PATH: empty, DISPLAY: ':0' }), [])
  assert.deepEqual(nativeClipboardCommands('linux', { DISPLAY: ':0' }), [])
  // Only the installed one comes back, in preference order.
  assert.deepEqual(nativeClipboardCommands('linux', { PATH: dir, DISPLAY: ':0' }).map(writer => writer.command), [
    'gpaste-client',
  ])
  install('xclip')
  assert.deepEqual(nativeClipboardCommands('linux', { PATH: dir, DISPLAY: ':0' }).map(writer => writer.command), [
    'xclip',
    'gpaste-client',
  ])
  // A file that cannot be executed is not a writer: the copy would fire at a
  // path that only fails. `existsSync` alone accepts it.
  writeFileSync(join(dir, 'xsel'), 'not a program', 'utf8')
  assert.deepEqual(nativeClipboardCommands('linux', { PATH: dir, DISPLAY: ':0' }).map(writer => writer.command), [
    'xclip',
    'gpaste-client',
  ])
  // An empty PATH entry is not the working directory.
  assert.deepEqual(nativeClipboardCommands('linux', { PATH: `:${dir}`, DISPLAY: ':0' }).map(writer => writer.command), [
    'xclip',
    'gpaste-client',
  ])
})
