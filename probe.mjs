import { mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { withCodex, newThread, requireChatGPT } from './codex.mjs';

const mode = process.argv[2] ?? 'probe';
if (!['status', 'login', 'probe'].includes(mode)) {
  console.error('Usage: node probe.mjs [status|login|probe]');
  process.exit(2);
}

const workspace = await mkdtemp(join(tmpdir(), 'inpaintkit-probe-'));
try {
  await withCodex(workspace, async ({ request, observe, imageTurn }) => {
    let { account } = await request('account/read', { refreshToken: false });
    if (mode === 'login' && account?.type !== 'chatgpt') {
      const { match } = await observe(async () => {
        const login = await request('account/login/start', { type: 'chatgpt' });
        if (process.platform === 'win32' && process.argv.includes('--open-browser') &&
            new URL(login.authUrl).protocol === 'https:') {
          const browser = spawn('explorer.exe', [login.authUrl], { stdio: 'ignore', windowsHide: true });
          browser.on('error', () => console.error('Could not open the browser automatically.'));
          browser.unref();
        }
        console.log('Open this private URL in your browser and leave this command running:\n' + login.authUrl);
        return login;
      }, ({ method }) => method === 'account/login/completed',
      ({ params }, login) => params.loginId === login.loginId, 300_000);
      if (!match.params.success) throw new Error('ChatGPT sign-in failed.');
      ({ account } = await request('account/read', { refreshToken: false }));
    }
    console.log(`Authentication: ${account?.type ?? 'signed out'}${account?.planType ? ' (' + account.planType + ')' : ''}`);
    if (mode !== 'status') requireChatGPT(account);
    if (mode !== 'probe') return;

    const threadId = await newThread(request, workspace);
    const original = await imageTurn(threadId,
      'Create a square studio photo of two identical matte white mugs on a gray table, side by side with space between them.', 'generated.png');
    console.log(original);
    const edited = await imageTurn(threadId,
      'Edit the attached original: change only the left mug to cobalt blue. Keep the right mug white and preserve framing, lighting and all object positions.', 'edited.png', original);
    console.log(edited);
  });
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
