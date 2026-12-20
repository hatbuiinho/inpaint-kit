import { execFile } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { appDir, npmCli } from './connector-config.mjs';

const windows = process.platform === 'win32';
const executable = windows ? 'claude.exe' : 'claude';
const prefix = join(appDir, 'claude-cli');
const managed = windows
  ? join(prefix, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', executable)
  : join(prefix, 'bin', executable);
const missing = error => ['ENOENT', 'EACCES'].includes(error?.code);
const notInstalled = () => Object.assign(new Error('Chưa tìm thấy Claude Code. Vào Cài đặt › Suy nghĩ để cài Claude Code.'), { code: 'CLAUDE_NOT_INSTALLED' });
export const claudeOptions = {
  models: [{ id: 'haiku', label: 'Haiku' }, { id: 'sonnet', label: 'Sonnet' }, { id: 'opus', label: 'Opus' }],
  efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
};

async function withClaude(run) {
  const commands = [managed, join(homedir(), '.local', 'bin', executable), executable];
  // The macOS Connector can be started by launchd with a system-only PATH.
  if (process.platform === 'darwin') commands.push('/opt/homebrew/bin/claude', '/usr/local/bin/claude');
  for (const command of commands) {
    try { return await run(command); } catch (error) {
      if (!missing(error)) throw error;
    }
  }
  throw notInstalled();
}

function commandResult(command, args, signal, timeout) {
  return new Promise((resolve, reject) => {
    const child = execFile(command, args, { cwd: appDir, signal, timeout, windowsHide: true }, (error, stdout) => {
      if (signal?.aborted) reject(signal.reason);
      else if (missing(error)) reject(error);
      else resolve({ error, stdout });
    });
    child.stdin.end();
  });
}

export async function claudeInfo(signal) {
  try {
    return await withClaude(async command => {
      const { stdout, error } = await commandResult(command, ['auth', 'status'], signal, 15_000);
      let status;
      try { status = JSON.parse(stdout); } catch {}
      return { installed: true, signedIn: typeof status?.loggedIn === 'boolean' ? status.loggedIn : false,
        authAvailable: typeof status?.loggedIn === 'boolean' && !error?.killed };
    });
  } catch (error) {
    if (error.code !== 'CLAUDE_NOT_INSTALLED') throw error;
    return { installed: false, signedIn: false, authAvailable: false };
  }
}

export async function claudeInstall(signal) {
  const npm = await npmCli();
  await mkdir(prefix, { recursive: true, mode: 0o700 });
  const { error } = await commandResult(process.execPath, [npm, 'install', '--global', '--prefix', prefix,
    '--no-audit', '--no-fund', '@anthropic-ai/claude-code@latest'], signal, 6 * 60_000);
  if (error) throw new Error('Không cài được Claude Code từ npm. Kiểm tra kết nối mạng rồi thử lại.');
  const checked = await commandResult(managed, ['--version'], signal, 15_000).catch(error => {
    if (!missing(error)) throw error;
    return { error };
  });
  if (checked.error) throw new Error('npm chưa cài được bản Claude Code chạy trên máy này.');
  return claudeInfo(signal);
}

export async function claudeLogin(signal) {
  const { error } = await withClaude(command => commandResult(command, ['auth', 'login'], signal, 5 * 60_000));
  const status = await claudeInfo(signal);
  if (error || !status.signedIn) throw new Error('Claude Code chưa đăng nhập xong. Hoàn tất xác thực trong trình duyệt rồi thử lại.');
  return status;
}

function mediaType(bytes) {
  if (bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'image/png';
  if (bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) return 'image/jpeg';
  if (/^GIF8[79]a$/.test(bytes.toString('ascii', 0, 6))) return 'image/gif';
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  throw new Error('Claude chỉ nhận ảnh PNG, JPEG, GIF hoặc WebP.');
}

// Use Claude Code's existing login. A structured stdin message sends images directly,
// so the model does not need shell or filesystem tools to read the attachments.
export async function askClaude({ workspace, signal, developerInstructions, outputSchema, text, images, model, effort }) {
  if (model && !claudeOptions.models.some(option => option.id === model)) throw new Error('Model Claude không hợp lệ.');
  if (effort && !claudeOptions.efforts.includes(effort)) throw new Error('Effort Claude không hợp lệ.');
  const content = [{ type: 'text', text }];
  for (const path of images) {
    const bytes = await readFile(path, { signal });
    content.push({ type: 'image', source: { type: 'base64', media_type: mediaType(bytes), data: bytes.toString('base64') } });
  }
  const input = JSON.stringify({ type: 'user', message: { role: 'user', content } }) + '\n';
  const args = ['--print', '--input-format', 'stream-json', '--output-format', 'json',
    '--no-session-persistence', '--tools', '', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}',
    '--setting-sources', '', '--system-prompt', developerInstructions, '--json-schema', JSON.stringify(outputSchema)];
  if (model) args.push('--model', model);
  if (effort) args.push('--effort', effort);
  return withClaude(command => new Promise((resolve, reject) => {
    const child = execFile(command, args, {
      cwd: workspace, signal, timeout: 20 * 60_000, maxBuffer: 8 * 1024 * 1024, windowsHide: true,
    }, (error, stdout, stderr) => {
      if (signal?.aborted) return reject(signal.reason);
      if (missing(error)) return reject(error);
      let reply;
      try { reply = JSON.parse(stdout); } catch {}
      if (!error && reply && !reply.is_error && reply.structured_output != null) {
        return resolve(JSON.stringify(reply.structured_output));
      }
      const reason = (reply?.errors?.join?.('; ') || reply?.result || stderr.trim()).toString().slice(0, 500);
      reject(new Error('Claude không trả về kết quả theo định dạng yêu cầu. ' +
        (reason || 'Kiểm tra đăng nhập Claude Code và thử lại.')));
    });
    // The process may exit before consuming stdin (missing CLI, expired login, or cancellation).
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  }));
}
