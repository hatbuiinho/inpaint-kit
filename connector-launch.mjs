import { spawn } from 'node:child_process';
import { mkdir, open, readdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { delimiter, dirname, join } from 'node:path';
import { appDir, codexExecArgs, installInfo, logPath, npmCli, readCodexConfig, root } from './connector-config.mjs';

if (process.platform === 'win32') {
  process.env.PATH = [dirname(process.execPath), process.env.PATH ?? ''].join(delimiter);
}

async function activeSessions() {
  const entries = await readdir(root, { withFileTypes: true }).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const sessions = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !/^session-[a-z0-9]+$/i.test(entry.name)) continue;
    const dir = join(root, entry.name);
    const value = await readFile(join(dir, 'heartbeat'), 'utf8').catch(() => '');
    const age = Date.now() - Number(value);
    if (age >= -1000 && age < 10_000) sessions.push(dir);
  }
  return sessions;
}

async function running() {
  return (await activeSessions()).length > 0;
}

async function stop() {
  if (!await running()) return;
  for (const session of await activeSessions()) {
    await writeFile(join(session, 'stop'), '', { flag: 'wx', mode: 0o600 }).catch(error => {
      if (error.code !== 'EEXIST' && error.code !== 'ENOENT') throw error;
    });
  }
  for (let attempt = 0; attempt < 150; attempt++) {
    if (!await running()) return;
    await new Promise(resolveWait => setTimeout(resolveWait, 200));
  }
  throw new Error('Connector chưa dừng. Kiểm tra ' + logPath);
}

// Lets the Photoshop panel offer "Mở Connector" when no session is running.
async function describeLauncher() {
  const installed = await installInfo();
  const info = {
    appDir,
    macApp: process.platform === 'darwin' ? installed?.macApp || join(appDir, 'TTPQ Connector.app') : null,
    windowsLauncher: process.platform === 'win32' ? join(appDir, 'TTPQ Connector Windows.vbs') : null,
    platform: process.platform,
  };
  await writeFile(join(root, 'connector.json'), JSON.stringify(info, null, 2), { mode: 0o600 });
}

async function start() {
  await mkdir(root, { recursive: true, mode: 0o700 });
  await describeLauncher();
  if (await running()) return;
  const lockPath = join(root, 'launcher.lock');
  const lock = await open(lockPath, 'wx', 0o600).catch(error => {
    if (error.code === 'EEXIST') throw new Error('Connector đang khởi động. Nếu lần trước bị gián đoạn, kiểm tra connector.log và tệp launcher.lock.');
    throw error;
  });
  try {
    if (await running()) return;
    const npm = await npmCli();
    const { version } = await readCodexConfig();
    const output = await open(logPath, 'a', 0o600);
    let failure;
    try {
      const child = spawn(process.execPath, codexExecArgs(npm, version, [process.execPath, join(appDir, 'helper.mjs')]), {
        cwd: appDir,
        detached: true,
        windowsHide: true,
        stdio: ['ignore', output.fd, output.fd],
        env: { ...process.env, TTPQ_CODEX_VERSION: version },
      });
      child.once('error', error => { failure = error.message; });
      child.once('exit', code => { failure = 'Connector đã thoát (mã ' + code + ').'; });
      child.unref();
    } finally {
      await output.close();
    }
    for (let attempt = 0; attempt < 240; attempt++) {
      if (failure) throw new Error(failure + ' Xem ' + logPath);
      if (await running()) return;
      await new Promise(resolveWait => setTimeout(resolveWait, 500));
    }
    throw new Error('Chưa thấy Connector sẵn sàng. Kiểm tra ' + logPath);
  } finally {
    await lock.close();
    await unlink(lockPath);
  }
}

try {
  const command = process.argv[2];
  if (command === '--import') throw new Error('Đã bỏ kéo thả. Dùng + Tham chiếu → Chọn tệp trong Photoshop.');
  if (command === '--codex-version') {
    console.log((await readCodexConfig()).version);
  } else {
    if (command === '--stop') await stop();
    else if (command === '--restart') {
      // Started by the helper after a Codex update: give it time to send its reply first.
      await new Promise(resolveWait => setTimeout(resolveWait, 1500));
      await stop();
      await start();
    } else {
      // The macOS app opens silently. Only opening it again, while the Connector runs, shows its window.
      if (command === '--open' && await running()) console.log('CONNECTOR_RUNNING');
      await start();
    }
    console.log(root);
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
