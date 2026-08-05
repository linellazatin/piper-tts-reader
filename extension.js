const vscode = require('vscode');
const { spawn } = require('child_process');
const path = require('path');
const os   = require('os');
const fs   = require('fs');

let activeProc = null;
let statusItem = null;
let isPaused   = false;  // true while a pause command has been sent
let selTmpFile = null;   // temp file path for selection text, cleaned up on exit

function setPlayState(playing, paused) {
    vscode.commands.executeCommand('setContext', 'piperReader.isPlaying', playing);
    vscode.commands.executeCommand('setContext', 'piperReader.isPaused', paused);
}

function buildArgs(cfg) {
    const args = [];
    const voicesDir = cfg.get('voicesDir');
    const model   = cfg.get('model');
    const length  = cfg.get('lengthScale');
    const noise   = cfg.get('noiseScale');
    const noiseW  = cfg.get('noiseW');
    const silence = cfg.get('sentenceSilence');
    const volume  = cfg.get('volume');
    const tempo   = cfg.get('tempo');
    const gain    = cfg.get('soxGain');
    const speaker = cfg.get('speaker');

    if (voicesDir)        args.push('--voices-dir',       voicesDir);
    if (model)            args.push('--model',            model);
    if (length  != null)  args.push('--length-scale',     String(length));
    if (noise   != null)  args.push('--noise-scale',      String(noise));
    if (noiseW  != null)  args.push('--noise-w',          String(noiseW));
    if (silence != null)  args.push('--sentence-silence', String(silence));
    if (volume  != null)  args.push('--volume',           String(volume));
    if (tempo   != null)  args.push('--tempo',            String(tempo));
    if (gain    != null)  args.push('--sox-gain',         String(gain));
    if (speaker)          args.push('--speaker',          speaker);

    return args;
}

function buildEnv(cfg) {
    const piperPath = cfg.get('piperPath');
    const env = { ...process.env };
    if (piperPath) env.PIPER_BIN = piperPath;
    return env;
}

function validateConfig(cfg) {
    const voicesDir = cfg.get('voicesDir');
    if (!voicesDir) {
        vscode.window.showErrorMessage(
            'Piper Reader: set piperReader.voicesDir to your voice models directory first.',
            'Open Settings'
        ).then(action => {
            if (action === 'Open Settings')
                vscode.commands.executeCommand('workbench.action.openSettings', 'piperReader.voicesDir');
        });
        return false;
    }
    return true;
}

function cleanupSelTmp() {
    if (selTmpFile) {
        try { fs.unlinkSync(selTmpFile); } catch (_) {}
        selTmpFile = null;
    }
}

function stopReading() {
    isPaused = false;
    setPlayState(false, false);
    if (activeProc) {
        try { activeProc.stdin.write('stop\n'); } catch (_) {}
        // Give the script a moment to exit cleanly; force-kill if needed
        const proc = activeProc;
        setTimeout(() => { try { proc.kill(); } catch (_) {} }, 500);
        activeProc = null;
        statusItem.hide();
    }
    cleanupSelTmp();
}

function resumeReading() {
    if (!activeProc || !isPaused) return;
    isPaused = false;
    try { activeProc.stdin.write('resume\n'); } catch (_) {}
    setPlayState(true, false);
    const match = statusItem.text.match(/\[(\d+)\/(\d+)\]/);
    const progress = match ? ` ${match[0]}` : '';
    statusItem.text = `$(sync~spin)${progress} playing...  $(primitive-square)`;
    statusItem.tooltip = 'Click to stop Piper Reader';
}

// Spawn piper-reader.js using the current Electron/Node binary (process.execPath).
// This guarantees the correct Node.js runtime on all platforms without relying
// on a system 'node' being on PATH.
function spawnScript(args, spawnOpts) {
    const scriptPath = path.join(__dirname, 'piper-reader.js');
    return spawn(process.execPath, [scriptPath, ...args], spawnOpts);
}

function activate(context) {
    statusItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left);
    statusItem.command = 'piper-reader.stop';
    context.subscriptions.push(statusItem);

    setPlayState(false, false);

    const readCmd = vscode.commands.registerCommand('piper-reader.readFile', (uri) => {
        const cfg = vscode.workspace.getConfiguration('piperReader');
        if (!validateConfig(cfg)) return;

        stopReading();

        const baseArgs  = buildArgs(cfg);
        const spawnEnv  = buildEnv(cfg);
        const editor    = vscode.window.activeTextEditor;
        const selection = editor && !editor.selection.isEmpty
            ? editor.document.getText(editor.selection)
            : null;

        let fileArg;
        if (selection) {
            // Write selection to a temp file so stdin stays free for IPC.
            selTmpFile = path.join(os.tmpdir(), `piper-selection-${process.pid}-${Date.now()}.txt`);
            fs.writeFileSync(selTmpFile, selection, 'utf8');
            fileArg = selTmpFile;
            statusItem.text = `$(sync~spin) selection  $(primitive-square)`;
        } else {
            fileArg = uri ? uri.fsPath : editor?.document.uri.fsPath;
            if (!fileArg) {
                vscode.window.showErrorMessage('Piper Reader: no file to read.');
                return;
            }
            statusItem.text = `$(sync~spin) ${path.basename(fileArg)}  $(primitive-square)`;
        }

        activeProc = spawnScript([...baseArgs, fileArg], {
            stdio: ['pipe', 'ignore', 'pipe'],
            env: spawnEnv,
        });

        activeProc.stderr.on('data', (chunk) => {
            const line = chunk.toString().replace(/\r/g, '\n').trim().split('\n').filter(Boolean).pop();
            if (line) statusItem.text = `$(sync~spin) ${line}  $(primitive-square)`;
        });

        setPlayState(true, false);
        statusItem.tooltip = 'Click to stop Piper Reader';
        statusItem.show();

        activeProc.on('exit', () => {
            activeProc = null;
            isPaused = false;
            cleanupSelTmp();
            setPlayState(false, false);
            statusItem.hide();
        });
    });

    const pauseCmd = vscode.commands.registerCommand('piper-reader.pause', () => {
        if (!activeProc || isPaused) return;
        isPaused = true;
        try { activeProc.stdin.write('pause\n'); } catch (_) {}
        setPlayState(false, true);
        const match = statusItem.text.match(/\[(\d+)\/(\d+)\]/);
        const progress = match ? ` ${match[0]}` : '';
        statusItem.text = `$(debug-pause) Paused${progress}  $(primitive-square)`;
        statusItem.tooltip = 'Click to stop';
    });

    const resumeCmd = vscode.commands.registerCommand('piper-reader.resume', () => {
        resumeReading();
    });

    const stopCmd = vscode.commands.registerCommand('piper-reader.stop', () => {
        stopReading();
    });

    const saveCmd = vscode.commands.registerCommand('piper-reader.saveFile', async (uri) => {
        const filePath = uri ? uri.fsPath : vscode.window.activeTextEditor?.document.uri.fsPath;
        if (!filePath) {
            vscode.window.showErrorMessage('Piper Reader: no file to save.');
            return;
        }

        const defaultUri = vscode.Uri.file(
            path.join(path.dirname(filePath), path.basename(filePath, path.extname(filePath)) + '.wav')
        );

        const saveUri = await vscode.window.showSaveDialog({
            defaultUri,
            filters: { 'WAV Audio': ['wav'] },
            title: 'Save Piper audio as...'
        });

        if (!saveUri) return;

        const cfg = vscode.workspace.getConfiguration('piperReader');
        if (!validateConfig(cfg)) return;

        const args = [...buildArgs(cfg), '--output', saveUri.fsPath, filePath];
        const proc = spawnScript(args, { stdio: 'ignore', env: buildEnv(cfg) });

        const statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left);
        statusBar.text = `$(sync~spin) Piper: saving ${path.basename(saveUri.fsPath)}...`;
        statusBar.show();

        proc.on('exit', (code) => {
            statusBar.dispose();
            if (code === 0) {
                vscode.window.showInformationMessage(`Piper: saved to ${saveUri.fsPath}`);
            } else {
                vscode.window.showErrorMessage(`Piper: save failed (exit ${code})`);
            }
        });
    });

    context.subscriptions.push(readCmd, pauseCmd, resumeCmd, stopCmd, saveCmd);
}

function deactivate() {
    stopReading();
}

module.exports = { activate, deactivate };
