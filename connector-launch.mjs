import { spawn } from 'node:child_process';
import { access, mkdir, open, readdir, readFile, realpath, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const appDir = dirname(fileURLToPath(import.meta.url));
const root = resolve(process.env.TTPQ_CONNECTION_DIR || join(homedir(), 'TTPQ AI Studio Connection'));
const logPath = join(root, 'connector.log');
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
  for (let attempt = 0; attempt < 50; attempt++) {
    if (!await running()) return;
    await new Promise(resolveWait => setTimeout(resolveWait, 200));
  }
  throw new Error('Connector chưa dừng. Kiểm tra ' + logPath);
}

async function npmCli() {
  const paths = (process.env.Path ?? process.env.PATH ?? '').split(delimiter).filter(Boolean);
  for (const path of [dirname(process.execPath), ...paths]) {
    const candidate = process.platform === 'win32'
      ? join(path, 'node_modules', 'npm', 'bin', 'npm-cli.js')
      : join(path, 'npm');
    try {
      await access(candidate);
      const entry = await realpath(candidate);
      if (entry.endsWith('npm-cli.js')) return entry;
    } catch {
      // Try the next Node installation.
    }
  }
  throw new Error('Không tìm thấy npm. Cài Node.js 22+ kèm npm rồi mở lại Connector.');
}

async function start() {
  await mkdir(root, { recursive: true, mode: 0o700 });
  if (await running()) return;
  const lockPath = join(root, 'launcher.lock');
  const lock = await open(lockPath, 'wx', 0o600).catch(error => {
    if (error.code === 'EEXIST') throw new Error('Connector đang khởi động. Nếu lần trước bị gián đoạn, kiểm tra connector.log và tệp launcher.lock.');
    throw error;
  });
  try {
    if (await running()) return;
    const npm = await npmCli();
    const output = await open(logPath, 'a', 0o600);
    let failure;
    try {
      const child = spawn(process.execPath, [
        npm, 'exec', '--yes', '--package=@openai/codex@0.177.3', '--',
        process.execPath, join(appDir, 'helper.mjs'),
      ], {
        cwd: appDir,
        detached: true,
        windowsHide: true,
        stdio: ['ignore', output.fd, output.fd],
      });
      child.once('error', error => { failure = error.message; });
      child.once('exit', code => { failure = 'Connector đã thoát (mã ' + code + ').'; });
      child.unref();
    } finally {
      await output.close();
    }
    for (let attempt = 0; attempt < 120; attempt++) {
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
  if (process.argv[2] === '--import') throw new Error('Đã bỏ kéo thả. Dùng + Tham chiếu → Chọn tệp trong Photoshop.');
  else if (process.argv[2] === '--stop') await stop();
  else await start();
  console.log(root);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
