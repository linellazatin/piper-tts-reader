# Changelog

All notable changes to this project will be documented in this file.

## [0.0.6] - 2026-08-03

### Fixed
- Playback silently failing on first trigger: `stopReading()` unconditionally ran `pkill -f piper-reader` even when no prior process was active. Fixed by moving `pkill` calls inside the `if (activeProc)` guard.

### Added
- `piperReader.piperPath` extension setting: absolute path to `piper` executable. Leave empty to use `piper` from `PATH` (default behavior, no change for standard setups).

## [0.0.5] - 2026-08-01

### Added
- Pause and Resume support: `Piper Pause` freezes playback at the exact audio position using SIGSTOP; `Piper Resume` continues from that position using SIGCONT — no re-reading, no skipping
- Context-aware tab menu: commands shown/hidden based on playback state
  - Idle: `Piper Read`, `Piper Save`
  - Playing: `Piper Pause`, `Piper Stop`
  - Paused: `Piper Resume`, `Piper Stop`
- `--start-para N` CLI flag on `piper-reader` script to skip the first N paragraphs

### Changed
- Status bar progress label changed from `generating...` to `playing...` for consistency
- Status bar updates immediately on resume, showing current paragraph progress
- Updated README (including some sample images)

## [0.0.4] - 2026-07-30

### Fixed
- `awk` replaced with `perl`: macOS BSD awk silently drops `\0` in `ORS="\0"`, so the NUL-separated paragraph pipeline never fed data into the `while read -d '' loop` - piper was never called, and no TTS occured (for macOS). Replaced both occurrences with `perl -0777 -ne 'for (split /\n\n+/) { print "$_\0" if /\S/ }'` (was `awk 'BEGIN{RS=""; ORS="\0"} NF{print}' \`).

## [0.0.3] - 2026-07-27

### Added
- Selection read: `Piper Read` now reads selected text if any is highlighted in the active editor; falls back to whole file if nothing is selected
- Per-paragraph progress display in the VSCodium status bar (`[1/5] generating...`) streamed live from the script's stderr

### Fixed
- Replaced `realpath` with `cd && pwd -P` for macOS compatibility (`realpath` is not built-in on macOS)

### Changed
- Platform compatibility clarified: Linux and macOS supported; Windows not supported
- `package.json` categories updated to `Machine Learning` and `Other`

## [0.0.2] - 2026-07-23

### Changed
- Removed `~/.config/piper-reader/` (XDG-compliant removal for compatibility) config fallback -- config resolution is now: `PIPER_READER_CONFIG` env var > `piper-reader.conf` beside script > baked-in defaults
- Fixed variables clean-up

### Added
- `CHANGELOG.md`

## [0.0.1] - 2026-07-23

 - Initial release

### Added
- `piper-reader` bash script for reading text and markdown files aloud via piper-tts
- VSCodium/VS Code extension with tab context menu (Piper Read, Piper Save, Piper Stop)
- Markdown stripping (headers, bold, images, links, code blocks, HTML)
- Paragraph-by-paragraph generation with progress counter
- Pitch-preserving speed control via sox `tempo` effect
- Sox gain control to prevent clipping
- Save output to WAV file (`--output`)
- Download voice models from Hugging Face (`--download`)
- List available voice models (`--list`)
- Multi-speaker model support (`--speaker`)
- Config file support (`piper-reader.conf` beside script if independently triggered)
- Status bar item during playback (click to stop)
- All voice tuning settings exposed in extension settings