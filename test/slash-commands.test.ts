import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CombinedAutocompleteProvider, visibleWidth } from '#omp-tui'
import { CommandHelpComponent } from '../src/terminal/components/dialogs/help.ts'
import { createPalette } from '../src/terminal/core/theme.ts'
import {
  argumentCompletions,
  commandGroupTitle,
  findHelpCommand,
  groupCommands,
  helpCommandCompletions,
  isAliasCommand,
  hintAlternatives,
  searchHelpCommands,
  piSkillsArgumentCompletions,
  skillArgumentCompletions,
  SKILL_SUBCOMMANDS,
  toSlashCompletion,
  unknownCommandNotice,
  type HelpCommand,
} from '../src/terminal/core/slash.ts'
import { formatSkillRows, parseSkillRequest, searchSkills, skillSearchTerms } from '../src/terminal/chat/marketplace/skill-search.ts'
import { closestMatches, joinChoices } from '../src/shared/text/suggest.ts'
import { PI_COMPLETION_HINT } from '../src/shared/text/pi-grammar.ts'

const PI_HINT = '[status|config|context|reload|rules|rule <text>|memory|review|commit|handoff|clear|hub|stats|skills|persona|keywords|doctor|help]'
const DETAILS_HINT = '[collapsed|expanded|hidden|reasoning [on|off]]'

function command(name: string, description: string, hint?: string): HelpCommand {
  return { name, description, ...(hint === undefined ? {} : { hint }) }
}

test('closestMatches finds transpositions and refuses distant names', () => {
  const catalog = ['model', 'help', 'compact', 'plan', 'resume']
  assert.deepEqual(closestMatches('modle', catalog), ['model'])
  assert.deepEqual(closestMatches('hlep', catalog), ['help'])
  assert.deepEqual(closestMatches('plna', catalog), ['plan'])
  assert.deepEqual(closestMatches('model', catalog), [], 'an exact name is not a typo')
  assert.deepEqual(closestMatches('qqqq', catalog), [])
  assert.deepEqual(closestMatches('  ', catalog), [])
})

test('closestMatches ranks by distance and honours the limit', () => {
  const names = ['modelz', 'models', 'mode']
  assert.deepEqual(closestMatches('model', names), ['mode', 'models'])
  assert.deepEqual(closestMatches('model', names, 3), ['mode', 'models', 'modelz'])
})

test('joinChoices reads as prose', () => {
  assert.equal(joinChoices([]), '')
  assert.equal(joinChoices(['a']), 'a')
  assert.equal(joinChoices(['a', 'b']), 'a or b')
  assert.equal(joinChoices(['a', 'b', 'c']), 'a, b or c')
})

test('hintAlternatives reads top-level enumerations only', () => {
  assert.deepEqual(hintAlternatives('[off|message]'), ['off', 'message'])
  assert.deepEqual(
    hintAlternatives(DETAILS_HINT),
    ['collapsed', 'expanded', 'hidden', 'reasoning [on|off]'],
  )
  assert.deepEqual(
    hintAlternatives('[list|send <name|id> <text>|interrupt <name|id>]'),
    ['list', 'send <name|id> <text>', 'interrupt <name|id>'],
  )
  assert.deepEqual(hintAlternatives('[arguments]'), [], 'a lone placeholder is not an enumeration')
  assert.deepEqual(hintAlternatives('[[provider/]model]'), [])
  assert.deepEqual(hintAlternatives('<preset>'), [])
  assert.deepEqual(hintAlternatives(undefined), [])
})

test('argumentCompletions completes /dsh verbs from the advertised hint', () => {
  const all = argumentCompletions(PI_HINT, '')
  const labels = all.map(item => item.label)
  assert.ok(labels.includes('status'))
  assert.ok(labels.includes('memory'))
  assert.ok(labels.includes('rule'))
  assert.equal(all.find(item => item.label === 'rule')?.value, 'rule ', 'a template with more tokens keeps the caret open')
  assert.equal(all.find(item => item.label === 'rule')?.description, 'rule <text>')
  assert.equal(all.find(item => item.label === 'status')?.description, undefined)

  assert.deepEqual(argumentCompletions(PI_HINT, 're').map(item => item.label), ['reload', 'review'])
  assert.deepEqual(argumentCompletions(PI_HINT, 'rule').map(item => item.label), ['rules', 'rule'])
  assert.deepEqual(argumentCompletions(PI_HINT, 'Z'), [], 'completion is case-insensitive for matches, not for nothing')
  assert.deepEqual(argumentCompletions(PI_HINT, 'rule '), [], 'free text after rule has no enumeration')
})

test('argumentCompletions skips placeholders and expands nested groups', () => {
  assert.deepEqual(
    argumentCompletions('[<objective>|clear|edit <objective>|pause|resume]', '').map(item => item.label),
    ['clear', 'edit', 'pause', 'resume'],
  )
  assert.deepEqual(
    argumentCompletions('[off|message]', 'o').map(item => item.value),
    ['off'],
  )
  assert.deepEqual(
    argumentCompletions(DETAILS_HINT, 'reasoning ').map(item => item.value),
    ['reasoning on', 'reasoning off'],
  )
  const reasoning = argumentCompletions(DETAILS_HINT, '').find(item => item.label === 'reasoning')
  assert.equal(reasoning?.description, 'on | off')
  assert.deepEqual(
    argumentCompletions('[list|send <name|id> <text>]', 's').map(item => item.value),
    ['send '],
  )
  assert.deepEqual(argumentCompletions('<preset>', ''), [])
  assert.deepEqual(argumentCompletions('[arguments]', ''), [])
})

test('command hints with numeric arguments never insert the placeholder', () => {
  const scroll = argumentCompletions('[top|bottom|up <n>|down <n>]', '')
  assert.deepEqual(scroll.map(item => item.value), ['top', 'bottom', 'up ', 'down '])
  assert.deepEqual(argumentCompletions('[top|bottom|up <n>|down <n>]', 'up '), [])
})

test('/dsh skills completes invocable skill names', () => {
  const skills = [
    { name: 'skill:dsh-workflow', description: 'dsh working loop' },
    { name: 'skill:system-prompts', description: 'prompt authoring' },
    { name: 'docker' },
    { name: 'skill:dsh-workflow', description: 'duplicate' },
  ]
  assert.deepEqual(skillArgumentCompletions(skills, '').map(item => item.value), [
    'skills docker', 'skills dsh-workflow', 'skills system-prompts',
  ])
  assert.equal(skillArgumentCompletions(skills, 'dsh-')[0]?.description, 'dsh working loop')
  assert.deepEqual(skillArgumentCompletions(skills, 'sys').map(item => item.value), ['skills system-prompts'])
  assert.deepEqual(skillArgumentCompletions(skills, 'dsh-workflow '), [])
  assert.deepEqual(skillArgumentCompletions(skills, 'dsh workflow'), [])
  assert.deepEqual(skillArgumentCompletions(skills, 'zzz'), [])
})

test('/skills completes skill names without repeating the command token', () => {
  const skills = [
    { name: 'skill:dsh-workflow', description: 'dsh working loop' },
    { name: 'proof-skill', description: 'project proof' },
  ]
  assert.deepEqual(skillArgumentCompletions(skills, '', '').map(item => item.value), ['dsh-workflow', 'proof-skill'])
  assert.deepEqual(skillArgumentCompletions(skills, 'pro', '').map(item => item.value), ['proof-skill'])
  assert.deepEqual(skillArgumentCompletions(skills, 'pro', '').map(item => item.label), ['proof-skill'])
})

test('parseSkillRequest reads the two verbs and falls back to a skill name', () => {
  assert.deepEqual(parseSkillRequest(''), { kind: 'list' })
  assert.deepEqual(parseSkillRequest('   '), { kind: 'list' })
  assert.deepEqual(parseSkillRequest('installed'), { kind: 'list' })
  assert.deepEqual(parseSkillRequest('installed docker'), { kind: 'list' })
  assert.deepEqual(parseSkillRequest('search docker'), { kind: 'search', query: 'docker' })
  assert.deepEqual(parseSkillRequest('  SEARCH   docker   build '), { kind: 'search', query: 'docker   build' })
  assert.deepEqual(parseSkillRequest('search'), { kind: 'usage' })
  assert.deepEqual(parseSkillRequest('search   '), { kind: 'usage' })
  // omp's registry-only verbs are reported, never looked up as skill names.
  assert.deepEqual(parseSkillRequest('install @scope/pkg'), { kind: 'unsupported', verb: 'install' })
  assert.deepEqual(parseSkillRequest('UPDATE'), { kind: 'unsupported', verb: 'update' })
  assert.deepEqual(parseSkillRequest('learned'), { kind: 'unsupported', verb: 'learned' })
  assert.deepEqual(parseSkillRequest('forget docker'), { kind: 'unsupported', verb: 'forget' })
  assert.deepEqual(parseSkillRequest('proof-skill'), { kind: 'load', name: 'proof-skill', instructions: '' })
  assert.deepEqual(
    parseSkillRequest('proof-skill focus on section 2'),
    { kind: 'load', name: 'proof-skill', instructions: 'focus on section 2' },
  )
  assert.deepEqual(
    parseSkillRequest('proof-skill[paste #1 · 20 lines]'),
    { kind: 'load', name: 'proof-skill', instructions: '[paste #1 · 20 lines]' },
  )
})

test('/skills completes subcommand verbs alongside skill names', () => {
  const skills = [{ name: 'proof-skill', description: 'project proof' }]
  assert.deepEqual(
    skillArgumentCompletions(skills, '', '', SKILL_SUBCOMMANDS).map(item => [item.value, item.label]),
    [['installed', 'installed'], ['proof-skill', 'proof-skill'], ['search ', 'search']],
  )
  // The host `/dsh skills` command takes a skill name, so its helper completes
  // names with the whole argument prefix and never offers the `/skills` verbs.
  assert.deepEqual(piSkillsArgumentCompletions(skills, 'pro').map(item => item.value), ['skills proof-skill'])
  assert.deepEqual(piSkillsArgumentCompletions(skills, 'ins'), [])
  assert.deepEqual(piSkillsArgumentCompletions(skills, 'se'), [])
  // A trailing space means the verb is settled: the query is typed there, not completed.
  assert.deepEqual(skillArgumentCompletions(skills, 'search ', '', SKILL_SUBCOMMANDS), [])
})

test('skill search terms split and lowercase, blank query filters nothing', () => {
  assert.deepEqual(skillSearchTerms(undefined), [])
  assert.deepEqual(skillSearchTerms('   '), [])
  assert.deepEqual(skillSearchTerms('  Docker  BUILD '), ['docker', 'build'])
})

test('searchSkills ANDs terms across name, description and source', () => {
  const rows = [
    { name: 'docker-build', description: 'container images', source: 'project' },
    { name: 'docker-deploy', description: 'ship a container', source: 'user' },
    { name: 'dsh-workflow', description: 'working loop', source: 'bundle' },
  ]
  assert.deepEqual(searchSkills(rows, undefined).map(row => row.name), ['docker-build', 'docker-deploy', 'dsh-workflow'])
  assert.deepEqual(searchSkills(rows, 'docker').map(row => row.name), ['docker-build', 'docker-deploy'])
  assert.deepEqual(searchSkills(rows, 'DOCKER container').map(row => row.name), ['docker-build', 'docker-deploy'])
  assert.deepEqual(searchSkills(rows, 'docker user').map(row => row.name), ['docker-deploy'])
  assert.deepEqual(searchSkills(rows, 'bundle').map(row => row.name), ['dsh-workflow'])
  assert.deepEqual(searchSkills(rows, 'zzz'), [])
})

test('formatSkillRows heads a catalog listing and a search result differently', () => {
  const rows = [{ name: 'proof-skill', description: 'project proof', source: 'project' }]
  assert.deepEqual(formatSkillRows(rows, { complete: true }).split('\n'), [
    'Skills (1) · /skills <name> loads one, /skills search <query> narrows',
    '  proof-skill — project · project proof',
  ])
  assert.deepEqual(formatSkillRows(rows, { query: 'proof', complete: false }).split('\n'), [
    'Skills matching "proof" (1, discovery incomplete) · /skills <name> loads one',
    '  proof-skill — project · project proof',
  ])
  // An empty description drops its separator instead of rendering a dangling "·".
  assert.deepEqual(
    formatSkillRows([{ name: 'bare', description: '', source: 'user' }], { complete: true }).split('\n')[1],
    '  bare — user',
  )
})

test('/dsh completion reaches memory and rule arguments', () => {
  const memory = argumentCompletions(PI_COMPLETION_HINT, 'memory ')
  assert.deepEqual(memory.map(item => item.label), [
    'memory status', 'memory list', 'memory search', 'memory add',
    'memory edit', 'memory remove', 'memory clear', 'memory export', 'memory import',
  ])
  assert.equal(memory.find(item => item.label === 'memory list')?.description, 'project | user | all')
  assert.deepEqual(
    argumentCompletions(PI_COMPLETION_HINT, 'memory list ').map(item => item.value),
    ['memory list project', 'memory list user', 'memory list all'],
  )
  assert.deepEqual(
    argumentCompletions(PI_COMPLETION_HINT, 'memory add ').map(item => item.value),
    ['memory add --user '],
  )
  assert.deepEqual(
    argumentCompletions(PI_COMPLETION_HINT, 'rule ').map(item => item.value),
    ['rule --user ', 'rule --remove ', 'rule --edit '],
  )
  assert.deepEqual(argumentCompletions(PI_COMPLETION_HINT, 'review '), [], 'review takes free text')
  assert.deepEqual(argumentCompletions(PI_COMPLETION_HINT, 'handoff '), [], 'handoff takes free text')
  assert.deepEqual(argumentCompletions(PI_COMPLETION_HINT, 'skills '), [], 'skills takes a name')
  assert.deepEqual(
    argumentCompletions(PI_COMPLETION_HINT, 'clear ').map(item => item.value),
    ['clear project', 'clear user', 'clear all'],
  )
})

test('slash completion entries drive pi-tui argument completion', async () => {
  const commands = [
    toSlashCompletion(command('dsh', 'dsh-pi controls', PI_HINT)),
    toSlashCompletion(command('details', 'card visibility', DETAILS_HINT)),
    toSlashCompletion(command('permission', 'switch preset', '<preset>')),
  ]
  const provider = new CombinedAutocompleteProvider(commands, process.cwd())

  const piArgs = await provider.getSuggestions(['/dsh '], 0, 5)
  assert.ok(piArgs !== null)
  assert.ok(piArgs.items.some(item => item.value === 'memory'))
  assert.equal(piArgs.prefix, '')

  const partial = await provider.getSuggestions(['/dsh re'], 0, 7)
  assert.deepEqual(partial?.items.map(item => item.value), ['reload', 'review'])

  const applied = provider.applyCompletion(['/dsh '], 0, 5, { value: 'memory', label: 'memory' }, '')
  assert.deepEqual(applied.lines, ['/dsh memory'])
  assert.equal(applied.cursorCol, '/dsh memory'.length)

  const details = await provider.getSuggestions(['/details reasoning '], 0, 19)
  assert.deepEqual(details?.items.map(item => item.value), ['reasoning on', 'reasoning off'])

  assert.equal(await provider.getSuggestions(['/permission '], 0, 12), null)
  assert.equal(await provider.getSuggestions(['/unknown '], 0, 9), null)
})

test('helpCommandCompletions completes command names and skips aliases', () => {
  const commands = [
    command('model', 'switch model'),
    command('help', 'list commands'),
    command('dsh', 'controls'),
    command('dsh-agents', 'subagents'),
    command('quit', 'alias'),
  ]
  assert.deepEqual(helpCommandCompletions(commands, '').map(item => item.value), [
    'model', 'help', 'dsh', 'dsh-agents',
  ])
  assert.deepEqual(helpCommandCompletions(commands, 'dsh').map(item => item.value), ['dsh', 'dsh-agents'])
  assert.deepEqual(helpCommandCompletions(commands, '/m').map(item => item.value), ['model'])
  assert.deepEqual(helpCommandCompletions(commands, 'dsh '), [], 'only the first token completes')
  assert.deepEqual(helpCommandCompletions(commands, 'quit'), [])
})

test('groupCommands groups, sorts and hides aliases', () => {
  const sections = groupCommands([
    command('model', 'switch model', '[[provider/]model]'),
    command('search', 'alias'),
    command('clear', 'clear'),
    command('cls', 'alias'),
    command('help', 'list commands'),
    command('dsh', 'dsh-pi controls', PI_HINT),
    command('dsh-agents', 'subagent controls', '[list|send]'),
    command('dsh-fix', 'prompt command'),
    command('compact', 'compact history'),
    command('quit', 'alias for exit'),
  ])
  assert.deepEqual(sections.map(section => section.title), ['Terminal', 'dsh-pi', 'Skills', 'Host'])
  const terminal = sections.find(section => section.title === 'Terminal')!
  assert.deepEqual(terminal.entries.map(entry => entry.name), ['/clear', '/help', '/model'])
  assert.equal(terminal.entries[2]?.args, '[[provider/]model]')
  const pi = sections.find(section => section.title === 'dsh-pi')!
  assert.deepEqual(pi.entries.map(entry => entry.name), ['/dsh', '/dsh-agents', '/dsh-fix'])
  const skills = sections.find(section => section.title === 'Skills')!
  assert.deepEqual(skills.entries.map(entry => entry.name), ['/skill:<name>'])
  assert.equal(sections.some(section => section.entries.some(entry => entry.name === '/quit')), false)

  const withoutSkills = groupCommands([command('help', 'list')], { skills: false })
  assert.deepEqual(withoutSkills.map(section => section.title), ['Terminal'])
})

test('concrete skill rows replace the generic /skill:<name> placeholder', () => {
  const sections = groupCommands([
    command('help', 'list commands'),
    command('skill:dsh-workflow', 'working loop', '[instructions]'),
    command('skill:proof-skill', 'project proof', '[instructions]'),
  ])
  const skills = sections.find(section => section.title === 'Skills')!
  assert.deepEqual(skills.entries.map(entry => entry.name), ['/skill:dsh-workflow', '/skill:proof-skill'])
  assert.deepEqual(skills.entries.map(entry => entry.args), ['[instructions]', '[instructions]'])
  assert.equal(skills.entries.some(entry => entry.name === '/skill:<name>'), false)
})

test('searchHelpCommands matches names, descriptions and hints', () => {
  const commands = [
    command('theme', "Show or switch this session's palette flavor", '[violet|ansi]'),
    command('find', 'Search this session transcript for text', '<text>'),
    command('dsh', 'dsh-pi controls', PI_HINT),
    command('compact', 'Compact older conversation history'),
  ]
  assert.deepEqual(searchHelpCommands(commands, 'theme').map(item => item.name), ['theme'])
  assert.deepEqual(searchHelpCommands(commands, 'SEARCH').map(item => item.name), ['find'])
  assert.deepEqual(searchHelpCommands(commands, 'memory').map(item => item.name), ['dsh'])
  assert.deepEqual(searchHelpCommands(commands, 'history').map(item => item.name), ['compact'])
  assert.deepEqual(searchHelpCommands(commands, '   '), [])
  assert.deepEqual(searchHelpCommands(commands, 'nothing'), [])
})

test('findHelpCommand accepts the slash and unknownCommandNotice suggests', () => {
  const commands = [command('model', 'switch model'), command('help', 'list'), command('dsh', 'controls')]
  assert.equal(findHelpCommand(commands, '/dsh '), commands[2])
  assert.equal(findHelpCommand(commands, ' nope '), undefined)
  assert.equal(commandGroupTitle('dsh-agents'), 'dsh-pi')
  assert.equal(commandGroupTitle('skill:write'), 'Skills')
  assert.equal(commandGroupTitle('skills'), 'Skills')
  assert.equal(commandGroupTitle('compact'), 'Host')
  assert.equal(commandGroupTitle('theme'), 'Terminal')
  assert.equal(commandGroupTitle('scroll'), 'Terminal')
  assert.equal(commandGroupTitle('view'), 'Terminal')
  assert.equal(commandGroupTitle('title'), 'Terminal')
  assert.equal(commandGroupTitle('save'), 'Terminal')
  assert.equal(commandGroupTitle('tool'), 'Terminal')
  assert.equal(commandGroupTitle('history'), 'Terminal')
  for (const alias of ['search', 'hist', 'cls', 'keys']) {
    assert.equal(isAliasCommand(alias), true, `${alias} is a hidden alias`)
    assert.equal(commandGroupTitle(alias), 'Terminal')
  }

  assert.equal(
    unknownCommandNotice('/modle deepseek', commands),
    'Unknown command "/modle". Did you mean /model?',
  )
  assert.equal(
    unknownCommandNotice('/hlep', commands),
    'Unknown command "/hlep". Did you mean /help?',
  )
  assert.equal(
    unknownCommandNotice('/zzzzz', commands),
    'Unknown command "/zzzzz". Run /help to list commands.',
  )
})

test('CommandHelpComponent aligns short commands and stacks long hints', () => {
  const palette = createPalette(false)
  const component = new CommandHelpComponent(groupCommands([
    command('help', 'List commands and keyboard shortcuts; /help <command> shows one', '[command]'),
    command('dsh', 'dsh-pi controls', PI_HINT),
    command('compact', 'Compact older conversation history'),
  ]), palette)
  const lines = component.render(80)
  const text = lines.join('\n')
  assert.match(text, /^Commands$/mu)
  assert.match(text, /^Terminal$/mu)
  assert.match(text, /^dsh-pi$/mu)
  assert.match(text, /\/help \[command\] +List commands/u)
  assert.match(text, /\/dsh \[status/u, 'the long hint moves to its own wrapped block')
  assert.match(text, /doctor \| help\]/u, 'the whole hint survives wrapping')
  assert.match(text, /dsh-pi controls/u)
  for (const line of lines) assert.ok(visibleWidth(line) <= 80, `line overflows: ${JSON.stringify(line)}`)

  const narrow = component.render(40)
  for (const line of narrow) assert.ok(visibleWidth(line) <= 40, `narrow line overflows: ${JSON.stringify(line)}`)
  assert.ok(narrow.join('\n').includes('dsh-pi controls'))
})

test('argumentCompletions drops a terminal suggestion the user already typed', () => {
  // `/theme ansi` + Enter must run the command, not accept an identical
  // completion; mid-argument matches still lead to the next token.
  assert.deepEqual(argumentCompletions('[violet|ansi]', 'ansi'), [])
  assert.deepEqual(argumentCompletions('[violet|ansi]', 'vi').map(item => item.value), ['violet'])
  assert.deepEqual(argumentCompletions(PI_HINT, 'rule').map(item => item.label), ['rules', 'rule'])
})

test('owned commands join the Terminal section', () => {
  const owned = new Set(['bg', 'cost', 'pin'])
  const sections = groupCommands([
    command('bg', 'background'),
    command('cost', 'cost'),
    command('pin', 'pin'),
    command('dsh', 'controls'),
    command('compact', 'compact'),
  ], { owned })
  assert.deepEqual(sections.find(section => section.title === 'Terminal')!.entries.map(entry => entry.name), ['/bg', '/cost', '/pin'])
  assert.deepEqual(sections.find(section => section.title === 'dsh-pi')!.entries.map(entry => entry.name), ['/dsh'])
  assert.deepEqual(sections.find(section => section.title === 'Host')!.entries.map(entry => entry.name), ['/compact'])
  assert.equal(commandGroupTitle('bg', owned), 'Terminal')
  assert.equal(commandGroupTitle('bg'), 'Host')
  assert.equal(commandGroupTitle('pin', owned), 'Terminal')
  const external = groupCommands([command('theme', 'extension-owned theme')], { owned })
  assert.equal(external.find(section => section.title === 'Host')?.entries[0]?.name, '/theme')
  assert.equal(isAliasCommand('search', owned), false, 'unowned extension aliases stay visible')
})
