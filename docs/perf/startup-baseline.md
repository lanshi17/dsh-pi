# Startup baseline

`scripts/measure-startup.mjs` measures how long the interactive app takes to
become usable. It launches the real entry (`bin/dsh-pi`), not a mock, and stops
at a readiness marker the app already emits, so an optimisation can be checked
against the same wall clock before and after.

## What the harness runs

Each launch is a full app start through `script(1)` (a real pseudo-terminal, the
same technique `test/app-boot.test.ts` uses):

```
spawn script(1)
  └─ node bin/dsh-pi
       └─ dsh --profile dsh-pi
            └─ dsh-pi host row, agent loop, in-tree terminal
                 └─ prompt: "dsh >"

The deprecated target inserts OMP in front of the same profile (`--target omp`).
```

The measured interval starts immediately before spawning the pseudo-terminal and
ends at the first matching output on the merged stdout/stderr. The harness then
kills the app's whole process group; shutdown is **not** part of the number.

Not covered by the measurement:

- install time, `pnpm install`, `dsh-pi setup`, and the first profile
  composition after setup;
- the first prompt, provider requests, or any network round trip;
- automatic DSH update checks — the harness injects `DSH_PI_AUTO_UPDATE=0`
  unless the caller already set it, because an npm lookup is not startup work;
- terminal rendering after the readiness row (the app keeps painting).

## Readiness signals

The app has no HTTP health endpoint during boot: its stats and collab servers
start on the `/stats` and `/collab` commands, long after the TUI is usable.
`--ready-port host:port` is therefore only useful for a wrapper or deployment
that exposes such an endpoint; it is not the default.

| mode | marker | meaning |
| --- | --- | --- |
| `--target terminal` (default) | `dsh >` | The in-tree terminal is interactive. |
| `--target omp` | `DSH: (?!connecting\|unavailable)\S` | OMP is mounted and has a live DSH session with a selected route. |
| `--target omp --ready-preset frontend` | `DSH: connecting` | OMP has mounted and started the DSH bridge; the session need not be ready yet. |
| `--ready <regex>` | caller-supplied | Matched per line (`m` flag) after ANSI/control-sequence stripping. |
| `--ready-port <host:port>` | TCP connect | For deployments that expose a health port; polled every 25 ms. |

A useful breakdown without changing the app:

```sh
# spawn → OMP mounted, bridge starting
node scripts/measure-startup.mjs --target omp --ready-preset frontend --runs 20

# spawn → DSH session ready (default)
node scripts/measure-startup.mjs --runs 20
```

The difference between the two medians is the DSH profile boot plus the bridge
handshake. The `frontend` marker is stable in the extension; it is an internal
status row, so a future frontend refactor can rename it — re-check the preset
when upgrading `omp`/`dsh-pi`.

Limitations: the marker is UI text, so it depends on the frontend actually
rendering. That is intentional — a startup that never draws a usable screen is
not ready. Trailing ANSI styling does not matter because sequences are stripped
before matching.

## Cold versus warm

Every invocation always performs exactly one **cold** launch first, then the
`--runs` measured **warm** launches (default 10; total launches = `runs + 1`).

- **cold**: the first launch after the harness process starts. It pays for
  filesystem cache misses and, on a freshly created profile, one-time profile
  composition. It is reported separately and excluded from the warm statistics.
- **warm**: launches 2..`runs + 1` in the same invocation, with the same `DSH_HOME`,
  profile, working directory and readiness marker. The cold launch has already
  populated the file caches these launches read.

The page cache cannot be dropped without root, so "cold" is **not** a
machine-cold boot; it is the first launch of this measurement session. Compare
cold numbers only between sessions that started from a comparable machine
state. Compare optimisation results on warm medians, and regenerate the cold
number on the same machine when it matters.

Run the harness once after `dsh-pi setup` (or after changing `DSH_HOME`) so the
profile has been composed before recording a baseline; otherwise the first
launch also pays for that one-time work.

## Prerequisites

- Linux or macOS with `script(1)` (util-linux or BSD). Windows is rejected with
  exit code 2 because the TUI needs a POSIX pseudo-terminal.
- Node `^22.19` or `>=24` and `dsh` (0.2.2-rc.5 or newer on the 0.2 line), or
  `DSH_PI_DSH`.
- A built checkout: `lib/` must be at least as new as `src/`. The harness
  preflight refuses to measure a stale build because `bin/dsh-pi` would run an
  inline `tsc` on the first launch and the number would be a build time. Run
  `pnpm build` first. `--allow-stale-build` exists for deliberately measuring
  that path; do not use it for optimisation comparisons.
- `$DSH_HOME/profiles/dsh-pi` exists and links this checkout (run `dsh-pi
  setup` once), and `$DSH_HOME` is writable.
- A configured default model route. Credentials are only needed for an actual
  prompt. For `--target omp`, the `bridge` marker is the same ready route and
  `frontend` stops when OMP has mounted and started the bridge.

In a sandbox where `$DSH_HOME` is read-only, point it at a writable seeded copy
(the measured app must be able to write `profiles/dsh-pi/cordis.yml`):

```sh
export DSH_HOME="$PWD/.dsh-pi/tmp-tests/startup-bench-home"
mkdir -p "$DSH_HOME/profiles"
cp -a ~/.dsh/profiles/dsh-pi "$DSH_HOME/profiles/"
cp -a ~/.dsh/.credentials.yaml "$DSH_HOME/" 2>/dev/null || true
# An absolute link survives the move; the original profile's link is relative.
ln -sfn "$PWD" "$DSH_HOME/profiles/dsh-pi/node_modules/@deepseek-harness-pi/dsh-pi"
ln -sfn "$PWD" "$DSH_HOME/profiles/dsh-pi/node_modules/dsh-pi"
```

The normal way remains `DSH_HOME=/some/writable/place dsh-pi setup`.

## Running

```sh
# default: 1 cold + 10 warm launches, human-readable report
node scripts/measure-startup.mjs

# machine-readable, with a file for later comparison
node scripts/measure-startup.mjs --json --out /tmp/startup.json

# compare with the recorded baseline; nonzero on a >15% warm-median regression
node scripts/measure-startup.mjs --baseline docs/perf/startup-terminal-0.15.json --max-regression 15

# frontend-only phase
node scripts/measure-startup.mjs --target omp --ready-preset frontend
```

Useful options (`--help` has the full list):

| option | default | purpose |
| --- | --- | --- |
| `--runs <n>` | 10 | measured warm launches; one cold launch is always added |
| `--timeout <ms>` | 120000 | readiness timeout per launch |
| `--launcher <path>` | `bin/dsh-pi` | Node entry to spawn |
| `--ready <regex>` / `--ready-preset` | bridge | readiness condition |
| `--ready-port <host:port>` | off | TCP readiness instead of log text |
| `--env KEY=VALUE` / `--env KEY` | — | set/unset an app env var |
| `--cwd <dir>` | this checkout | app working directory |
| `--json` / `--out <file>` | off | result JSON to stdout / to a file |
| `--baseline <file>` / `--max-regression <pct>` | off | compare and gate |
| `--label <text>` | — | note stored in JSON |

Exit codes: `0` success; `1` a launch failed (timeout, early exit, spawn
error); `2` usage/preflight/baseline error; `3` warm median exceeded
`--max-regression`. A failure prints the run number, exact command, readiness
condition, process exit, the last 40 lines of app output and a hint for the
common causes (unwritable `DSH_HOME`, a dead DSH bridge, missing `script`/`dsh`/
`omp`). In `--json` mode the same information is still emitted as a JSON object
(`ok: false`, `error`, `errorRun`, `errorOutput`) after the diagnostics on
stderr, so pipelines can classify the failure.

## Recorded baselines

Current baseline file: [`docs/perf/startup-terminal-0.15.json`](startup-terminal-0.15.json)
(schema `dsh-pi/startup-benchmark@1`), recorded 2026-12-09.

Historical OMP-bridge baseline: [`docs/perf/startup-baseline.json`](startup-baseline.json),
recorded 2026-12-04.

| | value |
| --- | --- |
| commit | `ca0f1db` (dsh-pi 0.13.1), pre-optimisation build |
| build under test | frozen reference copy of `bin/`, `omp/`, `lib/`, `prompts/`, `skills/` |
| machine | 13th Gen Intel Core i5-13600K, 20 threads, 31 GiB RAM |
| OS / Node | Linux 7.0.0-43-generic / Node v24.14.1 |
| dsh | 0.2.2-rc.5 |
| readiness | `bridge` (`DSH: <provider>/<model>`), deprecated OMP target |
| DSH_HOME | disposable seeded profile, writable |
| app route | `commandcode/deepseek/deepseek-v4.1-flash` |

```
cold (1 launch)        3411.9 ms
warm (n=10)            min 3092.2 · median 3140.4 · max 3738.1
                       mean 3233.9 · stddev 215.9 ms
per-run warm (ms)      3092.2 3099.5 3103.4 3125.9 3126.8
                       3154.0 3160.2 3231.4 3507.9 3738.1
```

The baseline was recorded against a reference copy of the pre-optimisation
build because other workers were editing this checkout's `src/` at the same
time, and the shared `node_modules` had a dangling `typescript` link, so the
launcher would have run an inline build on every launch. The copy contained the
byte-identical `bin/`, `omp/`, `lib/`, `prompts/` and `skills/` from `ca0f1db`;
only absolute paths differed, and the startup path is the same code. Re-run the
command below on a quiescent checkout to re-record it in place.

For scale, an earlier 10-launch session against the working checkout while
other agents were building measured warm median `4248.2 ms` with a `15233.2 ms`
outlier. That spread is the cost of a busy machine, not normal startup; it is
why the pinned number comes from a quiet window and why small deltas need a
rerun.

## Interpreting a comparison

`--baseline` prints a table of cold, warm min, warm median and warm max. This
is the shape of the output (the numbers are from an earlier comparison session,
not the table above):

```
metric        baseline      current       delta
cold              3409.2       2571.8   -837.3 ms (-24.6%)
warm min          2509.8       2536.9   +27.2 ms (+1.1%)
warm median       2515.4       2548.9   +33.5 ms (+1.3%)
warm max          2521.1       2560.9   +39.8 ms (+1.6%)
```

Positive deltas mean slower. Percentages are relative to the baseline value.
Only warm median is gated by `--max-regression`; cold is too sensitive to
machine state to gate on.

Rules for a trustworthy comparison:

- same machine, same CPU/thermal state, same `DSH_HOME`, same profile, same
  selected model route, same checkout;
- no concurrent builds, installs or test suites — this repository's own
  fan-out runs are enough to double a median;
- compare medians from at least 10 warm launches; if the difference is smaller
  than the recorded spread (stddev, and the max-run outliers above), run three
  sessions and compare the medians before calling it a regression;
- regenerate the baseline after upgrading `dsh`, Node, or the profile's
  bundle/model configuration, because all of them change boot work.

## Regenerating the baseline

```sh
pnpm build
node scripts/measure-startup.mjs --runs 10 --json --out docs/perf/startup-terminal-0.15.json \
  --label "baseline $(date -I) $(uname -m)"
```

Run it on a quiescent checkout: builds, installs and test suites running in
parallel are large enough to move the median by more than any of the
optimisations this baseline exists to measure.

```sh
# quick sanity check against the first baseline
node scripts/measure-startup.mjs --baseline docs/perf/startup-terminal-0.15.json
```

Commit the result together with the table above. The JSON keeps the command,
readiness condition, environment, every launch, and the cold/warm aggregates,
so a later run can say exactly what moved.


## Baseline: terminal vs omp bridge (0.15.0)

Measured 2026-12-09 on the flip branch, same machine, `--runs 3`, fake-free
profile against the live default route. Readiness semantics are comparable:
both stop when the user can type and the session is live.

| path | readiness signal | warm median | cold |
| --- | --- | --- | --- |
| `dsh-pi` (default terminal) | `dsh >` prompt | **1448 ms** | 1438 ms |
| `dsh-pi omp` (deprecated bridge, removed) | `DSH: <provider>/<model>` | 2533 ms | 2489 ms |

The OMP bridge path was removed in the DSH-only cutover; the OMP rows are
historical measurements from 0.15.0.

The in-tree terminal reaches a usable prompt in roughly 57% of the time the
bridge needs — one fewer process layer and no stdio round trip before the
first paint. This measurement is the quantitative justification for the flip:
the direct `terminal → DSH` path is not just architecturally cleaner, it is
measurably faster at the same readiness semantics.

The harness gained `--target terminal|omp` in 0.15.0; the OMP target and its
`frontend`/`bridge` presets were removed with the bridge, leaving `terminal`
with the `dsh\s+>` prompt preset as the only target. Raw data for the terminal
path: `startup-terminal-0.15.json`.
