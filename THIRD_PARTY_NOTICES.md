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
`workflowz`) in `src/magic-keywords.ts` is adapted from oh-my-pi's
magic-keywords feature; the notice wording is dsh-pi's own.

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
