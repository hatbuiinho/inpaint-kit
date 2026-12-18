// Nano Banana through the official Antigravity CLI (`agy`), signed in by the user
// with their own Google account. The Connector only runs the unmodified CLI in
// headless mode; it never reads or stores the Google session.
import { spawn } from 'node:child_process';
import { access, chmod, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, delimiter, join } from 'node:path';
import { createInterface } from 'node:readline';
import { root } from './connector-config.mjs';

const brainDir = join(homedir(), '.gemini', 'antigravity-cli', 'brain');
const conversationId = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const ratios = [[1, 1], [5, 4], [4, 5], [4, 3], [3, 4], [3, 2], [2, 3], [16, 9], [9, 16], [21, 9]];
// For this run only: the agent may look at the workspace and draw, nothing else.
// Anything that would ask for approval is refused, because nobody can answer.
const settings = JSON.stringify({
  agentMode: '',
  permissions: { deny: ['command(*)', 'read_url(*)', 'execute_url(*)', 'mcp(*)'] },
});

async function findAgy() {
  const name = process.platform === 'win32' ? 'agy.exe' : 'agy';
  const folders = [
    ...(process.env.Path ?? process.env.PATH ?? '').split(delimiter),
    join(homedir(), '.local', 'bin'),
    ...(process.env.LOCALAPPDATA ? [join(process.env.LOCALAPPDATA, 'agy', 'bin')] : []),
    '/opt/homebrew/bin', '/usr/local/bin',
  ].filter(Boolean);
  for (const path of [process.env.TTPQ_AGY_BIN, ...folders.map(folder => join(folder, name))]) {
    if (!path) continue;
    try {
      await access(path);
      return path;
    } catch {
      // Keep looking.
    }
  }
  return null;
}

function runAgy(command, args, { cwd, signal, timeoutMs, onLine, label = 'Antigravity' }) {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const child = spawn(command, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const lines = createInterface({ input: child.stdout });
    let output = '';
    let errors = '';
    let failure;
    const stop = error => {
      failure ??= error;
      child.kill();
    };
    const cancel = () => stop(signal.reason);
    const timer = setTimeout(() => stop(new Error(label + ' không trả kết quả sau ' + Math.round(timeoutMs / 1000) + ' giây.')), timeoutMs);
    signal?.addEventListener('abort', cancel, { once: true });
    lines.on('line', line => {
      output += line + '\n';
      onLine?.(line);
    });
    child.stderr.on('data', chunk => { errors = (errors + chunk).slice(-4000); });
    child.once('error', error => { failure ??= error; });
    child.once('close', code => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
      if (failure) reject(failure);
      else resolve({ code, output, errors });
    });
  });
}

function antigravityError(text) {
  if (/authentication|sign in|log in|not logged in|\b401\b/i.test(text)) {
    const error = new Error('Cần đăng nhập Google cho Antigravity. Mở Cài đặt → Tài khoản → NB3 → Đăng nhập Google.');
    error.needsGoogleLogin = true;
    return error;
  }
  if (/\b429\b|quota|resource.?exhausted|rate.?limit/i.test(text)) {
    return new Error('Đã hết hạn mức tạo ảnh của tài khoản Google (tính theo từng 5 giờ). Thử lại sau, hoặc chuyển sang GPT Image.');
  }
  return new Error('Nano Banana không trả ảnh.' + (text.trim() ? ' Phản hồi: ' + text.trim().slice(0, 360) : ''));
}

// Spends no image quota.
export async function antigravityInfo() {
  const command = await findAgy();
  if (!command) return { installed: false, signedIn: false };
  const version = (await runAgy(command, ['--version'], { timeoutMs: 15_000 })).output.trim();
  const { output, errors } = await runAgy(command, ['usage', '--json'], { timeoutMs: 30_000 });
  let usage;
  try {
    usage = JSON.parse(output);
  } catch {
    // Signed out: the CLI answers with a plain sentence.
  }
  if (usage?.status !== 'SUCCESS') {
    const text = output + errors;
    return { installed: true, signedIn: false, version, error: /sign in|auth/i.test(text) ? null : text.trim().slice(0, 300) || null };
  }
  const buckets = (usage.command?.data?.groups ?? []).find(group => /gemini/i.test(group.name))?.buckets ?? [];
  return {
    installed: true, signedIn: true, version,
    limits: buckets.map(bucket => ({
      window: bucket.window, remaining: bucket.remaining_fraction ?? null, resetsAt: Date.parse(bucket.reset_time) || null,
    })),
  };
}

// Google's own one-line installers, run only when the user asks for it. They install for
// this user without administrator rights and verify the download's SHA-512 themselves.
export const installCommand = process.platform === 'win32'
  ? 'irm https://antigravity.google/cli/install.ps1 | iex'
  : 'curl -fsSL https://antigravity.google/cli/install.sh | bash';

export async function antigravityInstall(signal) {
  if (!await findAgy()) {
    console.log('[TTPQ] Đang cài Antigravity CLI từ antigravity.google…');
    const [command, args] = process.platform === 'win32'
      ? [join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command',
        // Windows PowerShell 5.1 may default to old TLS, and its progress bar slows downloads down a lot.
        "$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'; " +
        '[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12; ' +
        installCommand]]
      : ['/bin/bash', ['-c', 'set -o pipefail; ' + installCommand]];
    let result;
    try {
      result = await runAgy(command, args, { cwd: homedir(), signal, timeoutMs: 10 * 60_000, label: 'Trình cài Antigravity' });
    } catch (error) {
      if (signal?.aborted) throw error;
      result = { code: 1, output: '', errors: error.message };
    }
    if (!await findAgy()) {
      const reason = (result.errors.trim() || result.output.trim()).split('\n').slice(-4).join(' ').slice(0, 400);
      throw new Error('Không cài được Antigravity CLI.' + (reason ? ' ' + reason : '') +
        ' Có thể tự chạy lệnh này trong ' + (process.platform === 'win32' ? 'PowerShell' : 'Terminal') + ': ' + installCommand);
    }
  }
  return antigravityInfo();
}

// `agy login` may ask which plan to use, so it needs a real terminal window.
export async function antigravityLogin() {
  const command = await findAgy();
  if (!command) throw new Error('Chưa cài Antigravity CLI. Mở Cài đặt → Tài khoản → NB3 → Cài Antigravity CLI.');
  const windows = process.platform === 'win32';
  const script = join(root, windows ? 'google-login.cmd' : 'google-login.command');
  await writeFile(script, windows ? '@echo off\r\n"' + command + '" login\r\npause\r\n'
    : '#!/bin/sh\n\'' + command.replaceAll("'", "'\\''") + '\' login\n', { mode: 0o700 });
  if (!windows) await chmod(script, 0o700);
  await new Promise((resolve, reject) => {
    const child = windows
      ? spawn('cmd.exe', ['/d', '/c', 'start', '', script], { detached: true, stdio: 'ignore' })
      : spawn('open', [script], { stdio: 'ignore' });
    child.once('error', reject);
    child.once('exit', code => code === 0 ? resolve() : reject(new Error('Không mở được cửa sổ đăng nhập.')));
  });
  return { ok: true };
}

function nearestRatio([width, height]) {
  const distance = ([w, h]) => Math.abs(Math.log(width / height) - Math.log(w / h));
  return ratios.reduce((best, ratio) => distance(ratio) < distance(best) ? ratio : best).join(':');
}

function isImage(bytes) {
  const head = bytes.subarray(0, 12).toString('hex');
  return head.startsWith('ffd8ff') || head.startsWith('89504e470d0a1a0a');
}

async function findResult(id, response) {
  const folder = join(brainDir, id);
  const files = await readdir(folder).catch(() => []);
  const images = await Promise.all(files.filter(name => /\.(png|jpe?g)$/i.test(name)).map(async name => ({
    path: join(folder, name), named: response.includes(basename(name)), time: (await stat(join(folder, name))).mtimeMs,
  })));
  images.sort((a, b) => b.named - a.named || b.time - a.time);
  return images[0]?.path;
}

// images: absolute paths inside workspace, in the attachment order the prompt uses.
export async function antigravityImage({ workspace, prompt, images, ratio, signal, onStarted }) {
  const command = await findAgy();
  if (!command) throw new Error('Chưa cài Antigravity CLI. Mở Cài đặt → Tài khoản → NB3 → Cài Antigravity CLI.');
  const request = [
    'Make exactly one image with the built-in image generation tool: one attempt, no retries and no second version. ' +
      'Do not run commands, write files, browse, or ask questions.',
    images.length
      ? 'Pass these files as the input images, all of them, in this order:\n' +
        images.map((path, index) => 'Attachment ' + (index + 1) + ': ' + path).join('\n')
      : 'There are no input images.',
    'Aspect ratio: ' + nearestRatio(ratio) + '.',
    'The text between the image_prompt tags is the final prompt. Give it to the image tool word for word: ' +
      'do not summarize, translate, or add to it. If you delegate to a subagent, pass these instructions and the full text along unchanged.',
    '<image_prompt>\n' + prompt + '\n</image_prompt>',
    'Reply with only the absolute path of the resulting image.',
  ].join('\n\n');
  const conversations = new Set();
  let result;
  try {
    const { output, errors } = await runAgy(command, [
      '--output-format', 'stream-json', '--disable-slash-commands', '--effort', 'low', '--settings', settings, '--print', request,
    ], {
      cwd: workspace, signal, timeoutMs: 300_000,
      onLine: line => {
        let message;
        try {
          message = JSON.parse(line);
        } catch {
          return;
        }
        if (message.event === 'init') {
          if (conversationId.test(message.conversation_id)) conversations.add(message.conversation_id);
          onStarted?.();
        }
        for (const agent of message.step_update?.subagent_info?.subagents ?? []) {
          if (conversationId.test(agent.conversation_id)) conversations.add(agent.conversation_id);
        }
        if (message.event === 'result') result = message.result;
      },
    });
    const [id] = conversations;
    if (result?.status !== 'SUCCESS' || !id) throw antigravityError([result?.error, errors, result ? '' : output].filter(Boolean).join('\n'));
    const path = await findResult(id, result.response ?? '');
    if (!path) throw antigravityError((result.response ?? '') + '\n' + errors);
    const bytes = await readFile(path);
    if (!isImage(bytes)) throw new Error('Nano Banana trả về tệp không phải PNG/JPG.');
    return bytes;
  } finally {
    // The run leaves a copy of the project's pictures in Antigravity's history; remove only what this run created.
    if (conversations.size) {
      await runAgy(command, ['conversations', 'clean', '--yes', ...conversations], { timeoutMs: 20_000 })
        .catch(error => console.error('[TTPQ] Không dọn được phiên Antigravity: ' + error.message));
      // `conversations clean` keeps the generated pictures on disk.
      for (const id of conversations) await rm(join(brainDir, id), { recursive: true, force: true }).catch(console.error);
    }
  }
}
