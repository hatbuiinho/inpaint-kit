import { mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { withCodex, newThread, requireChatGPT, listImageWorkflowModels } from './codex.mjs';

const mode = process.argv[2] ?? 'probe';
if (!['status', 'login', 'probe', 'smoke'].includes(mode)) {
  console.error('Usage: node probe.mjs [status|login|probe|smoke]');
  process.exit(2);
}

const workspace = await mkdtemp(join(tmpdir(), 'inpaintkit-probe-'));
try {
  await withCodex(workspace, async ({ request, observe, imageTurn, initialized }) => {
    let { account } = await request('account/read', { refreshToken: false });
    if (mode === 'smoke') {
      // Used before switching Codex versions: exercise every App Server call the plugin
      // depends on except image generation, so no quota is spent.
      const report = { userAgent: initialized?.userAgent ?? null, auth: account?.type ?? null };
      if (account?.type === 'chatgpt') {
        const models = await listImageWorkflowModels(request);
        if (!models.length) throw new Error('Không có model nào nhận ảnh.');
        report.models = models.length;
        report.thread = Boolean(await newThread(request, workspace));
      }
      console.log(JSON.stringify(report));
      return;
    }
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
    // imageTurn returns before the turn ends, so the edit needs its own thread.
    const edited = await imageTurn(await newThread(request, workspace),
      'Edit the attached original: change only the left mug to cobalt blue. Keep the right mug white and preserve framing, lighting and all object positions.', 'edited.png', original);
    console.log(edited);
  });
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
