import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { createInterface } from 'node:readline';
import { access, readFile, writeFile } from 'node:fs/promises';
import { delimiter, isAbsolute, join } from 'node:path';

async function codexCommand() {
  const override = process.env.INPAINTKIT_CODEX_BIN;
  if (override) return { command: override, args: [] };
  if (process.platform === 'win32') {
    // npm installs a .cmd shim on Windows; run its JS entry without a shell.
    const searchPath = process.env.Path ?? process.env.PATH ?? '';
    for (const directory of searchPath.split(delimiter).filter(Boolean)) {
      for (const entry of [
        join(directory, '..', '@openai', 'codex', 'bin', 'codex.js'),
        join(directory, 'node_modules', '@openai', 'codex', 'bin', 'codex.js'),
      ]) {
        try {
          await access(entry);
          return { command: process.execPath, args: [entry] };
        } catch {
          // Continue searching npm's local and global install locations.
        }
      }
    }
    return { command: 'codex.exe', args: [] };
  }
  return { command: 'codex', args: [] };
}

// options.experimental opts into experimental app-server fields (dynamic tools);
// options.onServerRequest(message) answers requests the server sends (e.g. item/tool/call).
export async function withCodex(workspace, run, signal, options = {}) {
  signal?.throwIfAborted();
  const env = { ...process.env };
  delete env.OPENAI_API_KEY;
  delete env.CODEX_API_KEY;

  const { command, args } = await codexCommand();
  signal?.throwIfAborted();
  const server = spawn(command, [...args,
    '-c', 'model_provider="openai"', 'app-server',
  ], { cwd: workspace, env, stdio: ['pipe', 'pipe', 'inherit'] });
  const messages = new EventEmitter();
  const pending = new Map();
  const lines = createInterface({ input: server.stdout });
  let nextId = 0;
  let stopped;

  function stop(error) {
    if (stopped) return;
    stopped = error;
    for (const request of pending.values()) request.reject(error);
    messages.emit('stopped', error);
  }

  server.on('error', stop);
  server.on('exit', (code, signal) => stop(new Error(`App Server exited: ${signal ?? code}`)));
  server.stdin.on('error', stop);
  const cancel = () => stop(signal.reason);
  signal?.addEventListener('abort', cancel, { once: true });

  function send(message) {
    if (stopped) throw stopped;
    server.stdin.write(JSON.stringify(message) + '\n');
  }

  lines.on('line', line => {
    try {
      const message = JSON.parse(line);
      if (message.method && message.id != null) {
        const answer = options.onServerRequest?.(message);
        if (!answer) {
          send({ id: message.id, error: { code: -32601, message: 'Probe does not handle server requests' } });
        } else {
          Promise.resolve(answer).then(
            result => { if (!stopped) send({ id: message.id, result }); },
            error => { if (!stopped) send({ id: message.id, error: { code: -32000, message: error.message } }); },
          );
        }
      } else if (message.method) {
        messages.emit('notification', message);
      } else {
        const request = pending.get(message.id);
        if (message.error) request?.reject(new Error(message.error.message));
        else request?.resolve(message.result);
      }
    } catch (error) {
      stop(error);
    }
  });

  async function request(method, params) {
    const id = ++nextId;
    const { promise, resolve, reject } = Promise.withResolvers();
    pending.set(id, { resolve, reject });
    const timeout = setTimeout(() => reject(new Error(`Timed out: ${method}`)), 30_000);
    try {
      send({ id, method, params });
      return await promise;
    } finally {
      clearTimeout(timeout);
      pending.delete(id);
    }
  }

  async function observe(action, collect, select, timeoutMs) {
    const notifications = [];
    const listener = message => {
      if (collect(message)) notifications.push(message);
    };
    messages.on('notification', listener);
    try {
      const result = await action();
      return await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => finish(reject, new Error('Timed out waiting for App Server')), timeoutMs);
        function finish(callback, value) {
          clearTimeout(timeout);
          messages.off('notification', check);
          messages.off('stopped', onStop);
          callback(value);
        }
        function onStop(error) {
          finish(reject, error);
        }
        function check() {
          const match = notifications.find(message => select(message, result));
          if (match) finish(resolve, { match, notifications, result });
        }
        messages.on('notification', check);
        messages.on('stopped', onStop);
        if (stopped) onStop(stopped);
        else check();
      });
    } finally {
      messages.off('notification', listener);
    }
  }

  async function imageTurn(threadId, text, filename, source, onStarted, settings = {}, references = []) {
    const input = [{ type: 'text', text: 'Use the built-in image generation tool, not code or an API key. Generate exactly one image. ' +
      'Call the tool immediately with the request below; do not read files, plan, inspect, or comment before or after the call.\n\n' + text }];
    if (source) input.push({ type: 'localImage', path: source });
    for (const path of references) input.push({ type: 'localImage', path });
    const isSavedImage = item => item?.type === 'imageGeneration' && isAbsolute(item.savedPath ?? '');
    const { match, notifications, result } = await observe(
      async () => {
        const started = await request('turn/start', { threadId, input, ...settings });
        await onStarted?.();
        return started;
      },
      ({ method, params }) => params?.threadId === threadId &&
        ['item/completed', 'turn/completed'].includes(method),
      // The picture is all we need: do not wait for Codex's closing remark about it.
      ({ method, params }, started) => method === 'turn/completed' ? params.turn.id === started.turn.id
        : params.turnId === started.turn.id && isSavedImage(params.item),
      300_000,
    );
    const { turn } = match.params;
    if (turn && turn.status !== 'completed') {
      throw new Error(`Turn ${turn.status}: ${turn.error?.message ?? turn.id}`);
    }
    const items = notifications.filter(({ method, params }) =>
      method === 'item/completed' && params.turnId === result.turn.id).map(({ params }) => params.item);
    const image = items.find(isSavedImage);
    if (!image) {
      const answer = items.filter(item => item.type === 'agentMessage' && item.text?.trim()).at(-1)?.text.trim();
      throw new Error('GPT Image không trả ảnh.' + (answer ? ' Phản hồi từ Codex: ' + answer.slice(0, 360) : ''));
    }
    const bytes = await readFile(image.savedPath);
    if (bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') {
      throw new Error('Expected a PNG from the built-in image tool');
    }
    const output = join(workspace, filename);
    await writeFile(output, bytes, { flag: 'wx', mode: 0o600 });
    return output;
  }

  try {
    const initialized = await request('initialize', {
      clientInfo: { name: 'inpaintkit_probe', version: '0.1.0' },
      ...(options.experimental ? { capabilities: { experimentalApi: true } } : {}),
    });
    send({ method: 'initialized' });
    return await run({ request, observe, imageTurn, initialized, messages });
  } finally {
    signal?.removeEventListener('abort', cancel);
    lines.close();
    server.stdin.end();
    server.kill();
  }
}

export function requireChatGPT(account) {
  if (account?.type !== 'chatgpt') {
    throw new Error('Cần đăng nhập ChatGPT. Mở Cài đặt → Tài khoản → Codex trong panel.');
  }
}

export async function listImageWorkflowModels(request) {
  const models = new Map();
  let cursor;
  do {
    const page = await request('model/list', { includeHidden: false, cursor });
    for (const item of page.data) {
      if (item.hidden || (item.inputModalities && !item.inputModalities.includes('image'))) continue;
      models.set(item.model, {
        id: item.model,
        label: item.displayName,
        isDefault: item.isDefault,
        defaultEffort: item.defaultReasoningEffort,
        efforts: item.supportedReasoningEfforts.map(option => option.reasoningEffort),
      });
    }
    cursor = page.nextCursor;
  } while (cursor);
  return [...models.values()];
}

export async function newThread(request, workspace) {
  const { thread } = await request('thread/start', {
    cwd: workspace, ephemeral: true, approvalPolicy: 'never', sandbox: 'workspace-write',
  });
  return thread.id;
}
