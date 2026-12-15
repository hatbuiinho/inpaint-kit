// Finds, quits and reopens Photoshop, so the plugin can be installed while it is closed.
import { spawn } from 'node:child_process';

const windows = process.platform === 'win32';

export function run(command, args, signal, timeoutMs = 120_000) {
  return new Promise((resolveRun, reject) => {
    const child = spawn(command, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', chunk => { output = (output + chunk).slice(-200_000); });
    child.stderr.on('data', chunk => { output = (output + chunk).slice(-200_000); });
    const kill = () => child.kill();
    const timer = setTimeout(kill, timeoutMs);
    signal?.addEventListener('abort', kill, { once: true });
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('close', code => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', kill);
      if (signal?.aborted) reject(signal.reason);
      else if (code === 0) resolveRun(output);
      else reject(new Error(output.trim().split('\n').slice(-2).join(' ') || 'mã thoát ' + code));
    });
  });
}

function powershell(script, timeoutMs) {
  return run('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand',
    Buffer.from(script, 'utf16le').toString('base64')], undefined, timeoutMs);
}

// { pid, app } for the running Photoshop, or null. `app` is what reopens it (macOS only here;
// Windows needs PowerShell for the path, see photoshopApp). Throws when the system cannot tell.
export async function findPhotoshop() {
  if (windows) {
    const output = await run('tasklist.exe', ['/FO', 'CSV', '/NH', '/FI', 'IMAGENAME eq Photoshop.exe']);
    const pid = Number(output.match(/^"Photoshop\.exe","(\d+)"/im)?.[1]);
    return pid ? { pid, app: null } : null;
  }
  const output = await run('/bin/ps', ['-axo', 'pid=,comm=']);
  for (const line of output.split('\n')) {
    const match = line.match(/^\s*(\d+)\s+(.*\/Adobe Photoshop[^/]*\.app)\/Contents\/MacOS\/Adobe Photoshop[^/]*$/);
    if (match) return { pid: Number(match[1]), app: match[2] };
  }
  return null;
}

// Cheap enough to call often, unlike listing every process.
export function processAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

export async function photoshopApp(found) {
  if (!windows) return found.app;
  const path = (await powershell(`[Console]::OutputEncoding = [Text.Encoding]::UTF8; (Get-Process -Id ${found.pid}).Path`, 30_000)).trim();
  if (!/\\Photoshop\.exe$/i.test(path)) throw new Error('Không tìm thấy đường dẫn Photoshop.');
  return path;
}

// Same as choosing Quit: Photoshop still asks about unsaved files, and the user can cancel.
export async function quitPhotoshop(pid) {
  if (windows) {
    const output = await powershell(`(Get-Process -Id ${pid}).CloseMainWindow()`, 30_000);
    if (!/True/i.test(output)) throw new Error('Photoshop không nhận lệnh tắt.');
    return;
  }
  const output = await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e',
    `ObjC.import('AppKit'); $.NSRunningApplication.runningApplicationWithProcessIdentifier(${Number(pid)}).terminate`], undefined, 30_000);
  if (!/true/i.test(output)) throw new Error('Photoshop không nhận lệnh tắt.');
}

export async function openPhotoshop(app) {
  if (windows) await powershell(`Start-Process -FilePath '${app.replaceAll("'", "''")}'`, 30_000);
  else await run('/usr/bin/open', [app], undefined, 60_000);
}

// Best effort: the message also shows in the panel.
export async function notify(message) {
  if (windows) {
    const text = message.replaceAll("'", "''");
    await powershell(`Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$icon = New-Object System.Windows.Forms.NotifyIcon
$icon.Icon = [System.Drawing.SystemIcons]::Information
$icon.Visible = $true
$icon.ShowBalloonTip(8000, 'TTPQ AI Studio', '${text}', 'Info')
Start-Sleep -Seconds 8
$icon.Dispose()`, 30_000);
  } else {
    await run('/usr/bin/osascript', ['-e', 'on run argv', '-e', 'display notification (item 1 of argv) with title "TTPQ AI Studio"',
      '-e', 'end run', message], undefined, 30_000);
  }
}
