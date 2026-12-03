/**
 * The `/resume` picker for the OMP terminal, modelled on the in-tree
 * terminal's `ResumePicker`: title with a position counter, a search box, a
 * workspace/all-workspaces scope line, `❯`-marked rows with their time and
 * pinned sessions first, an optional preview box and a key footer.
 *
 * The component is rendered by OMP as a custom view: `render(width)` returns
 * rows and `handleInput(data)` receives raw terminal bytes. Everything it needs
 * from the host (preview loader, pin toggle, clock) is injected, so the
 * behaviour is testable without an OMP process.
 */

import { formatSessionTime } from './dsh-sessions.mjs';

/** Preview rows the pane shows, matching the in-tree picker. */
export const PREVIEW_ROWS = 5;
/** Longest search query kept; the store is not a text editor. */
const MAX_QUERY_CHARS = 80;
/** Preview cache entries kept per open picker. */
const PREVIEW_CACHE_LIMIT = 32;

const BRACKETED_PASTE_START = '\x1b[200~';
const BRACKETED_PASTE_END = '\x1b[201~';

/** A CJK/fullwidth/emoji cell occupies two terminal columns. */
const WIDE = /[\u1100-\u115f\u2e80-\u303e\u3041-\u33ff\u3400-\u4dbf\u4e00-\u9fff\ua000-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]|[\u{1f300}-\u{1faff}]/u;

const SGR = /\x1b\[[0-9;]*m/gu;

function charWidth(char) {
  return WIDE.test(char) ? 2 : 1;
}

/** Strip SGR sequences so a styled row can be measured and clipped. */
export function visibleWidth(text) {
  let width = 0;
  for (const char of text.replace(SGR, '')) width += charWidth(char);
  return width;
}

/** Clip a row to `width` cells, adding an ellipsis when it had to cut. */
export function clip(text, width) {
  if (width <= 0) return '';
  const plain = text.replace(SGR, '');
  if (visibleWidth(plain) <= width) return text;
  let used = 0;
  let out = '';
  for (const char of plain) {
    const cells = charWidth(char);
    if (used + cells > width - 1) break;
    out += char;
    used += cells;
  }
  return `${out}…`;
}

/**
 * Decode one raw input chunk into a key name. Classic sequences and the
 * kitty/CSI-u forms both map to the same names; printable text comes back as
 * `text`.
 */
export function decodeKey(data) {
  if (data === '\r' || data === '\n' || data === '\x1b[13u') return 'enter';
  if (data === '\t' || data === '\x1b[9u') return 'tab';
  if (data === '\x1b' || data === '\x1b[27u') return 'escape';
  if (data === '\x7f' || data === '\b' || data === '\x1b[127u') return 'backspace';
  if (data === '\x10' || data === '\x1b[112;5u') return 'ctrl+p';
  if (data === '\x1bp' || data === '\x1b[112;3u') return 'alt+p';
  if (data === '\x03') return 'ctrl+c';
  if (data === '\x1b[5~') return 'page-up';
  if (data === '\x1b[6~') return 'page-down';
  const csi = /^\x1b\[(\d+(?:;\d+)*)?([ABCD])$/u.exec(data);
  if (csi !== null) return { A: 'up', B: 'down', C: 'right', D: 'left' }[csi[2]];
  const csiU = /^\x1b\[(\d+);(\d+)u$/u.exec(data);
  if (csiU !== null) {
    const code = Number(csiU[1]);
    const modifiers = Number(csiU[2]) - 1;
    if (code === 112 && (modifiers & 4) !== 0) return 'ctrl+p';
    if (code === 112 && (modifiers & 2) !== 0) return 'alt+p';
    if (code === 112) return 'text:p';
  }
  // A pasted or coalesced printable chunk arrives as one write.
  if (!/[\x00-\x1f\x7f]/u.test(data)) return `text:${data}`;
  return undefined;
}

/**
 * Build the picker component.
 *
 * @param options.sessions - sessions the picker may reopen, newest first.
 * @param options.workspace - workspace the current session belongs to.
 * @param options.pinned - session ids already pinned.
 * @param options.height - terminal height in rows, read on every render.
 * @param options.loadPreview - resolves one session's preview lines.
 * @param options.togglePin - flips one session's pin; resolves the new state.
 * @param options.done - receives the chosen session, or undefined on cancel.
 * @param options.requestRender - repaint hook from the OMP view host.
 * @param options.style - `dim`/`accent`/`selected`/`warning`/`error` text helpers.
 */
export function createResumePicker(options) {
  const {
    sessions, workspace, pinned = [], height = () => 24,
    loadPreview, togglePin, done, requestRender = () => {}, style,
  } = options;
  const pinnedIds = new Set(pinned);
  let query = '';
  let selectedIndex = 0;
  let scope = 'workspace';
  let previewMode = false;
  let previewId;
  let previewLines = [];
  let previewError = '';
  let previewLoading = false;
  let error = '';
  let message = '';
  let pasteBuffer;
  const cache = new Map();

  const byNewest = [...sessions].sort((left, right) => right.updatedAt - left.updatedAt
    || left.id.localeCompare(right.id));

  const all = () => [
    ...byNewest.filter(session => pinnedIds.has(session.id)),
    ...byNewest.filter(session => !pinnedIds.has(session.id)),
  ];
  const scoped = () => (scope === 'all' ? all() : all().filter(session => session.cwd === workspace));
  const filtered = () => {
    const needle = query.trim().toLocaleLowerCase();
    const rows = scoped();
    if (needle === '') return rows;
    return rows.filter(session => (session.title ?? '').toLocaleLowerCase().includes(needle)
      || session.id.toLocaleLowerCase().includes(needle)
      || (scope === 'all' && (session.cwd ?? '').toLocaleLowerCase().includes(needle)));
  };
  const selected = () => filtered()[selectedIndex];

  /** Rows above the list: a blank, the title, a blank, the search box, a blank and the scope lines. */
  const CHROME_ROWS = 10;
  /** The preview block: a blank, its heading, the box around the preview rows. */
  const PREVIEW_BLOCK_ROWS = PREVIEW_ROWS + 4;
  /** The blank line and the key footer under everything. */
  const FOOTER_ROWS = 2;
  const visibleRows = () => {
    // One row plus its detail line; the all-workspaces scope adds a workspace line.
    const rowHeight = scope === 'all' ? 3 : 2;
    const fixed = CHROME_ROWS + FOOTER_ROWS + (previewMode ? PREVIEW_BLOCK_ROWS : 0);
    return Math.max(1, Math.min(16, Math.floor(Math.max(1, height() - fixed) / rowHeight)));
  };

  const clampIndex = () => {
    const rows = filtered();
    if (rows.length === 0) selectedIndex = 0;
    else if (selectedIndex >= rows.length) selectedIndex = rows.length - 1;
    else if (selectedIndex < 0) selectedIndex = 0;
  };

  const ensurePreview = (force = false) => {
    if (!previewMode) return;
    const target = selected();
    if (target === undefined) {
      previewId = undefined;
      previewLines = [];
      previewError = '';
      previewLoading = false;
      return;
    }
    if (!force && target.id === previewId) return;
    previewId = target.id;
    previewLines = [];
    previewError = '';
    if (cache.has(target.id)) {
      previewLines = cache.get(target.id);
      previewLoading = false;
      return;
    }
    previewLoading = true;
    void loadPreview(target.id).then((lines) => {
      cache.set(target.id, lines);
      while (cache.size > PREVIEW_CACHE_LIMIT) cache.delete(cache.keys().next().value);
      if (previewId !== target.id) return;
      previewLines = lines;
      previewLoading = false;
      requestRender();
    }, (failure) => {
      if (previewId !== target.id) return;
      previewLoading = false;
      previewError = failure instanceof Error ? failure.message : String(failure);
      requestRender();
    });
  };

  const toggleSelectedPin = () => {
    const target = selected();
    if (target === undefined || togglePin === undefined) {
      error = 'Nothing to pin.';
      return;
    }
    const next = togglePin(target.id);
    if (next === undefined) {
      error = 'Pinning is unavailable.';
      return;
    }
    if (next) pinnedIds.add(target.id);
    else pinnedIds.delete(target.id);
    selectedIndex = Math.max(0, filtered().indexOf(target));
    message = next ? 'Pinned.' : 'Unpinned.';
    error = '';
  };

  const handlePaste = (data) => {
    const start = data.indexOf(BRACKETED_PASTE_START);
    if (pasteBuffer === undefined && start < 0) return false;
    if (pasteBuffer === undefined) {
      if (start > 0) handleInput(data.slice(0, start));
      pasteBuffer = data.slice(start + BRACKETED_PASTE_START.length);
    } else {
      pasteBuffer += data;
    }
    const end = pasteBuffer.indexOf(BRACKETED_PASTE_END);
    if (end < 0) return true;
    const pasted = pasteBuffer.slice(0, end);
    const rest = pasteBuffer.slice(end + BRACKETED_PASTE_END.length);
    pasteBuffer = undefined;
    appendQuery(pasted.replace(/[\x00-\x1f\x7f]/gu, ''));
    if (rest !== '') handleInput(rest);
    return true;
  };

  const appendQuery = (text) => {
    if (text === '') return;
    query = `${query}${text}`.slice(0, MAX_QUERY_CHARS);
    selectedIndex = 0;
    error = '';
    ensurePreview();
    requestRender();
  };

  function handleInput(data) {
    if (handlePaste(data)) return;
    const key = decodeKey(data);
    if (key === undefined) return;
    if (key.startsWith('text:')) {
      appendQuery(key.slice('text:'.length));
      return;
    }
    let changed = true;
    switch (key) {
      case 'up':
        selectedIndex = filtered().length === 0 ? 0 : (selectedIndex + filtered().length - 1) % filtered().length;
        break;
      case 'down':
        selectedIndex = filtered().length === 0 ? 0 : (selectedIndex + 1) % filtered().length;
        break;
      case 'page-up':
        selectedIndex = Math.max(0, selectedIndex - visibleRows());
        break;
      case 'page-down':
        selectedIndex = Math.min(Math.max(0, filtered().length - 1), selectedIndex + visibleRows());
        break;
      case 'backspace':
        if (query !== '') {
          query = query.slice(0, -1);
          selectedIndex = 0;
          error = '';
        }
        break;
      case 'tab':
        scope = scope === 'workspace' ? 'all' : 'workspace';
        query = '';
        selectedIndex = 0;
        error = '';
        break;
      case 'ctrl+p':
        previewMode = !previewMode;
        error = '';
        previewId = undefined;
        previewLines = [];
        previewError = '';
        if (previewMode) ensurePreview();
        break;
      case 'alt+p':
        toggleSelectedPin();
        break;
      case 'escape':
        if (query !== '') {
          query = '';
          selectedIndex = 0;
          error = '';
        } else {
          done(undefined);
          return;
        }
        break;
      case 'ctrl+c':
        done(undefined);
        return;
      case 'enter': {
        const target = selected();
        if (target === undefined) error = 'No session matches this search.';
        else {
          done(target);
          return;
        }
        break;
      }
      default:
        changed = false;
    }
    if (!changed) return;
    clampIndex();
    ensurePreview();
    requestRender();
  }

  function render(width) {
    const w = Math.max(20, width);
    const rows = filtered();
    clampIndex();
    const current = rows[selectedIndex];
    const position = current === undefined ? 0 : selectedIndex + 1;
    const scopeLabel = scope === 'workspace'
      ? `this workspace ${workspace.length > 0 ? workspace : '—'}`
      : `all workspaces (${String(all().length)})`;
    const otherScope = scope === 'workspace'
      ? `all workspaces (${String(all().length)})`
      : `this workspace (${String(all().filter(session => session.cwd === workspace).length)})`;
    // `│ ` + content + ` │` between the two-cell indent.
    const inner = Math.max(1, w - 6);
    const lines = [
      '',
      `  ${style.selected(clip(`Resume Session · ${String(position)}/${String(rows.length)}`, w - 2))}`,
      '',
      `  ${style.dim(`╭${'─'.repeat(Math.max(1, w - 4))}╮`)}`,
      `  ${style.dim('│')} ${clip(`⌕ ${query}`, inner).padEnd(inner)} ${style.dim('│')}`,
      `  ${style.dim(`╰${'─'.repeat(Math.max(1, w - 4))}╯`)}`,
      '',
      `  ${style.accent(clip(scopeLabel, w - 2))}`,
      `  ${style.dim(clip(`⇥ ${otherScope}`, w - 2))}`,
      '',
    ];
    const budget = visibleRows();
    const start = Math.max(0, Math.min(selectedIndex - Math.floor(budget / 2), rows.length - budget));
    const end = Math.min(rows.length, start + budget);
    for (let index = start; index < end; index += 1) {
      const session = rows[index];
      const active = index === selectedIndex;
      const star = pinnedIds.has(session.id) ? '★ ' : '';
      const title = session.title === undefined || session.title === '' ? 'Untitled session' : session.title;
      const lead = clip(`${active ? '❯' : ' '} ${star}${title}`, w - 2);
      lines.push(`  ${active ? style.selected(lead) : lead}`);
      lines.push(`  ${style.dim(clip(`  ${formatSessionTime(session.updatedAt)} · ${session.id}`, w - 2))}`);
      if (scope === 'all') lines.push(`  ${style.dim(clip(`  ${session.cwd ?? 'no workspace'}`, w - 2))}`);
    }
    if (rows.length === 0) lines.push(`  ${style.warning(clip('No session matches this search.', w - 2))}`);
    if (previewMode) {
      const heading = previewId === undefined ? 'Preview' : `Preview · ${rows[selectedIndex]?.title ?? previewId}`;
      lines.push(
        '',
        `  ${style.dim(clip(heading, w - 2))}`,
        `  ${style.dim(`╭${'─'.repeat(Math.max(1, w - 4))}╮`)}`,
      );
      const body = [];
      if (previewLoading) body.push('loading preview…');
      else if (previewError !== '') body.push(previewError);
      else if (previewLines.length === 0) body.push('no messages yet');
      else body.push(...previewLines.slice(-PREVIEW_ROWS));
      while (body.length < PREVIEW_ROWS) body.unshift('');
      for (const line of body.slice(-PREVIEW_ROWS)) {
        lines.push(`  ${style.dim('│')} ${clip(line, inner).padEnd(inner)} ${style.dim('│')}`);
      }
      lines.push(`  ${style.dim(`╰${'─'.repeat(Math.max(1, w - 4))}╯`)}`);
    }
    if (error !== '') lines.push('', `  ${style.error(clip(error, w - 2))}`);
    else if (message !== '') lines.push('', `  ${style.dim(clip(message, w - 2))}`);
    lines.push('');
    const footer = [
      'type to search', '↑/↓ move', '⇥ scope',
      '⌃P preview', togglePin === undefined ? undefined : '⌥P pin',
      '⏎ resume', '⎋ clear/close',
    ].filter(part => part !== undefined).join('  •  ');
    lines.push(`  ${style.dim(clip(footer, w - 2))}`);
    return lines;
  }

  function dispose() {}

  return { render, handleInput, dispose };
}
