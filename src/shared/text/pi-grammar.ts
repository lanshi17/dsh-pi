/**
 * The `/dsh` argument grammar shared by the host command (its advertised hint
 * and unknown-verb suggestions) and the terminal (its richer Tab completion).
 *
 * The advertised hint stays short enough to read in a command menu; the
 * terminal uses {@link PI_COMPLETION_HINT}, which nests the same alternatives
 * one level deeper. Bracketed literals (`[--execute]`) are optional flags;
 * angle brackets (`<text>`, `<n>`) are user-supplied placeholders and are never
 * inserted by completion.
 * @module dsh-pi/pi-grammar
 */

/** Every top-level `/dsh` verb, in hint and help order. */
export const PI_SUBCOMMANDS = [
  'status', 'config', 'context', 'reload', 'rules', 'rule', 'memory', 'advisor', 'judge',
  'ocr', 'search', 'review', 'commit', 'handoff', 'clear', 'hub', 'stats', 'skills',
  'persona', 'keywords', 'evolve', 'doctor', 'diagnostics', 'help',
] as const

/** Every `/dsh memory` verb. */
export const PI_MEMORY_SUBCOMMANDS = [
  'status', 'list', 'search', 'add', 'edit', 'remove', 'clear', 'export', 'import',
] as const

/** Short hint advertised through the command registry and rendered by `/help`. */
export const PI_SUBCOMMAND_HINT = PI_SUBCOMMANDS
  .map(verb => verb === 'rule'
    ? 'rule <text>'
    : verb === 'evolve'
      ? 'evolve [status|targets|list|show <id>|propose <target>|evaluate <id>|approve <id>|reject <id>|apply <id>|rollback <id>|cycle|auto [on|off|status]]'
      : verb)
  .join('|')

/**
 * Full grammar used by the terminal's completion provider. Nested brackets
 * expand into concrete templates, so `/dsh memory ` completes its verbs and
 * `/dsh memory list ` completes `project`, `user` and `all`.
 */
export const PI_COMPLETION_HINT = [
  '[',
  'status',
  '|config',
  '|context',
  '|reload',
  '|rules',
  '|rule [<text>|--user <text>|--remove <n>|--edit <n> <text>]',
  '|memory [status|list [project|user|all]|search <query>|add [<text>|--user <text>]|edit [<n> <text>|--user <n> <text>]|remove [<n>|--user <n>]|clear [project|user|all]|export [project|user|all] <path>|import [<path>|--user <path>]]',
  '|advisor [on|off|status]',
  '|judge [on|off|status]',
  '|ocr [status|auto|native|mineru|paddle|off|responses|anthropic]',
  '|search [status|on|off|provider|engines|mode]',
  '|review <target>',
  '|commit [--execute]',
  '|handoff <note>',
  '|clear [project|user|all]',
  '|hub',
  '|stats',
  '|skills <name>',
  '|persona',
  '|keywords',
  '|evolve [status|targets|signals [target]|list|show <id>|propose <target> [feedback] [--scope project|user]|evaluate <id>|approve <id> [--reviewer <name>] [--reason <text>]|reject <id> [--reason <text>]|apply <id>|rollback <id>|cycle|auto [on|off|status]|help]',
  '|doctor',
  '|diagnostics [status|show [<n>]|export <path>|clear]',
  '|help',
  ']',
].join('')
