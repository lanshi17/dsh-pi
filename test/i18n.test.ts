/**
 * Interface language: catalog completeness, resolution, `/help` rendering and
 * the persisted `lang` setting.
 * @module dsh-pi/test/i18n
 */

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { CommandHelpComponent } from '../src/terminal/components/help.ts'
import { createPalette } from '../src/terminal/components/theme.ts'
import {
  LOCALES,
  MESSAGES,
  isLocale,
  localeFromEnv,
  messages,
  panelName,
  resolveLocale,
  sectionTitle,
  setLocale,
} from '../src/terminal/i18n.ts'
import { readTuiSettings, settingsRows, writeTuiSettings, type SettingsSnapshot } from '../src/terminal/settings-file.ts'
import { setupRows } from '../src/terminal/chat/setup.ts'

test('both catalogs carry the same non-empty keys', () => {
  assert.deepEqual([...LOCALES], ['en', 'zh'])
  for (const locale of LOCALES) {
    const strings = MESSAGES[locale]
    assert.ok(strings.commands.trim() !== '')
    assert.ok(strings.helpHint.trim() !== '')
    assert.ok(strings.languageUsage.trim() !== '')
    assert.ok(strings.languageSet.trim() !== '')
    assert.deepEqual(Object.keys(strings.sections).sort(), ['Host', 'Skills', 'Terminal', 'dsh-pi'])
    for (const value of Object.values(strings.sections)) assert.ok(value.trim() !== '')
  }
  assert.notEqual(MESSAGES.en.commands, MESSAGES.zh.commands)
})

test('isLocale, the environment and stored settings resolve the language', () => {
  assert.equal(isLocale('en'), true)
  assert.equal(isLocale('zh'), true)
  assert.equal(isLocale('fr'), false)
  assert.equal(isLocale(undefined), false)
  assert.equal(localeFromEnv({}), 'en')
  assert.equal(localeFromEnv({ LANG: 'zh_CN.UTF-8' }), 'zh')
  assert.equal(localeFromEnv({ LANG: 'en_US.UTF-8' }), 'en')
  assert.equal(localeFromEnv({ LANG: 'en_US.UTF-8', LC_ALL: 'zh_TW.UTF-8' }), 'zh')
  assert.equal(resolveLocale('zh', { LANG: 'en_US.UTF-8' }), 'zh')
  assert.equal(resolveLocale(undefined, { LANG: 'zh_CN.UTF-8' }), 'zh')
  assert.equal(resolveLocale('fr', {}), 'en')
})

test('setLocale switches the strings and section titles', () => {
  try {
    setLocale('zh')
    assert.equal(messages().commands, '命令')
    assert.equal(sectionTitle('Terminal'), '终端')
    assert.equal(sectionTitle('Skills'), '技能')
    assert.equal(sectionTitle('Host'), '宿主')
    assert.equal(sectionTitle('Unknown'), 'Unknown')
    setLocale('en')
    assert.equal(messages().commands, 'Commands')
    assert.equal(sectionTitle('Terminal'), 'Terminal')
  } finally {
    setLocale('en')
  }
})

test('the help dialog renders the active language', () => {
  const palette = createPalette(false)
  const sections = [
    { title: 'Terminal', entries: [{ name: '/help', args: '[command]', description: 'List commands' }] },
    { title: 'Skills', entries: [{ name: '/skill:pi', args: '', description: 'Run a skill' }] },
  ]
  try {
    setLocale('zh')
    const zh = new CommandHelpComponent(sections, palette).render(80).join('\n')
    assert.match(zh, /命令/u)
    assert.match(zh, /输入 \/ 过滤/u)
    assert.match(zh, /终端/u)
    assert.match(zh, /技能/u)
    setLocale('en')
    const en = new CommandHelpComponent(sections, palette).render(80).join('\n')
    assert.match(en, /^Commands/mu)
    assert.match(en, /Type \/ to filter/u)
    assert.match(en, /Terminal/u)
  } finally {
    setLocale('en')
  }
})

test('the language persists in the terminal settings file', t => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-i18n-'))
  t.after(() => { rmSync(dir, { recursive: true, force: true }) })
  const file = join(dir, 'settings.json')
  assert.equal(readTuiSettings(file).lang, undefined)
  writeTuiSettings(file, { lang: 'zh' })
  assert.equal(readTuiSettings(file).lang, 'zh')
  writeTuiSettings(file, { vim: true })
  assert.equal(readTuiSettings(file).lang, 'zh', 'unrelated writes keep the language')
  writeFileSync(file, JSON.stringify({ lang: 'fr' }), 'utf8')
  assert.equal(readTuiSettings(file).lang, undefined, 'an unsupported value is ignored')
})

test('setup and settings labels follow the active language', () => {
  const facts = {
    version: '1.0.0',
    providers: [],
    workspace: '/w',
    terminal: { images: 'none', trueColor: false, hyperlinks: false },
    sessionStore: false,
    planMode: false,
  }
  const snapshot: SettingsSnapshot = {
    fullscreen: true,
    fullscreenExitTranscript: true,
    showReasoning: true,
    showHardwareCursor: false,
    vim: false,
    promptPrediction: true,
    notify: 'off',
    activity: 'ohm',
    palette: 'violet',
  }
  try {
    setLocale('zh')
    const setup = setupRows(facts).map(row => row.text).join('\n')
    assert.match(setup, /就绪检查/u)
    assert.match(setup, /供应商/u)
    assert.match(setup, /工作区/u)
    assert.match(setup, /下一步/u)
    assert.match(setup, /未注册/u)
    assert.match(setup, /未选择路由/u)
    assert.match(setup, /设置 \$VISUAL 或 \$EDITOR 以使用 \/local/u)
    const settings = settingsRows(snapshot).map(row => row.label)
    assert.ok(settings.includes('全屏（备用屏幕）'))
    assert.ok(settings.includes('调色板'))
    setLocale('en')
    const english = setupRows(facts).map(row => row.text).join('\n')
    assert.match(english, /^Setup$/mu)
    assert.match(english, /Providers/u)
  } finally {
    setLocale('en')
  }
})

test('panel names follow the active language', () => {
  try {
    setLocale('zh')
    assert.equal(panelName('worktrees'), '工作树')
    assert.equal(panelName('security'), '安全检查')
    assert.equal(panelName('sessionTree'), '会话树')
    assert.equal(panelName('piStats'), 'DSH 统计')
    setLocale('en')
    assert.equal(panelName('worktrees'), 'Worktrees')
    assert.equal(panelName('sessionTree'), 'Session tree')
  } finally {
    setLocale('en')
  }
})

test('notices and short values follow the active language', () => {
  try {
    setLocale('zh')
    assert.match(messages().notices.collabDisabled, /协作已禁用/u)
    assert.match(messages().notices.collabStarted('http://x'), /只读/u)
    assert.match(messages().notices.securityScanning('semgrep'), /安全扫描进行中（semgrep）/u)
    assert.equal(messages().notices.localEdited('notes.md'), '已编辑 notes.md。')
    assert.equal(messages().notices.openNoLink, '本会话还没有网页链接。')
    assert.deepEqual({ ...messages().values }, { on: '开', off: '关', shown: '显示', hidden: '隐藏' })
    setLocale('en')
    assert.equal(messages().values.on, 'on')
    assert.match(messages().notices.openOpening('https://x'), /^Opening https:\/\/x$/u)
  } finally {
    setLocale('en')
  }
})

test('save, copy and theme notices follow the active language', () => {
  try {
    setLocale('zh')
    assert.match(messages().notices.copiedCode('js'), /已复制 js 代码块/u)
    assert.match(messages().notices.copiedReply(2), /第 2 条助手回复/u)
    assert.match(messages().notices.dumpCopied(10, 200, 1000), /截断到前 1000 个字符/u)
    assert.match(messages().notices.themeSession('nord'), /主题：nord/u)
    assert.equal(messages().notices.saveScopeTurn(3), '第 3 轮')
    assert.equal(
      messages().notices.saveCode('已保存', '最近', 'js', '/tmp/a.js', 12),
      '已保存 最近 代码块（js）到 /tmp/a.js（12 字节）。',
    )
    setLocale('en')
    assert.equal(messages().notices.saveScopeTurn(3), 'turn 3')
    assert.match(messages().notices.dumpCopied(10, 200, undefined), /Copied the transcript \(10 lines, 200 bytes\)\./u)
    assert.match(messages().notices.themeSession('nord'), /^Theme: nord\. Session only/u)
  } finally {
    setLocale('en')
  }
})

test('lifecycle notices follow the active language', () => {
  try {
    setLocale('zh')
    assert.equal(messages().notices.turnLimit, '模型达到输出 token 上限。')
    assert.match(messages().notices.transcriptCleared, /会话历史未变/u)
    assert.match(messages().notices.noModel, /运行 \/model 选择/u)
    assert.match(messages().notices.reloadComplete, /配置重载完成/u)
    setLocale('en')
    assert.equal(messages().notices.turnLimit, 'The model reached its output-token limit.')
    assert.match(messages().notices.noFindQuery, /run \/find first/u)
  } finally {
    setLocale('en')
  }
})

test('new-command notices follow the active language', () => {
  try {
    setLocale('zh')
    assert.equal(messages().notices.providerAddTitle('acme'), '添加 provider "acme"？')
    assert.match(messages().notices.providerAddSaved('acme'), /已保存/u)
    assert.match(messages().notices.teamNotMounted, /agent-team/u)
    assert.match(messages().notices.balanceSignedOut, /未登录/u)
    setLocale('en')
    assert.equal(messages().notices.providerAddTitle('acme'), 'Add provider "acme"?')
    assert.match(messages().notices.balanceFailed('boom'), /^Balance query failed: boom$/u)
  } finally {
    setLocale('en')
  }
})
