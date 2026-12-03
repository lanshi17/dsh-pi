/**
 * Frontend-side session picking for the OMP terminal.
 *
 * The host owns the session store; this module only turns the metadata the
 * bridge lists into numbered rows, resolves the id or title the user typed, and
 * bounds the read-only history the resumed transcript receives. Nothing here
 * touches the filesystem, so it stays unit-testable without a DSH child.
 */

/** Messages replayed above the prompt after a resume. */
export const HISTORY_REPLAY_MESSAGES = 40;
/** Characters replayed in total, so a long session cannot stall the first paint. */
export const HISTORY_REPLAY_CHARACTERS = 24_000;

const ID_PREVIEW = 8;
const TITLE_PREVIEW = 48;

/** Local `MM-DD HH:MM`, matching the in-tree resume picker's row stamps. */
export function formatSessionTime(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return 'unknown time';
  const pad = number => String(number).padStart(2, '0');
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** `~`-relative workspace label; an absent cwd means the session never recorded one. */
export function workspaceLabel(cwd, home = process.env.HOME) {
  if (typeof cwd !== 'string' || cwd === '') return 'no workspace';
  if (typeof home === 'string' && home !== '' && (cwd === home || cwd.startsWith(`${home}/`))) {
    return `~${cwd.slice(home.length)}`;
  }
  return cwd;
}

function truncate(text, limit) {
  return text.length <= limit ? text : `${text.slice(0, limit - 1)}…`;
}

/**
 * One row per session: time, title, workspace and the short id that identifies
 * it when two titles collide. The current session is marked, which only the
 * ambiguity list needs because the plain listing omits it.
 */
export function sessionOptions(sessions, { currentId } = {}) {
  return sessions.map((session) => {
    const title = session.title === undefined || session.title === '' ? 'Untitled session' : session.title;
    const marker = session.id === currentId ? '● ' : '';
    const label = `${marker}${formatSessionTime(session.updatedAt)} · ${truncate(title, TITLE_PREVIEW)} · `
      + `${workspaceLabel(session.cwd)} · ${session.id.slice(0, ID_PREVIEW)}`;
    return { label, session };
  });
}

/**
 * Resolve `/resume <argument>`: an exact id, an unambiguous id prefix, or a
 * unique substring of a title. Ambiguity is reported with the candidates
 * instead of silently picking one.
 */
export function matchSession(argument, sessions, { currentId } = {}) {
  const query = argument.trim();
  if (query === '') return { error: 'Usage: /resume [session-id or title]' };
  const exact = sessions.find(session => session.id === query);
  if (exact !== undefined) return { session: exact };
  const byId = sessions.filter(session => session.id.startsWith(query));
  const byTitle = sessions.filter(session => (session.title ?? '').toLowerCase().includes(query.toLowerCase()));
  const matches = byId.length > 0 ? byId : byTitle;
  if (matches.length === 1) return { session: matches[0] };
  if (matches.length === 0) return { error: `No persisted DSH session matches "${query}". Run /resume to list them.` };
  const labels = sessionOptions(matches.slice(0, 5), { currentId }).map(option => `  ${option.label}`);
  return { error: [`"${query}" matches ${matches.length} sessions; use more of the id:`, ...labels].join('\n') };
}

/**
 * Bound and shape the history the bridge sends for a resumed session: the
 * newest messages that fit both the count and character caps, with the number
 * that had to be dropped so the card can say so.
 */
export function historyReplay(history, {
  limit = HISTORY_REPLAY_MESSAGES,
  characters = HISTORY_REPLAY_CHARACTERS,
} = {}) {
  const messages = [];
  let remaining = characters;
  for (let index = history.length - 1; index >= 0 && messages.length < limit && remaining > 0; index -= 1) {
    const entry = history[index];
    if (entry === undefined || typeof entry.text !== 'string' || entry.text === '') continue;
    const text = entry.text.length <= remaining ? entry.text : entry.text.slice(-remaining);
    remaining -= text.length;
    messages.push({ role: entry.role === 'user' ? 'user' : 'assistant', text });
  }
  messages.reverse();
  const omitted = history.length - messages.length;
  return { messages, omitted };
}

/**
 * The whole replayed conversation as one read-only transcript card: one box in
 * the transcript instead of one per message, with the resumed session's id in
 * the heading so the restored run is identifiable.
 */
export function historyCard(sessionId, messages, { omitted = 0 } = {}) {
  const id = typeof sessionId === 'string' && sessionId !== '' ? sessionId : 'unknown';
  const truncated = omitted === 0 ? '' : ` Showing the last ${String(messages.length)} of ${String(messages.length + omitted)} messages.`;
  const body = messages.map(message =>
    `**${message.role === 'user' ? 'User' : 'Assistant'}**\n\n${message.text}`).join('\n\n');
  return {
    customType: 'dsh-history',
    content: `**Resumed DSH session ${id}** — read-only history that DSH already holds; the model continues from it.${truncated}\n\n${body}`,
    display: true,
    excludeFromContext: true,
  };
}
