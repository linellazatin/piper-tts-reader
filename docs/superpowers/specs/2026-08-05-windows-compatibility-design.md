# Windows Compatibility Design

**Date:** 2026-08-05
**Status:** Approved

## Problem

piper-reader works on Linux and macOS but not on Windows. The blockers are:

| Layer | Issue |
|---|---|
| `piper-reader` script | Bash script — no bash on Windows by default. All tools inside (`sed`, `perl`, `sox`, `aplay`/`play`, `curl`, `mktemp`) are Unix-only. |
| `extension.js` — pause/resume | `process.kill(-pgid, 'SIGSTOP'/'SIGCONT')` are POSIX signals. Windows has no equivalent. Negative PID (process group kill) is also POSIX-only. |
| `extension.js` — stop/cleanup | `spawn('pkill', ...)` is Unix-only. |
| `extension.js` — spawn | `detached: true` creates a new console window on Windows instead of a process group. |
| Audio tools | `aplay`/`play` (sox) are Linux/macOS tools with no Windows equivalent. |

## Goals

- Full feature parity on Windows: pause/resume (mid-audio), tempo, gain, WAV save, voice download.
- Replace sox with ffmpeg everywhere (Linux, macOS, Windows) — ffmpeg is cross-platform and covers all the same audio processing.
- No new runtime dependency for users: Node.js is already required (VS Code extension).

## Architecture

The bash script (`piper-reader`) is replaced entirely by a Node.js CLI (`piper-reader.js`). The extension spawns it as a child process and communicates via stdin IPC instead of POSIX signals.

```
extension.js
    └─ spawn: node piper-reader.js [args]
                    ├─ stdin  ← IPC commands (pause / resume / stop)
                    └─ stderr → progress / status messages

piper-reader.js
    └─ for each paragraph:
           piper → ffmpeg → ffplay
           (Node.js owns all three child processes and the pipes between them)
```

All platform-specific logic lives inside `piper-reader.js`. `extension.js` becomes fully platform-agnostic.

## Audio Pipeline

For each paragraph, three child processes are spawned and wired together using Node.js stream `.pipe()`:

```
piper --output-raw [args]
    stdout → ffmpeg stdin

ffmpeg -f s16le -ar SAMPLE_RATE -ac 1 -i pipe:0
       -af "afade=t=in:d=0.01,volume=SOX_GAINdB,atempo=TEMPO"
       -f wav pipe:1
    stdout → ffplay stdin

ffplay -nodisp -autoexit -f wav -i pipe:0
```

ffmpeg replaces all sox processing:
- `sox ... gain N`         → `volume=NdB`
- `sox ... tempo X`        → `atempo=X`
- `sox ... fade t 0.01`    → `afade=t=in:d=0.01`

The script waits for ffplay to exit before starting the next paragraph.

### WAV Save Mode

Instead of piping to ffplay, per-paragraph raw PCM from piper is collected into temp files. After all paragraphs, a single ffmpeg concat pass assembles the final WAV with tempo/gain applied.

## Pause / Resume

`piper-reader.js` holds a module-level reference to the active ffplay child process. Suspending ffplay is sufficient — the OS pipe buffer fills and naturally backpressures ffmpeg and piper to stall, freezing the entire pipeline without needing to suspend all three processes.

Platform-specific suspension:

| Platform | Pause | Resume |
|---|---|---|
| Linux / macOS | `process.kill(ffplay.pid, 'SIGSTOP')` | `process.kill(ffplay.pid, 'SIGCONT')` |
| Windows | suspend ffplay process via `ntsuspend` npm package (wraps `NtSuspendProcess`) or PowerShell fallback if Electron ABI prebuilds are unavailable | resume via same mechanism |

The executor evaluates `ntsuspend` first (preferred — purpose-built, no subprocess overhead). If its Electron prebuilds are unreliable, fall back to a spawned PowerShell one-liner using kernel32 P/Invoke. The chosen approach is documented in `piper-reader.js` comments.

## Stdin IPC Protocol

`piper-reader.js` reads line-delimited commands from `process.stdin` via a `readline` interface. The interface stays open for the lifetime of the process.

| Command | Effect |
|---|---|
| `pause` | Suspend active ffplay process |
| `resume` | Resume active ffplay process |
| `stop` | Kill ffplay, ffmpeg, piper; `process.exit(0)` |

Progress back to the extension is written to stderr in the existing format:
```
\r[N/M] playing...
```

## Selection Mode Fix

Currently the extension writes selected text to the bash script's stdin then calls `.end()`, closing stdin. This is incompatible with keeping stdin open for IPC.

Fix: write the selection to a temp file (`os.tmpdir()` + unique name), pass its path as the input file argument, and delete the file on process exit. This makes selection and file modes identical from the script's perspective, and frees stdin for IPC on all invocations.

## Config Parsing

The `piper-reader.conf` format (`KEY=value`, `#` comments) is preserved exactly. `piper-reader.js` parses it with a regex:

```js
const match = line.match(/^([A-Z_]+)\s*=\s*(.*?)\s*$/);
```

Config lookup order (same as bash script):
1. `PIPER_READER_CONFIG` env var (if set)
2. `<script-dir>/piper-reader.conf`
3. `~/.config/piper-reader/config`

The `PIPER_BIN` env var (set by the extension via `buildEnv`) overrides the piper executable path.

## Extension.js Changes

**Remove:**
- `pausedPgid` variable and all pgid tracking
- `process.kill(-pgid, 'SIGSTOP'/'SIGCONT'/'SIGTERM')`
- `spawn('pkill', ...)`
- `detached: true` on all spawn calls

**Add:**
- `isPaused` boolean replaces `pausedPgid`
- `activeProc.stdin.write('pause\n' / 'resume\n' / 'stop\n')` for all three commands
- Script invocation via `spawn(process.execPath, [scriptPath, ...args], ...)` — uses Electron's own Node binary, guaranteed on PATH on all platforms
- Temp file creation and cleanup for selection mode
- `require('os')` for `os.tmpdir()`

**Save command:** same invocation change; remove `detached: true` and `proc.unref()`.

## File Changes Summary

| File | Change |
|---|---|
| `piper-reader.js` | New — replaces `piper-reader` bash script entirely |
| `extension.js` | Modified — stdin IPC, remove signal/pgid code, selection temp file, new spawn invocation |
| `package.json` | Modified — add Windows process-suspend dep (if native addon chosen), bump version |
| `piper-reader` | Kept — still works for existing Unix standalone CLI users; marked deprecated in README |
| `piper-reader.conf` / `.sampleconf` | Unchanged — format fully backward compatible |
| `README.md` | Updated — Windows setup section, ffmpeg replaces sox, bash script deprecation note |

## Dependencies

- **ffmpeg** (includes ffplay): required on all platforms. Users install it themselves.
  - Linux: package manager (`apt`, `pacman`, etc.)
  - macOS: `brew install ffmpeg`
  - Windows: `winget install ffmpeg`, Chocolatey, or manual download
- **piper binary**: unchanged — users install the official piper-tts binary for their platform.
- **ntsuspend** (Windows only, conditional): npm package for process suspension. Added to `package.json` if Electron prebuilds are confirmed available; otherwise replaced by PowerShell fallback with no npm dependency.
