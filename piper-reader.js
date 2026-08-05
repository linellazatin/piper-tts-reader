#!/usr/bin/env node
'use strict';

// piper-reader.js — cross-platform replacement for the piper-reader bash script.
// Requires: piper-tts binary, ffmpeg (includes ffplay).
// On Windows, pause/resume uses PowerShell to call NtSuspendProcess/NtResumeProcess.

const fs       = require('fs');
const path     = require('path');
const os       = require('os');
const https    = require('https');
const readline = require('readline');
const { spawn, spawnSync } = require('child_process');

// ---------------------------------------------------------------------------
// Defaults — mirrors bash script defaults exactly
// ---------------------------------------------------------------------------
const DEFAULTS = {
    MODEL:            '',
    VOICES_DIR:       '',
    LENGTH_SCALE:     1.05,
    NOISE_SCALE:      0.6,
    NOISE_W_SCALE:    0.8,
    SENTENCE_SILENCE: 0.2,
    VOLUME:           1.0,
    SAMPLE_RATE:      22050,
    SOX_GAIN:         -3,
    TEMPO:            1.0,
    SPEAKER:          '',
    NO_NORMALIZE:     false,
    DEBUG:            false,
    OUTPUT_FILE:      '',
    START_PARA:       0,
    PIPER_PATH:       '',  // CLI-only override; env PIPER_BIN takes same effect
};

// ---------------------------------------------------------------------------
// Config loading: KEY=value format, same lookup order as bash script
// ---------------------------------------------------------------------------
function loadConfig() {
    const cfg = { ...DEFAULTS };

    let configPath = null;
    if (process.env.PIPER_READER_CONFIG) {
        configPath = process.env.PIPER_READER_CONFIG;
    } else {
        const localConf = path.join(__dirname, 'piper-reader.conf');
        const userConf  = path.join(os.homedir(), '.config', 'piper-reader', 'config');
        if (fs.existsSync(localConf))     configPath = localConf;
        else if (fs.existsSync(userConf)) configPath = userConf;
    }

    if (configPath && fs.existsSync(configPath)) {
        for (const line of fs.readFileSync(configPath, 'utf8').split('\n')) {
            const trimmed = line.trim();
            if (!trimmed || trimmed.startsWith('#')) continue;
            // Matches: KEY=value  KEY="value"  KEY=  (bare or quoted)
            const m = trimmed.match(/^([A-Z_]+)\s*=\s*"?(.*?)"?\s*$/);
            if (!m) continue;
            const [, key, val] = m;
            if (!(key in DEFAULTS)) continue;
            const def = DEFAULTS[key];
            if (typeof def === 'number')  cfg[key] = Number(val);
            else if (typeof def === 'boolean') cfg[key] = val === '1' || val === 'true';
            else cfg[key] = val;
        }
    }

    return cfg;
}

// ---------------------------------------------------------------------------
// CLI arg parsing — mirrors bash parse_args flags exactly
// ---------------------------------------------------------------------------
function parseArgs(argv, cfg) {
    const args = argv.slice(2);
    let i = 0;
    let inputFile  = null;
    let doList     = false;
    let doDownload = null;

    while (i < args.length) {
        const a = args[i];
        switch (a) {
            case '-h': case '--help':
                printUsage(cfg); process.exit(0); break;
            case '-m': case '--model':
                cfg.MODEL = args[++i]; break;
            case '--voices-dir':
                cfg.VOICES_DIR = args[++i]; break;
            case '-l': case '--length-scale':
                cfg.LENGTH_SCALE = Number(args[++i]); break;
            case '-n': case '--noise-scale':
                cfg.NOISE_SCALE = Number(args[++i]); break;
            case '-w': case '--noise-w':
                cfg.NOISE_W_SCALE = Number(args[++i]); break;
            case '-s': case '--speaker':
                cfg.SPEAKER = args[++i]; break;
            case '--sentence-silence':
                cfg.SENTENCE_SILENCE = Number(args[++i]); break;
            case '--volume':
                cfg.VOLUME = Number(args[++i]); break;
            case '--sox-gain':
                cfg.SOX_GAIN = Number(args[++i]); break;
            case '--tempo':
                cfg.TEMPO = Number(args[++i]); break;
            case '--no-normalize':
                cfg.NO_NORMALIZE = true; break;
            case '--piper-path':
                cfg.PIPER_PATH = args[++i]; break;
            case '-o': case '--output':
                cfg.OUTPUT_FILE = args[++i]; break;
            case '--start-para':
                cfg.START_PARA = Number(args[++i]); break;
            case '--list':
                doList = true; break;
            case '--download':
                doDownload = args[++i]; break;
            case '--debug':
                cfg.DEBUG = true; break;
            case '--':
                if (args[i + 1] !== undefined) inputFile = args[++i];
                break;
            default:
                if (a.startsWith('-')) {
                    process.stderr.write(`Unknown option: ${a}\n`);
                    printUsage(cfg);
                    process.exit(1);
                }
                inputFile = a;
        }
        i++;
    }

    return { inputFile, doList, doDownload };
}

function printUsage(cfg) {
    process.stdout.write(`Usage: piper-reader [OPTIONS] [FILE]

  FILE                       Input file to read aloud (reads stdin if omitted)

Voice model:
  -m, --model MODEL          Path to .onnx model file, or bare name
      --voices-dir DIR       Directory containing voice models
  -l, --length-scale N       Piper length scale (default: ${cfg.LENGTH_SCALE})
  -n, --noise-scale N        Piper noise scale (default: ${cfg.NOISE_SCALE})
  -w, --noise-w N            Piper noise-w scale (default: ${cfg.NOISE_W_SCALE})
  -s, --speaker ID           Speaker ID for multi-speaker models
      --sentence-silence N   Silence between sentences in seconds (default: ${cfg.SENTENCE_SILENCE})
      --volume N             Piper output volume 0.0-1.0 (default: ${cfg.VOLUME})
      --sox-gain N           ffmpeg gain in dB (default: ${cfg.SOX_GAIN})
      --tempo N              Speed, pitch-preserving (1.0=normal, default: ${cfg.TEMPO})
      --no-normalize         Disable piper audio normalization
      --piper-path PATH      Path to piper executable (overrides PIPER_BIN env var)

Output:
  -o, --output FILE.wav      Save to WAV file instead of playing
      --start-para N         Start reading from paragraph N (1-based)

Model management:
      --download NAME        Download model + config from HF rhasspy/piper-voices
                             e.g. --download en_US-lessac-high
      --list                 List available .onnx models in VOICES_DIR

Misc:
      --debug                Enable piper debug output
  -h, --help                 Show this help
`);
}

// ---------------------------------------------------------------------------
// Markdown stripping — mirrors all 9 sed patterns from strip_markdown() + cat -s
// ---------------------------------------------------------------------------
function stripMarkdown(text) {
    // 1. Fenced code blocks (``` ... ```)
    text = text.replace(/^```[\s\S]*?^```\s*$/gm, '');
    // 2. Inline code — strip backticks, keep content
    text = text.replace(/`([^`]*)`/g, '$1');
    // 3. Headings — remove leading # symbols and whitespace
    text = text.replace(/^[ \t]*#+[ \t]*/gm, '');
    // 4. Images — remove entirely
    text = text.replace(/!\[[^\]]*\]\([^)]*\)/g, '');
    // 5. Links — keep label text, drop URL
    text = text.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
    // 6. HTML tags
    text = text.replace(/<[^>]*>/g, '');
    // 7. Bold (**text**)
    text = text.replace(/\*\*([^*]*)\*\*/g, '$1');
    // 8. Bold (__text__)
    text = text.replace(/__([^_]*)__/g, '$1');
    // 9. Italic (*text*)
    text = text.replace(/\*([^*]*)\*/g, '$1');
    // 10. Horizontal rules (---, ***, ===) — remove line
    text = text.replace(/^[ \t]*[-*=]{3,}[ \t]*$/gm, '');
    // cat -s equivalent: collapse 3+ consecutive blank lines down to 2
    text = text.replace(/\n{3,}/g, '\n\n');
    return text;
}

// ---------------------------------------------------------------------------
// Paragraph splitting — mirrors perl -0777 -ne 'split /\n\n+/'
// ---------------------------------------------------------------------------
function splitParagraphs(text) {
    return text.split(/\n\n+/).map(p => p.trim()).filter(p => p.length > 0);
}

// ---------------------------------------------------------------------------
// Model resolution — mirrors bash resolve_model
// ---------------------------------------------------------------------------
function resolveModel(cfg) {
    const m = cfg.MODEL;
    if (!m) return null;
    // contains a path separator — treat as a direct path
    if (m.includes('/') || m.includes('\\') || m.includes(path.sep)) return m;
    if (cfg.VOICES_DIR) {
        const withExt = path.join(cfg.VOICES_DIR, m + '.onnx');
        if (fs.existsSync(withExt)) return withExt;
        const asIs = path.join(cfg.VOICES_DIR, m);
        if (fs.existsSync(asIs)) return asIs;
    }
    return m; // fall through — piper will error with a useful message
}

function autoPickModel(cfg) {
    if (!cfg.VOICES_DIR) return null;
    try {
        for (const f of fs.readdirSync(cfg.VOICES_DIR)) {
            if (f.endsWith('.onnx')) return path.join(cfg.VOICES_DIR, f);
        }
    } catch (_) {}
    return null;
}

// ---------------------------------------------------------------------------
// cmd_list
// ---------------------------------------------------------------------------
function cmdList(cfg) {
    if (!cfg.VOICES_DIR) {
        process.stderr.write('Error: VOICES_DIR is not set. Use --voices-dir or set it in piper-reader.conf.\n');
        process.exit(1);
    }
    process.stdout.write(`Models in ${cfg.VOICES_DIR}:\n`);
    let found = false;
    try {
        for (const f of fs.readdirSync(cfg.VOICES_DIR).sort()) {
            if (f.endsWith('.onnx')) {
                process.stdout.write(`  ${f.replace(/\.onnx$/, '')}\n`);
                found = true;
            }
        }
    } catch (_) {}
    if (!found) process.stdout.write('  (none found -- use --download to fetch a model)\n');
}

// ---------------------------------------------------------------------------
// cmd_download — uses Node built-in https, mirrors curl -L behaviour
// ---------------------------------------------------------------------------
async function cmdDownload(name, cfg) {
    if (!cfg.VOICES_DIR) {
        process.stderr.write('Error: VOICES_DIR is not set. Use --voices-dir or set it in piper-reader.conf.\n');
        process.exit(1);
    }

    // name format: en_US-lessac-high → locale=en_US, name_part=lessac, quality=high
    const parts = name.split('-');
    if (parts.length < 3) {
        process.stderr.write('Error: invalid name format. Expected locale-name-quality, e.g. en_US-lessac-high\n');
        process.exit(1);
    }
    const locale   = parts[0];
    const quality  = parts[parts.length - 1];
    const namePart = parts.slice(1, -1).join('-');
    const lang     = locale.split('_')[0];

    const baseUrl   = 'https://huggingface.co/rhasspy/piper-voices/resolve/main';
    const urlPrefix = `${baseUrl}/${lang}/${locale}/${namePart}/${quality}/${name}`;

    fs.mkdirSync(cfg.VOICES_DIR, { recursive: true });
    process.stderr.write(`Downloading ${name} to ${cfg.VOICES_DIR} ...\n`);

    await downloadFile(`${urlPrefix}.onnx`,      path.join(cfg.VOICES_DIR, `${name}.onnx`));
    await downloadFile(`${urlPrefix}.onnx.json`, path.join(cfg.VOICES_DIR, `${name}.onnx.json`));

    process.stderr.write(`Done. Model saved to ${path.join(cfg.VOICES_DIR, `${name}.onnx`)}\n`);
}

function downloadFile(url, dest) {
    return new Promise((resolve, reject) => {
        const file = fs.createWriteStream(dest);

        const get = (targetUrl) => {
            https.get(targetUrl, (res) => {
                if (res.statusCode === 301 || res.statusCode === 302) {
                    file.close();
                    // follow redirect
                    return get(res.headers.location);
                }
                if (res.statusCode !== 200) {
                    file.close();
                    try { fs.unlinkSync(dest); } catch (_) {}
                    return reject(new Error(`HTTP ${res.statusCode} fetching ${targetUrl}`));
                }

                const total = parseInt(res.headers['content-length'] || '0', 10);
                let downloaded = 0;
                res.on('data', chunk => {
                    downloaded += chunk.length;
                    if (total) {
                        const pct = Math.round(downloaded / total * 100);
                        process.stderr.write(`\r  ${path.basename(dest)}: ${pct}%   `);
                    }
                });

                res.pipe(file);
                file.on('finish', () => {
                    process.stderr.write(`\r  ${path.basename(dest)}: done          \n`);
                    file.close(resolve);
                });
            }).on('error', (err) => {
                file.close();
                try { fs.unlinkSync(dest); } catch (_) {}
                reject(err);
            });
        };

        get(url);
    });
}

// ---------------------------------------------------------------------------
// Build piper argument array from config
// ---------------------------------------------------------------------------
function buildPiperArgs(model, cfg) {
    const args = [
        '-m', model,
        '--length-scale',     String(cfg.LENGTH_SCALE),
        '--noise-scale',      String(cfg.NOISE_SCALE),
        '--noise-w-scale',    String(cfg.NOISE_W_SCALE),
        '--sentence-silence', String(cfg.SENTENCE_SILENCE),
        '--volume',           String(cfg.VOLUME),
    ];
    if (cfg.SPEAKER)     args.push('--speaker', String(cfg.SPEAKER));
    if (cfg.NO_NORMALIZE) args.push('--no-normalize');
    if (cfg.DEBUG)       args.push('--debug');
    return args;
}

function getPiperBin(cfg) {
    // Priority: PIPER_BIN env var (set by extension) > --piper-path CLI flag > 'piper' on PATH
    return process.env.PIPER_BIN || cfg.PIPER_PATH || 'piper';
}

// ---------------------------------------------------------------------------
// Active process references — used by IPC handlers
// ---------------------------------------------------------------------------
let activePiper  = null;
let activeFfmpeg = null;
let activeFfplay = null;

function killAll() {
    for (const proc of [activeFfplay, activeFfmpeg, activePiper]) {
        if (proc) { try { proc.kill('SIGKILL'); } catch (_) {} }
    }
    activePiper = activeFfmpeg = activeFfplay = null;
}

// ---------------------------------------------------------------------------
// Platform-specific ffplay process suspension (for mid-audio pause)
//
// Unix:    SIGSTOP / SIGCONT to the ffplay PID. Pipe buffers naturally
//          backpressure ffmpeg and piper to stall — no need to suspend all three.
//
// Windows: PowerShell P/Invoke via NtSuspendProcess / NtResumeProcess from
//          ntdll.dll. We use -EncodedCommand (Base64 UTF-16LE) to sidestep
//          all quote-escaping issues. Spawning PowerShell adds ~200-400ms
//          latency to the pause action, which is acceptable for a user gesture.
//          If latency becomes a concern, replace with the ntsuspend npm package
//          (prebuilt Electron binaries available) and guard with a try/require.
// ---------------------------------------------------------------------------
function suspendFfplay() {
    if (!activeFfplay) return;
    if (process.platform === 'win32') {
        suspendPidWindows(activeFfplay.pid);
    } else {
        try { process.kill(activeFfplay.pid, 'SIGSTOP'); } catch (_) {}
    }
}

function resumeFfplay() {
    if (!activeFfplay) return;
    if (process.platform === 'win32') {
        resumePidWindows(activeFfplay.pid);
    } else {
        try { process.kill(activeFfplay.pid, 'SIGCONT'); } catch (_) {}
    }
}

function suspendPidWindows(pid) {
    const script = `
$sig = '[DllImport("ntdll.dll")] public static extern int NtSuspendProcess(IntPtr h);'
$t = Add-Type -MemberDefinition $sig -Name 'NtSuspend' -Namespace 'Win32Native' -PassThru
$t::NtSuspendProcess((Get-Process -Id ${pid}).Handle)
`;
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
              { stdio: 'ignore' });
}

function resumePidWindows(pid) {
    const script = `
$sig = '[DllImport("ntdll.dll")] public static extern int NtResumeProcess(IntPtr h);'
$t = Add-Type -MemberDefinition $sig -Name 'NtResume' -Namespace 'Win32Native' -PassThru
$t::NtResumeProcess((Get-Process -Id ${pid}).Handle)
`;
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
              { stdio: 'ignore' });
}

// ---------------------------------------------------------------------------
// Stdin IPC — active only when an input file is provided (stdin not used for text).
// Commands: pause | resume | stop  (newline-terminated)
// ---------------------------------------------------------------------------
function setupIPC() {
    const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
    rl.on('line', (line) => {
        switch (line.trim()) {
            case 'pause':  suspendFfplay(); break;
            case 'resume': resumeFfplay();  break;
            case 'stop':
                killAll();
                process.stderr.write('\n');
                process.exit(0);
                break;
        }
    });
    // Keep stdin open — do not close rl; the process must stay alive for IPC.
}

// ---------------------------------------------------------------------------
// Read text from stdin (CLI pipe mode, no IPC)
// ---------------------------------------------------------------------------
function readStdin() {
    return new Promise((resolve) => {
        const chunks = [];
        process.stdin.on('data',  chunk => chunks.push(chunk));
        process.stdin.on('end',   ()    => resolve(Buffer.concat(chunks).toString('utf8')));
        process.stdin.resume();
    });
}

// ---------------------------------------------------------------------------
// Live playback: play one paragraph through piper → ffmpeg → ffplay pipeline
// ---------------------------------------------------------------------------
function playParagraph(para, model, cfg) {
    return new Promise((resolve, reject) => {
        const piperBin  = getPiperBin(cfg);
        const piperArgs = [...buildPiperArgs(model, cfg), '--output-raw'];
        const stderrMode = cfg.DEBUG ? 'inherit' : 'ignore';

        const piper = spawn(piperBin, piperArgs,
            { stdio: ['pipe', 'pipe', stderrMode] });

        const ffmpegArgs = [
            '-hide_banner', '-loglevel', 'error',
            '-f', 's16le', '-ar', String(cfg.SAMPLE_RATE), '-ac', '1', '-i', 'pipe:0',
            '-af', `afade=t=in:d=0.01,volume=${cfg.SOX_GAIN}dB,atempo=${cfg.TEMPO}`,
            '-f', 'wav', 'pipe:1',
        ];
        const ffmpeg = spawn('ffmpeg', ffmpegArgs,
            { stdio: ['pipe', 'pipe', 'ignore'] });

        const ffplay = spawn('ffplay',
            ['-nodisp', '-autoexit', '-f', 'wav', '-i', 'pipe:0'],
            { stdio: ['pipe', 'ignore', 'ignore'] });

        // wire paragraph text → piper
        piper.stdin.write(para + '\n');
        piper.stdin.end();

        // wire the pipeline
        piper.stdout.pipe(ffmpeg.stdin);
        ffmpeg.stdout.pipe(ffplay.stdin);

        // expose for IPC handlers
        activePiper  = piper;
        activeFfmpeg = ffmpeg;
        activeFfplay = ffplay;

        piper.on('error', (err) => {
            process.stderr.write(`\npiper error: ${err.message}\n`);
            reject(err);
        });
        ffmpeg.on('error', (err) => {
            process.stderr.write(`\nffmpeg error: ${err.message}\n`);
            reject(err);
        });
        ffplay.on('error', (err) => {
            process.stderr.write(`\nffplay error: ${err.message}\n`);
            reject(err);
        });

        // ffplay exit = paragraph done
        ffplay.on('exit', () => {
            activePiper = activeFfmpeg = activeFfplay = null;
            resolve();
        });
    });
}

// ---------------------------------------------------------------------------
// WAV save mode: collect raw PCM per paragraph, assemble with ffmpeg
// ---------------------------------------------------------------------------
async function saveWav(paragraphs, total, model, cfg) {
    const tmpRaw = path.join(os.tmpdir(), `piper-reader-${process.pid}-${Date.now()}.raw`);
    const rawStream = fs.createWriteStream(tmpRaw);

    let n = 0;
    for (const para of paragraphs) {
        n++;
        process.stderr.write(`\r[${n}/${total}] rendering...`);
        const pcm = await getPiperPCM(para, model, cfg);
        rawStream.write(pcm);
    }

    rawStream.end();
    await new Promise(resolve => rawStream.on('finish', resolve));
    process.stderr.write('\n');

    // Single ffmpeg pass: raw PCM → WAV with volume + tempo
    await new Promise((resolve, reject) => {
        const ffmpeg = spawn('ffmpeg', [
            '-y', '-hide_banner', '-loglevel', 'error',
            '-f', 's16le', '-ar', String(cfg.SAMPLE_RATE), '-ac', '1',
            '-i', tmpRaw,
            '-af', `volume=${cfg.SOX_GAIN}dB,atempo=${cfg.TEMPO}`,
            cfg.OUTPUT_FILE,
        ]);
        ffmpeg.on('exit', (code) => {
            try { fs.unlinkSync(tmpRaw); } catch (_) {}
            if (code === 0) resolve();
            else reject(new Error(`ffmpeg exited with code ${code}`));
        });
        ffmpeg.on('error', (err) => {
            try { fs.unlinkSync(tmpRaw); } catch (_) {}
            reject(err);
        });
    });
}

// Collect raw PCM bytes from piper for a single paragraph (no ffmpeg, no playback)
function getPiperPCM(para, model, cfg) {
    return new Promise((resolve, reject) => {
        const piperBin  = getPiperBin(cfg);
        const piperArgs = [...buildPiperArgs(model, cfg), '--output-raw'];
        const stderrMode = cfg.DEBUG ? 'inherit' : 'ignore';

        const piper = spawn(piperBin, piperArgs,
            { stdio: ['pipe', 'pipe', stderrMode] });
        piper.stdin.write(para + '\n');
        piper.stdin.end();

        const chunks = [];
        piper.stdout.on('data', chunk => chunks.push(chunk));
        piper.stdout.on('end',  ()    => resolve(Buffer.concat(chunks)));
        piper.on('error', reject);
    });
}

// ---------------------------------------------------------------------------
// cmd_read: main reading loop (live playback or WAV save)
// ---------------------------------------------------------------------------
async function cmdRead(inputFile, cfg) {
    // Resolve model
    let model = cfg.MODEL ? resolveModel(cfg) : autoPickModel(cfg);
    if (!model) {
        process.stderr.write(
            'Error: no model specified and VOICES_DIR is not set. ' +
            'Use -m, --voices-dir, or set them in piper-reader.conf.\n'
        );
        process.exit(1);
    }
    if (!fs.existsSync(model)) {
        process.stderr.write(`Error: model not found: ${model}\n`);
        process.stderr.write('Use --list to see available models, or --download to fetch one.\n');
        process.exit(1);
    }

    // Load text
    let raw;
    if (inputFile) {
        raw = fs.readFileSync(inputFile, 'utf8');
        setupIPC();  // stdin is free for IPC when input comes from a file
    } else {
        raw = await readStdin();
        // no IPC when reading from stdin pipe
    }

    const text       = stripMarkdown(raw);
    const paragraphs = splitParagraphs(text);
    const total      = paragraphs.length;

    if (total === 0) {
        process.stderr.write('Nothing to read.\n');
        return;
    }

    if (cfg.OUTPUT_FILE) {
        await saveWav(paragraphs, total, model, cfg);
    } else {
        // Live playback, paragraph by paragraph
        for (let i = 0; i < paragraphs.length; i++) {
            // START_PARA is 1-based in the bash script; replicate that
            if (i + 1 <= cfg.START_PARA) continue;
            process.stderr.write(`\r[${i + 1}/${total}] playing...`);
            await playParagraph(paragraphs[i], model, cfg);
        }
        process.stderr.write('\n');
    }
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------
const cfg = loadConfig();
const { inputFile, doList, doDownload } = parseArgs(process.argv, cfg);

if (doList) {
    cmdList(cfg);
    process.exit(0);
} else if (doDownload) {
    cmdDownload(doDownload, cfg)
        .then(() => process.exit(0))
        .catch(err => { process.stderr.write(`Error: ${err.message}\n`); process.exit(1); });
} else {
    if (inputFile && !fs.existsSync(inputFile)) {
        process.stderr.write(`Error: file not found: ${inputFile}\n`);
        process.exit(1);
    }
    cmdRead(inputFile, cfg)
        .then(() => process.exit(0))
        .catch(err => { process.stderr.write(`Error: ${err.message}\n`); process.exit(1); });
}
