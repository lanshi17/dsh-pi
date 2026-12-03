/**
 * The dsh-pi startup brand for the OMP terminal.
 *
 * oh-my-pi's welcome card is its own artwork — a 12×5 block mark beside the
 * half-block `omp` wordmark — and the frontend config disables that card so
 * its tips and version never advertise the wrong product. dsh-pi draws the
 * same lockup itself, with DSH's full name: the mark on oh-my-pi's
 * pink→violet→cyan diagonal gradient, a two-line `DeepSeek Harness` wordmark,
 * and the dsh-pi version. The extension mounts the rows above the editor; the
 * first prompt, or a guide command like `/help`, replaces them.
 */

/** The oh-my-pi block mark. */
const MARK = [
  '████████████',
  '   ██  ██   ',
  '   ██  ██   ',
  '   ▒▒  ██   ',
  '       ██   ',
];

/** Visible columns of {@link MARK}. */
const MARK_WIDTH = 12;

/** The two-line wordmark set beside the mark. */
const WORDMARK = ['DeepSeek', 'Harness'];

/** Columns between the mark and the wordmark. */
const LOCKUP_GAP = 4;

/** Gradient stops along the diagonal (truecolor). */
const STOPS = [
  [248, 79, 204],
  [147, 98, 244],
  [0, 219, 228],
];

/** The same gradient on the 256-color palette, oh-my-pi's ramp. */
const RAMP_256 = [206, 170, 134, 99, 69, 74, 44];

/** Foreground SGR of the gradient at diagonal position `t`. */
function markSgr(x, y, depth) {
  const spanX = Math.max(1, MARK_WIDTH - 1);
  const spanY = Math.max(1, MARK.length - 1);
  const t = (x / spanX + y / spanY) / 2;
  if (depth === 'truecolor') {
    const at = t * (STOPS.length - 1);
    const index = Math.min(STOPS.length - 2, Math.floor(at));
    const fraction = at - index;
    const from = STOPS[index];
    const to = STOPS[index + 1];
    const channels = [0, 1, 2].map(channel =>
      Math.round(from[channel] + (to[channel] - from[channel]) * fraction));
    return `\x1b[38;2;${channels.join(';')}m`;
  }
  const index = Math.min(RAMP_256.length - 1, Math.max(0, Math.round(t * (RAMP_256.length - 1))));
  return `\x1b[38;5;${RAMP_256[index]}m`;
}

/** Paint one mark row cell by cell; spaces stay unpainted so they cost no SGR. */
function paintMark(row, y, depth) {
  if (depth === 'none') return row;
  let painted = '';
  for (let x = 0; x < row.length; x += 1) {
    const cell = row[x];
    painted += cell === ' ' ? cell : `${markSgr(x, y, depth)}${cell}`;
  }
  return `${painted}\x1b[39m`;
}

/** Wrap `text` in one SGR pair, unless color is off or the text is empty. */
function styled(text, sgr, depth) {
  if (text === '' || depth === 'none') return text;
  return `\x1b[${sgr}m${text}\x1b[0m`;
}

/** Left padding that centers `length` visible columns in `usable`. */
function center(length, usable) {
  return ' '.repeat(Math.max(0, Math.floor((usable - length) / 2)));
}

/**
 * Greedy word wrap for plain footer text; a word wider than `width` is split
 * at the boundary rather than cut by the host.
 */
function wrap(text, width) {
  const limit = Math.max(1, width);
  const words = text.split(/\s+/u).filter(word => word !== '');
  const lines = [];
  let line = '';
  const pushWord = word => {
    let rest = word;
    while (rest.length > limit) {
      lines.push(rest.slice(0, limit));
      rest = rest.slice(limit);
    }
    line = rest;
  };
  for (const word of words) {
    if (line === '') {
      pushWord(word);
    } else if (line.length + 1 + word.length <= limit) {
      line += ` ${word}`;
    } else {
      lines.push(line);
      pushWord(word);
    }
  }
  if (line !== '') lines.push(line);
  return lines;
}

/**
 * The mark and wordmark block, centered; empty below the mark's own width.
 * Mirrors oh-my-pi's fallbacks: the mark alone when the wordmark does not
 * fit, nothing when the mark itself does not.
 */
function lockup(usable, version, depth) {
  if (usable < MARK_WIDTH) return [];
  const marks = MARK.map((row, y) => paintMark(row, y, depth));
  const versionLine = version === '' ? '' : `v${version}`;
  const wordWidth = Math.max(...WORDMARK.map(line => line.length));
  const rightWidth = Math.max(wordWidth, versionLine.length);
  const blockWidth = MARK_WIDTH + LOCKUP_GAP + rightWidth;
  if (usable < blockWidth) {
    const rows = marks.map(row => `${center(MARK_WIDTH, usable)}${row}`);
    if (versionLine !== '') {
      rows.push(`${center(versionLine.length, usable)}${styled(versionLine, '2', depth)}`);
    }
    return rows;
  }
  // The wordmark starts on the mark's third row and the version sits under
  // it, the lockup the in-tree terminal has always drawn.
  const right = [
    '',
    '',
    styled(WORDMARK[0], '1', depth),
    styled(WORDMARK[1], '1', depth),
    styled(versionLine, '2', depth),
  ];
  const gap = ' '.repeat(LOCKUP_GAP);
  const pad = center(blockWidth, usable);
  return marks.map((row, y) => `${pad}${row}${gap}${right[y] ?? ''}`);
}

/** The dim, italic hint and the plain setup lines under the lockup. */
function footer(usable, { hint, details }, depth) {
  const lines = [];
  for (const detail of details ?? []) {
    for (const line of wrap(detail, usable)) {
      lines.push(`${center(line.length, usable)}${line}`);
    }
  }
  if (hint !== undefined && hint !== '') {
    for (const line of wrap(hint, usable)) {
      lines.push(`${center(line.length, usable)}${styled(line, '2;3', depth)}`);
    }
  }
  return lines;
}

/**
 * Render the startup brand as extension-widget rows.
 * @param width Terminal columns the widget may draw.
 * @param options.version dsh-pi version without the `v`; empty hides it.
 * @param options.depth Color depth of the mark: `truecolor`, `ansi256`, or
 *   `none` for plain rows.
 * @param options.hint One dim hint line under the lockup (the start hint).
 * @param options.details Plain lines under the lockup (credential setup).
 * @returns Rows, already centered and one cell in; empty when nothing fits.
 */
export function welcomeLines(width, options = {}) {
  const { version = '', depth = 'truecolor', hint, details } = options;
  const usable = Math.max(0, (Number.isFinite(width) ? Math.floor(width) : 0) - 2);
  if (usable === 0) return [];
  const lines = [
    ...lockup(usable, version, depth),
    ...footer(usable, { hint, details }, depth),
  ];
  return lines.map(line => ` ${line}`);
}
