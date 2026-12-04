/**
 * The `/supervisor` picker for the OMP terminal: choose where one task runs.
 *
 * The DSH command can already list A2A agents as text; this view is the
 * arrow-key version of that list, with the local DSH fan-out as the default row
 * so skipping the selection costs one Enter rather than a remembered flag. It
 * renders as an OMP custom view, so it uses the same decoding and clipping as
 * the resume picker.
 */

import { clip, decodeKey, visibleWidth } from './dsh-resume-picker.mjs';

/** Rows above/below the list: title, task line, a gap and the footer. */
const CHROME_ROWS = 6;
const MAX_QUERY_CHARS = 60;

/** One selectable row. */
export function supervisorRows(agents) {
  return [
    { kind: 'local', label: 'Local DSH fan-out (default)' },
    ...agents.map(agent => ({ kind: 'agent', key: agent.key, agent })),
    ...agents.length > 1 ? [{ kind: 'all', label: `All A2A agents (${String(agents.length)})` }] : [],
  ];
}

/**
 * Filter rows by a typed query. The local row and the all-agents row always
 * survive: neither is a search result, and the default must stay reachable no
 * matter what the user typed.
 */
export function filterSupervisorRows(rows, query) {
  const needle = query.trim().toLocaleLowerCase();
  if (needle === '') return rows;
  return rows.filter((row) => {
    if (row.kind !== 'agent') return true;
    return `${row.agent.key}\n${row.agent.name}\n${row.agent.description ?? ''}\n${row.agent.url}`
      .toLocaleLowerCase().includes(needle);
  });
}

/** One visible line pair (lead + detail) for a row. */
function rowLines(row, workers) {
  if (row.kind === 'local') {
    return [`Local DSH fan-out (default)`, `${String(workers)} concurrent subagents in this workspace`];
  }
  if (row.kind === 'all') {
    return [`All A2A agents`, 'every verified agent above, concurrently'];
  }
  const agent = row.agent;
  const detail = [
    agent.url,
    agent.version === undefined ? undefined : `v${agent.version}`,
    agent.skills === undefined || agent.skills.length === 0 ? undefined : `skills: ${agent.skills.join(', ')}`,
    agent.streaming === true ? 'streaming' : undefined,
  ].filter(part => part !== undefined).join(' · ');
  return [`${agent.key}${agent.name === agent.key ? '' : ` (${agent.name})`}`
    + `${agent.description === undefined ? '' : ` — ${agent.description.split('\n', 1)[0]}`}`, detail];
}

/**
 * Build the picker component.
 *
 * @param options.agents - verified A2A agents (empty renders the local row only).
 * @param options.workers - concurrency the local row stands for.
 * @param options.task - the task text, shown so the choice has context.
 * @param options.height - terminal rows, read on every render.
 * @param options.style - `dim`/`accent`/`selected`/`warning` text helpers.
 * @param options.requestRender - repaint hook from the OMP view host.
 * @param options.done - receives `{ kind: 'local' | 'all' }` or `{ kind: 'agent', key }`; `undefined` on cancel.
 */
export function createSupervisorPicker(options) {
  const { agents = [], workers = 3, task = '', height = () => 24, done, requestRender = () => {}, style } = options;
  let query = '';
  let selectedIndex = 0;
  const rows = supervisorRows(agents);

  const visible = () => filterSupervisorRows(rows, query);
  const clamp = () => {
    const count = visible().length;
    if (count === 0) selectedIndex = 0;
    else if (selectedIndex >= count) selectedIndex = count - 1;
    else if (selectedIndex < 0) selectedIndex = 0;
  };
  const chosen = () => {
    const row = visible()[selectedIndex];
    if (row === undefined) return undefined;
    if (row.kind === 'local') return { kind: 'local' };
    if (row.kind === 'all') return { kind: 'all' };
    return { kind: 'agent', key: row.key };
  };

  function handleInput(data) {
    const key = decodeKey(data);
    if (key === undefined) return;
    if (key.startsWith('text:')) {
      query = `${query}${key.slice('text:'.length)}`.slice(0, MAX_QUERY_CHARS);
      selectedIndex = 0;
      requestRender();
      return;
    }
    switch (key) {
      case 'up':
        selectedIndex = visible().length === 0 ? 0 : (selectedIndex + visible().length - 1) % visible().length;
        break;
      case 'down':
        selectedIndex = visible().length === 0 ? 0 : (selectedIndex + 1) % visible().length;
        break;
      case 'backspace':
        query = query.slice(0, -1);
        selectedIndex = 0;
        break;
      case 'escape':
        if (query !== '') {
          query = '';
          selectedIndex = 0;
          break;
        }
        done(undefined);
        return;
      case 'enter': {
        const row = chosen();
        if (row !== undefined) {
          done(row);
          return;
        }
        break;
      }
      case 'ctrl+c':
        done(undefined);
        return;
      default:
        return;
    }
    clamp();
    requestRender();
  }

  function render(width) {
    const w = Math.max(20, width);
    const items = visible();
    clamp();
    const lines = [
      '',
      `  ${style.selected(clip(`Supervisor · ${String(agents.length)} A2A agent${agents.length === 1 ? '' : 's'} verified`, w - 2))}`,
    ];
    if (task !== '') lines.push(`  ${style.dim(clip(`Task: ${task.split('\n', 1)[0]}`, w - 2))}`);
    lines.push('');
    const budget = Math.max(1, Math.min(10, Math.floor((height() - CHROME_ROWS) / 2)));
    const start = Math.max(0, Math.min(selectedIndex - Math.floor(budget / 2), items.length - budget));
    const end = Math.min(items.length, start + budget);
    for (let index = start; index < end; index += 1) {
      const row = items[index];
      const active = index === selectedIndex;
      const [lead, detail] = rowLines(row, workers);
      lines.push(`  ${active ? style.selected(clip(`❯ ${lead}`, w - 2)) : clip(`  ${lead}`, w - 2)}`);
      lines.push(`  ${style.dim(clip(`    ${detail}`, w - 2))}`);
    }
    if (items.length === 0) lines.push(`  ${style.warning('No agent matches this search.')}`);
    if (query !== '') lines.push('', `  ${style.dim(clip(`⌕ ${query}`, w - 2))}`);
    lines.push('');
    lines.push(`  ${style.dim(clip('↑/↓ move  •  type to filter  •  ⏎ run  •  ⎋ cancel', w - 2))}`);
    return lines;
  }

  function dispose() {}

  return { render, handleInput, dispose };
}

/** Re-exported so the picker's row width can be asserted in tests. */
export { visibleWidth };
