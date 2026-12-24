# Third-party notices

dsh-pi is MIT-licensed. The bundled skills under `skills/` are adapted from
[oh-my-pi](https://github.com/can1357/oh-my-pi), which is MIT-licensed:

- `skills/system-prompts/SKILL.md`
- `skills/semantic-compression/SKILL.md`
- `skills/tool-prompt-optimization/SKILL.md`

The adaptations remove oh-my-pi-specific commands (`omp compress`), probe
scripts, and local paths so the instructions stand alone inside DeepSeek
Harness. The substantive prompt-authoring and compression rules are unchanged.

The magic-keyword behavior (`ultrathink`, `chillax`, `orchestrate`,
`workflowz`, `jevify`) in `src/magic-keywords.ts` is adapted from oh-my-pi's
magic-keywords feature; the notice wording is dsh-pi's own.

Curated memory (`src/memory.ts`, `src/memory-tool.ts`) adapts the *idea* of
oh-my-pi's project-scoped memory — durable facts injected as heuristic context
— to a small JSONL store. It does not port oh-my-pi's extraction,
consolidation or recall pipeline. The non-prose mask
(fenced code, inline code spans, HTML/XML elements) follows oh-my-pi's
`markdown-prose` matcher so a keyword in code never triggers a notice.

The terminal front door under `src/terminal/` is adapted from DeepSeek
Harness's former terminal application (`@deepseek-ai/dsh-tui` in the
[deepseek-harness](https://github.com/deepseek-ai/deepseek-harness)
repository), MIT-licensed, Copyright (c) 2026 DeepSeek. It was removed
upstream and is maintained here as dsh-pi's own renderer, integrated with the
published DSH service API.

The terminal renders through
[`@oh-my-pi/pi-tui`](https://github.com/can1357/oh-my-pi/tree/main/packages/tui)
(MIT-licensed), the terminal rendering library from oh-my-pi.
The published package includes the licenses of the bundled terminal modules in
`lib/omp-tui.LICENSE.txt`.

The compatibility bundle also uses the pure Vim state machine and combined
slash/file autocomplete modules from
[`@oh-my-pi/pi-coding-agent`](https://github.com/can1357/oh-my-pi/tree/main/packages/coding-agent)
(MIT-licensed). Its license is included in `lib/omp-tui.LICENSE.txt`.

The bundled OMP loader uses the MIT-licensed `@oh-my-pi/pi-natives` package.
The package manager installs the corresponding upstream platform binary.
See `@oh-my-pi/pi-natives/THIRD-PARTY-NOTICES.txt` for its dependencies.
The local Rust module in `native/src` only probes the macOS Command key.

The visual identity adapts oh-my-pi's palette values from
`packages/tui/src/theme/data/{dark,light}.json`, the block mark and gradient
stops, the welcome-card lockup (gradient mark, wordmark, version, rotating
tip), the welcome-tip format and copy, and the status-bar segment order. The
wordmark text is DeepSeek Harness, not oh-my-pi's.

oh-my-pi license:

```
MIT License

Copyright (c) 2025 Mario Zechner
Copyright (c) 2025-2026 Can Bölük
Copyright (c) 2026 Stencil Labs, Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
