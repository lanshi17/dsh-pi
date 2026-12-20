/**
 * Manual `/skill:<name> [instructions]` parsing for the terminal front door.
 * The skill body rides a separate `skill-invocation` context message, never the
 * user prompt shown in the transcript.
 * @module dsh-pi/terminal/chat/skill-invocation
 */

/** Prefix that marks an editor submission as a manual skill invocation. */
export const SKILL_COMMAND_PREFIX = '/skill:'

/** Parsed `/skill:<name> [instructions]` submission; `name` is empty when the prefix carries no name. */
export interface ParsedSkillCommand {
  /** Skill name typed after `/skill:`, up to the first space. */
  name: string
  /** Trimmed text after the name; empty when none was typed. */
  instructions: string
}

/**
 * Split a `/skill:<name> [instructions]` submission into its name and trailing instructions.
 * @param text - trimmed submission that starts with {@link SKILL_COMMAND_PREFIX}.
 * @returns the skill name and any trailing instructions.
 */
export function parseSkillCommand(text: string): ParsedSkillCommand {
  const rest = text.slice(SKILL_COMMAND_PREFIX.length)
  // A pasted attachment marker may land directly after the skill name when
  // the editor inserts it at the cursor. Treat the marker as instructions,
  // not as part of the name.
  const separator = /[\s\[]/u.exec(rest)
  if (separator === null) return { name: rest, instructions: '' }
  return { name: rest.slice(0, separator.index), instructions: rest.slice(separator.index).trim() }
}
