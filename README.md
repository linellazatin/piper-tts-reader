# piper-reader

Read any text or markdown file aloud using [piper-tts](https://github.com/OHF-voice/piper1-gpl) - a fast, local, offline text-to-speech engine. Available as a VSCodium/VS Code extension and a standalone CLI script.

## Features

- Reads plain text and markdown files aloud via piper-tts (own installation, called via wrapper)
- Strips markdown syntax before speaking (no asterisks, hashes, or bracket noise)
- Paragraph-by-paragraph generation with progress display
- Pitch-preserving speed control via ffmpeg (settings)
- Pause and resume playback at the exact audio position
- Save output to WAV file
- Download voice models directly from Hugging Face
- VSCodium/VS Code extension with context-aware tab menu (no keyboard shortcuts for now, sorry!)

> - ![Screenshot - Tab menu](samples/ss-tab-menu.png)
> - ![Screenshot - Reader settings](samples/ss-settings.png)
> - ![Screenshot - Reader playing](samples/ss-reader-status-01.png)
> - ![Screenshot - Reader paused](samples/ss-reader-status-02.png)
> - ![Screenshot - Reader playing- CLI](samples/ss-reader-status-cli.png)

## Platform Compatibility

| Platform | Status | Notes |
|---|---|---|
| Linux | Supported | Requires `ffmpeg` and `piper-tts` (`pip install piper-tts`) |
| macOS | Supported | Requires `brew install ffmpeg` and `pip install piper-tts` |
| Windows | Supported (0.1.0+) | Requires piper binary and ffmpeg; see [Windows Setup](#windows-setup) |

---

## Why?

This project started out of frustration - I just wanted a simple way to listen to long Markdown files, technical documentation, notes, and personal write-ups while doing something else. I assumed there would already be a lightweight extension for VSCodium that worked offline with Piper TTS - but there wasn't.

Most text-to-speech extensions I found depended on cloud services, browser APIs, subscriptions, API keys, or online accounts. Others were difficult to configure, weren't available in the Open VSX marketplace, or simply didn't fit the workflow I wanted. While offline and local-first TTS tools are becoming more common, many solutions still focus on web services or broader platforms rather than a simple editor integration.

So I stopped searching, and started building. Piper Reader is the tool I wanted to install (I think lol):

- Read Markdown and text files directly from the editor.
- Completely offline.
- No API keys.
- No subscriptions.
- No accounts.
- Uses your own local Piper voice models (download it yourself).
- Simple enough to set up once and forget about.

If it saves someone else from spending an evening searching through extension marketplaces like I did, then building it was worth it.

> This isn't trying to be the most feature-rich TTS extension. It's trying to be the one that gets out of your way and lets you listen to your documents.

---

## VSCodium / VS Code Extension

### Installation

Install from VSIX:

```bash
codium --install-extension piper-reader-0.1.0.vsix
```

Or via the UI: Extensions panel -> `...` -> "Install from VSIX..."

### Requirements

- `piper-tts` -- `pip install piper-tts` (Linux/macOS) or the [official piper binary](https://github.com/OHF-voice/piper1-gpl/releases) (Windows)
- `ffmpeg` (includes `ffplay`) -- see [platform instructions below](#requirements-by-platform)
- At least one piper voice model (`.onnx` + `.onnx.json`)

#### Requirements by Platform

| Dependency | Linux | macOS | Windows |
|---|---|---|---|
| piper | `pip install piper-tts` | `pip install piper-tts` | download binary from [releases](https://github.com/OHF-voice/piper1-gpl/releases) |
| ffmpeg | `sudo apt/dnf install ffmpeg` | `brew install ffmpeg` | `winget install ffmpeg` or [ffmpeg.org](https://ffmpeg.org/download.html) |

### Setup

Open **Settings** (`Ctrl+,`) and search for `Piper Reader`. Set at minimum:


| Setting                 | Description                                                                  |
| ------------------------- | ------------------------------------------------------------------------------ |
| `piperReader.voicesDir` | **Required.** Path to your voice models directory (e.g. `/home/user/voices`) |
| `piperReader.model`     | Voice model bare name (e.g.`en_US-amy-medium`) or full path                  |

### Usage

Right-click any open editor tab. The menu adapts to the current playback state:

| State | Available commands |
|---|---|
| Idle | **Piper Read**, **Piper Save** |
| Playing | **Piper Pause**, **Piper Stop** |
| Paused | **Piper Resume**, **Piper Stop** |

| Command | Action |
|---|---|
| **Piper Read** | Read the file aloud, or read the current selection if text is selected |
| **Piper Pause** | Freeze playback at the exact audio position |
| **Piper Resume** | Continue from exactly where it was paused |
| **Piper Stop** | Stop playback entirely and reset state |
| **Piper Save** | Render to WAV -- opens a save dialog |

Click the status bar item (shown while reading) to stop playback at any time. The status bar shows per-paragraph progress (`[1/5] playing...`) while active, and `Paused [N/M]` when frozen.

![Screenshot - Reader playing](samples/ss-reader-status-01.png)
![Screenshot - Reader paused](samples/ss-reader-status-02.png)
![Screenshot - Reader playing- CLI](samples/ss-reader-status-cli.png)

**Selection mode:** highlight any text in the active editor before invoking Piper Read and only the selected text will be spoken. If nothing is selected, the whole file is read.

### All Settings


| Setting                       | Default            | Description                                         |
| ------------------------------- | -------------------- | ----------------------------------------------------- |
| `piperReader.voicesDir`       | _(empty)_          | Directory containing voice model`.onnx` files       |
| `piperReader.model`           | `en_US-amy-medium` | Voice model name or full path                       |
| `piperReader.lengthScale`     | `1.0`              | Phoneme length / speed (higher = slower)            |
| `piperReader.noiseScale`      | `0.9`              | Expressiveness / variation                          |
| `piperReader.noiseW`          | `0.85`             | Phoneme width noise                                 |
| `piperReader.sentenceSilence` | `0.4`              | Seconds of silence after each sentence              |
| `piperReader.volume`          | `0.75`             | Volume multiplier                                   |
| `piperReader.tempo`           | `1.1`              | Pitch-preserving speed (1.0=normal, 0.9=10% slower) |
| `piperReader.soxGain`         | `-1`               | ffmpeg gain in dB to prevent clipping               |
| `piperReader.speaker`         | _(empty)_          | Speaker ID for multi-speaker models                 |
| `piperReader.piperPath`       | _(empty)_          | Absolute path to the `piper` executable. Leave empty to use `piper` from PATH. Set this if VSCodium cannot find `piper` at runtime — common on Linux/macOS when installed via `pip install --user` into a PATH not visible to GUI apps, and on Windows when using the downloaded piper binary that has not been added to the system PATH. |

---

## Windows Setup

1. Download the piper binary for Windows from the [piper-tts releases page](https://github.com/OHF-voice/piper1-gpl/releases) and add it to your PATH (or set `piperReader.piperPath` in VS Code settings).
2. Install ffmpeg via `winget install ffmpeg`, [Chocolatey](https://chocolatey.org/) (`choco install ffmpeg`), or manually from [ffmpeg.org](https://ffmpeg.org/download.html). Make sure `ffmpeg` and `ffplay` are on your PATH.
3. Set `piperReader.voicesDir` to your voices directory in VS Code settings.

---

## CLI Usage

> **Note:** The `piper-reader` bash script is deprecated as of 0.1.0. Use `piper-reader.js` instead — it works on Linux, macOS, and Windows and requires only Node.js, piper, and ffmpeg.

### Requirements

| Dependency | Linux | macOS | Windows |
|---|---|---|---|
| Node.js | `sudo apt/dnf install nodejs` | `brew install node` | [nodejs.org](https://nodejs.org/) |
| piper | `pip install piper-tts` | `pip install piper-tts` | download binary from [releases](https://github.com/OHF-voice/piper1-gpl/releases) |
| ffmpeg | `sudo apt/dnf install ffmpeg` | `brew install ffmpeg` | `winget install ffmpeg` |

### Install

```bash
git clone https://github.com/linellazatin/piper-tts-reader.git
cd piper-tts-reader
```

### Configuration

`VOICES_DIR` has no baked-in default. You **must** set it before using `--list`, `--download`, or reading any file, or you will get an error. Do this in one of three ways:

**Option A -- conf file beside the script (recommended for CLI use):**

```bash
# piper-reader.conf
MODEL=en_US-amy-medium
VOICES_DIR=/path/to/your/voices
```

**Option B -- env var pointing to any config file:**

```bash
export PIPER_READER_CONFIG=/path/to/my-piper.conf
```

**Option C -- CLI flag per invocation:**

```bash
./piper-reader --voices-dir /path/to/your/voices notes.md
```

Full config reference:

```bash
MODEL=en_US-amy-medium
VOICES_DIR=/path/to/voices
LENGTH_SCALE=1.0
NOISE_SCALE=0.9
NOISE_W_SCALE=0.85
SENTENCE_SILENCE=0.4
VOLUME=0.75
SOX_GAIN=-1
TEMPO=1.1
SAMPLE_RATE=22050
```

Config resolution order:

1. `PIPER_READER_CONFIG` env var (if set, path to a config file)
2. `piper-reader.conf` beside the script (if present)
3. Baked-in defaults (no `VOICES_DIR` -- must be set explicitly)

All values can be overridden per-invocation via CLI flags.

### Examples

```bash
# Read a file aloud
node piper-reader.js notes.md

# Read from stdin
echo "Hello world" | node piper-reader.js
cat article.txt | node piper-reader.js

# Tune voice on the fly
node piper-reader.js --noise-scale 0.9 --tempo 0.95 notes.md

# Save to WAV instead of playing
node piper-reader.js --output speech.wav notes.md

# Use a specific model
node piper-reader.js --model en_US-lessac-high notes.md

# Multi-speaker model
node piper-reader.js --model en_US-libritts-high --speaker 5 notes.md

# List downloaded models
node piper-reader.js --list

# Download a model
node piper-reader.js --download en_US-amy-medium
```

On Linux/macOS you can also invoke the script directly (it has a `#!/usr/bin/env node` shebang):

```bash
chmod +x piper-reader.js
./piper-reader.js notes.md
```

On Windows, use `node piper-reader.js` directly — shebangs are not supported.

### Flag Reference


| Flag                      | Description                                                                            |
| --------------------------- | ---------------------------------------------------------------------------------------- |
| `-m`, `--model MODEL`     | Model path or bare name (resolved against`VOICES_DIR`)                                 |
| `--voices-dir DIR`        | Directory containing voice models                                                      |
| `-l`, `--length-scale N`  | Phoneme length / speed (higher = slower)                                               |
| `-n`, `--noise-scale N`   | Generator noise / expressiveness                                                       |
| `-w`, `--noise-w N`       | Phoneme width noise                                                                    |
| `-s`, `--speaker ID`      | Speaker ID for multi-speaker models                                                    |
| `--sentence-silence N`    | Seconds of silence after each sentence                                                 |
| `--volume N`              | Volume multiplier                                                                      |
| `--tempo N`               | Pitch-preserving speed (1.0=normal, 0.9=10% slower)                                    |
| `--sox-gain N`            | ffmpeg gain in dB to prevent clipping                                                  |
| `--no-normalize`          | Disable piper audio normalization                                                      |
| `--piper-path PATH`       | Absolute path to the piper executable (overrides `PIPER_BIN` env var)                 |
| `-o`, `--output FILE.wav` | Save to WAV instead of playing                                                         |
| `--download NAME`         | Download model from [rhasspy/piper-voices](https://huggingface.co/rhasspy/piper-voices) |
| `--list`                  | List available models in`VOICES_DIR`                                                   |
| `--debug`                 | Enable piper debug output                                                              |
| `-h`, `--help`            | Show help                                                                              |

### Markdown Stripping

The following is stripped before text reaches piper:

- Fenced code blocks
- Inline code backticks (content kept)
- Headers
- Bold (`**text**`, `__text__`)
- Images (removed entirely)
- Links (link text kept)
- HTML tags
- Horizontal rules

---

## Voice Models

Browse and audition voices at [rhasspy.github.io/piper-samples](https://rhasspy.github.io/piper-samples/).

Download via CLI (requires `VOICES_DIR` to be set in your config, or pass `--voices-dir`):

```bash
node piper-reader.js --download en_US-amy-medium
node piper-reader.js --download en_US-ryan-high

# or without a config file:
node piper-reader.js --voices-dir ~/voices --download en_US-amy-medium
```

Or browse the full list at [huggingface.co/rhasspy/piper-voices](https://huggingface.co/rhasspy/piper-voices).

---

## License

MIT
