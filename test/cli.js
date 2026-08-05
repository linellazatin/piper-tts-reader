'use strict';
// test/cli.js — self-contained CLI test suite for piper-reader.js
// No external test framework. Run: node test/cli.js
// Requires: piper, ffmpeg, ffplay, ffprobe on PATH.

const { spawnSync, spawn } = require('child_process');
const fs   = require('fs');
const path = require('path');
const os   = require('os');

const ROOT    = path.resolve(__dirname, '..');
const SCRIPT  = path.join(ROOT, 'piper-reader.js');
const PLAIN   = path.join(__dirname, 'fixtures', 'plain.txt');
const MD      = path.join(__dirname, 'fixtures', 'markdown.md');
const TMPDIR  = os.tmpdir();

// ---------------------------------------------------------------------------
// Test runner
// ---------------------------------------------------------------------------
let passed = 0;
let failed = 0;

function run(label, fn) {
    try {
        fn();
        console.log(`  PASS  ${label}`);
        passed++;
    } catch (err) {
        console.log(`  FAIL  ${label} — ${err.message}`);
        failed++;
    }
}

function assert(cond, msg) {
    if (!cond) throw new Error(msg);
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Run node piper-reader.js synchronously and return {status, stdout, stderr} */
function cli(args, opts = {}) {
    const r = spawnSync(process.execPath, [SCRIPT, ...args], {
        cwd: ROOT,
        encoding: 'utf8',
        timeout: opts.timeout || 20000,
        input: opts.input,
        env: opts.env || process.env,
    });
    return {
        status: r.status,
        stdout: r.stdout || '',
        stderr: r.stderr || '',
    };
}

/** Return WAV duration in seconds via ffprobe, or -1 on failure */
function probeWav(file) {
    const r = spawnSync('ffprobe', [
        '-v', 'error',
        '-show_entries', 'format=duration',
        '-of', 'default=noprint_wrappers=1:nokey=1',
        file,
    ], { encoding: 'utf8', timeout: 5000 });
    const d = parseFloat(r.stdout);
    return isNaN(d) ? -1 : d;
}

/** Return codec name from ffprobe, e.g. 'pcm_s16le' */
function probeCodec(file) {
    const r = spawnSync('ffprobe', [
        '-v', 'error',
        '-show_entries', 'stream=codec_name',
        '-of', 'default=noprint_wrappers=1:nokey=1',
        file,
    ], { encoding: 'utf8', timeout: 5000 });
    return r.stdout.trim();
}

/** Wait for a spawned process to exit; resolves with exit code, rejects on timeout */
function waitForExit(proc, timeoutMs) {
    return new Promise((resolve, reject) => {
        let done = false;
        const timer = setTimeout(() => {
            if (!done) {
                done = true;
                try { proc.kill('SIGKILL'); } catch (_) {}
                reject(new Error(`process did not exit within ${timeoutMs}ms`));
            }
        }, timeoutMs);
        proc.on('exit', (code) => {
            if (!done) {
                done = true;
                clearTimeout(timer);
                resolve(code);
            }
        });
    });
}

/** Sleep for ms milliseconds */
function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

/** Temp WAV path */
let tmpIdx = 0;
function tmpWav() {
    return path.join(TMPDIR, `pr-test-${process.pid}-${tmpIdx++}.wav`);
}

/** Cleanup a list of temp files (best-effort) */
function cleanup(...files) {
    for (const f of files) { try { fs.unlinkSync(f); } catch (_) {} }
}

// ---------------------------------------------------------------------------
// Section 1 — Static / non-audio tests (no piper invocation)
// ---------------------------------------------------------------------------
console.log('\n── Static tests ──────────────────────────────────────────────');

run('syntax check passes', () => {
    const r = spawnSync(process.execPath, ['--check', SCRIPT], { encoding: 'utf8' });
    assert(r.status === 0, `exit ${r.status}: ${r.stderr}`);
});

run('--help exits 0 and prints Usage:', () => {
    const { status, stdout } = cli(['--help']);
    assert(status === 0,           `exit ${status}`);
    assert(stdout.includes('Usage:'), 'stdout missing "Usage:"');
});

run('unknown flag exits non-zero', () => {
    const { status } = cli(['--bad-flag']);
    assert(status !== 0, 'expected non-zero exit');
});

run('missing file exits non-zero with Error: on stderr', () => {
    const { status, stderr } = cli(['/nonexistent-file-abc123.txt']);
    assert(status !== 0,              'expected non-zero exit');
    assert(stderr.includes('Error:'), `stderr missing "Error:": ${stderr}`);
});

run('--list exits 0 and shows en_US-amy-medium', () => {
    const { status, stdout } = cli(['--list']);
    assert(status === 0,                        `exit ${status}`);
    assert(stdout.includes('en_US-amy-medium'), `stdout: ${stdout}`);
});

run('--list picks up VOICES_DIR from piper-reader.conf', () => {
    // Run without --voices-dir; config file in ROOT provides it
    const { status, stdout } = cli(['--list']);
    assert(status === 0,       `exit ${status}`);
    assert(stdout.trim().length > 0, 'stdout was empty');
});

// ---------------------------------------------------------------------------
// Section 2 — WAV save tests (piper + ffmpeg, no audio playback)
// ---------------------------------------------------------------------------
console.log('\n── WAV save tests ────────────────────────────────────────────');

run('WAV from file: exits 0, valid pcm_s16le WAV at 22050 Hz', () => {
    const out = tmpWav();
    try {
        const { status, stderr } = cli(['--output', out, PLAIN]);
        assert(status === 0,         `exit ${status}\n${stderr}`);
        assert(fs.existsSync(out),   'output file not created');
        assert(probeCodec(out) === 'pcm_s16le', `codec: ${probeCodec(out)}`);
        // sample rate check via ffprobe
        const r = spawnSync('ffprobe', [
            '-v', 'error', '-show_entries', 'stream=sample_rate',
            '-of', 'default=noprint_wrappers=1:nokey=1', out,
        ], { encoding: 'utf8', timeout: 5000 });
        assert(r.stdout.trim() === '22050', `sample rate: ${r.stdout.trim()}`);
    } finally { cleanup(out); }
});

run('WAV from stdin: exits 0, file is a valid WAV', () => {
    const out = tmpWav();
    try {
        const { status, stderr } = cli(['--output', out], { input: 'Hello world.\n' });
        assert(status === 0,       `exit ${status}\n${stderr}`);
        assert(fs.existsSync(out), 'output file not created');
        assert(probeWav(out) > 0,  `duration ${probeWav(out)}`);
    } finally { cleanup(out); }
});

run('markdown stripped: WAV produced with duration > 0', () => {
    const out = tmpWav();
    try {
        const { status, stderr } = cli(['--output', out, MD]);
        assert(status === 0,      `exit ${status}\n${stderr}`);
        const dur = probeWav(out);
        assert(dur > 0,           `duration ${dur}`);
    } finally { cleanup(out); }
});

run('--tempo affects duration (0.8 longer than 1.6)', () => {
    const slow = tmpWav();
    const fast = tmpWav();
    try {
        const r1 = cli(['--tempo', '0.8', '--output', slow, PLAIN]);
        assert(r1.status === 0, `slow exit ${r1.status}\n${r1.stderr}`);
        const r2 = cli(['--tempo', '1.6', '--output', fast, PLAIN]);
        assert(r2.status === 0, `fast exit ${r2.status}\n${r2.stderr}`);
        const dSlow = probeWav(slow);
        const dFast = probeWav(fast);
        assert(dSlow > dFast,
            `expected slow (${dSlow.toFixed(2)}s) > fast (${dFast.toFixed(2)}s)`);
    } finally { cleanup(slow, fast); }
});

run('--start-para 2 produces shorter WAV than full render', () => {
    const full  = tmpWav();
    const short = tmpWav();
    try {
        const r1 = cli(['--output', full,  PLAIN]);
        assert(r1.status === 0, `full exit ${r1.status}\n${r1.stderr}`);
        const r2 = cli(['--start-para', '2', '--output', short, PLAIN]);
        assert(r2.status === 0, `short exit ${r2.status}\n${r2.stderr}`);
        const dFull  = probeWav(full);
        const dShort = probeWav(short);
        assert(dShort < dFull,
            `expected short (${dShort.toFixed(2)}s) < full (${dFull.toFixed(2)}s)`);
    } finally { cleanup(full, short); }
});

run('--model flag: en_US-lessac-high produces valid WAV', () => {
    const out = tmpWav();
    try {
        const { status, stderr } = cli([
            '--model', 'en_US-lessac-high', '--output', out, PLAIN,
        ]);
        assert(status === 0,      `exit ${status}\n${stderr}`);
        assert(probeWav(out) > 0, `duration ${probeWav(out)}`);
    } finally { cleanup(out); }
});

// ---------------------------------------------------------------------------
// Section 3 — IPC tests (live playback, SDL_AUDIODRIVER=dummy for headless)
// ---------------------------------------------------------------------------
console.log('\n── IPC tests ─────────────────────────────────────────────────');

// All live-playback spawns set SDL_AUDIODRIVER=dummy so ffplay initialises
// without a real audio device (Linux/alsa requirement in headless envs).
const ipcEnv = { ...process.env, SDL_AUDIODRIVER: 'dummy' };

function spawnLive(extraArgs = []) {
    return spawn(process.execPath, [SCRIPT, ...extraArgs, PLAIN], {
        cwd: ROOT,
        stdio: ['pipe', 'ignore', 'pipe'],
        env: ipcEnv,
    });
}

// IPC tests are async — we run them serially via a top-level async IIFE
// that writes results using the same run() counters.
(async () => {
    // ── IPC: stop ────────────────────────────────────────────────────────
    await (async () => {
        const label = 'IPC stop: process exits within 3 s of stop command';
        try {
            const proc = spawnLive();
            await sleep(1000);
            proc.stdin.write('stop\n');
            await waitForExit(proc, 3000);
            console.log(`  PASS  ${label}`);
            passed++;
        } catch (err) {
            console.log(`  FAIL  ${label} — ${err.message}`);
            failed++;
        }
    })();

    // ── IPC: pause keeps process alive ───────────────────────────────────
    await (async () => {
        const label = 'IPC pause: process still alive 2 s after pause';
        let proc;
        try {
            proc = spawnLive();
            await sleep(1000);
            proc.stdin.write('pause\n');
            await sleep(2000);
            // exitCode is null while the process is still running
            assert(proc.exitCode === null, `process already exited (code ${proc.exitCode})`);
            proc.stdin.write('stop\n');
            await waitForExit(proc, 3000);
            console.log(`  PASS  ${label}`);
            passed++;
        } catch (err) {
            console.log(`  FAIL  ${label} — ${err.message}`);
            failed++;
            if (proc) { try { proc.kill('SIGKILL'); } catch (_) {} }
        }
    })();

    // ── IPC: resume then stop ─────────────────────────────────────────────
    await (async () => {
        const label = 'IPC resume: process exits cleanly after pause → resume → stop';
        let proc;
        try {
            proc = spawnLive();
            await sleep(1000);
            proc.stdin.write('pause\n');
            await sleep(1000);
            proc.stdin.write('resume\n');
            await sleep(1000);
            proc.stdin.write('stop\n');
            await waitForExit(proc, 3000);
            console.log(`  PASS  ${label}`);
            passed++;
        } catch (err) {
            console.log(`  FAIL  ${label} — ${err.message}`);
            failed++;
            if (proc) { try { proc.kill('SIGKILL'); } catch (_) {} }
        }
    })();

    // ---------------------------------------------------------------------------
    // Section 4 — Error handling tests
    // ---------------------------------------------------------------------------
    console.log('\n── Error handling tests ──────────────────────────────────────');

    run('bad model path exits non-zero with Error: on stderr', () => {
        const out = tmpWav();
        try {
            const { status, stderr } = cli([
                '--model', '/nonexistent-model.onnx', '--output', out, PLAIN,
            ]);
            assert(status !== 0,              'expected non-zero exit');
            assert(stderr.includes('Error:'), `stderr missing "Error:": ${stderr}`);
        } finally { cleanup(out); }
    });

    run('--list without VOICES_DIR exits non-zero', () => {
        // Write an empty config file; point PIPER_READER_CONFIG at it
        const tmpConf = path.join(os.tmpdir(), `pr-empty-${process.pid}.conf`);
        fs.writeFileSync(tmpConf, '# empty\n');
        try {
            const { status } = cli(['--list'], {
                env: { ...process.env, PIPER_READER_CONFIG: tmpConf },
            });
            assert(status !== 0, 'expected non-zero exit');
        } finally { cleanup(tmpConf); }
    });

    run('--download without VOICES_DIR exits non-zero', () => {
        const tmpConf = path.join(os.tmpdir(), `pr-empty2-${process.pid}.conf`);
        fs.writeFileSync(tmpConf, '# empty\n');
        try {
            const { status } = cli(['--download', 'en_US-foo-bar'], {
                env: { ...process.env, PIPER_READER_CONFIG: tmpConf },
                timeout: 5000,
            });
            assert(status !== 0, 'expected non-zero exit');
        } finally { cleanup(tmpConf); }
    });

    // ---------------------------------------------------------------------------
    // Summary
    // ---------------------------------------------------------------------------
    const total = passed + failed;
    console.log(`\n══ ${passed}/${total} passed` + (failed ? `, ${failed} failed` : '') + ' ══\n');
    process.exit(failed > 0 ? 1 : 0);
})();
