import { spawn } from 'node:child_process';
import { lstat, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { withCodex, newThread, requireChatGPT, listImageWorkflowModels } from './codex.mjs';
import { claudeInfo, claudeInstall, claudeLogin, claudeOptions } from './claude.mjs';
import {
  appDir, codexExecArgs, codexPackage, installInfo, isVersion, nodeSatisfies, npmCli, productVersion, readCodexConfig,
  root, verifiedCodexVersion, writeCodexConfig,
} from './connector-config.mjs';
import { appInfo, appRollback, appUpdate, diagnostics, indesignUpdate, indesignUpdateInfo, photoshopRestart, pluginInstall, pluginState } from './updater.mjs';
import { copyImage } from './clipboard.mjs';
import { photoshopAgent } from './ps-agent.mjs';
import { checkWish, rewritePrompt } from './rewrite.mjs';
import { layoutPlan } from './layout.mjs';
import { translateScript } from './translate.mjs';
import { sceneIdeas, scenePrompt, sceneStaging } from './scenes.mjs';
import { chapterDirection } from './direction.mjs';
import { checkJob } from './check.mjs';
import { lookJob, pictureJob, toPng } from './picture.mjs';
import { storyboardCards } from './storyboard.mjs';
import { antigravityImage, antigravityInfo, antigravityInstall, antigravityLogin } from './antigravity.mjs';
import { disconnect as disconnectChrome, using as usingChrome } from './chrome.mjs';
import { flowAllow, flowConnect, flowImage, flowInfo, flowLogin, flowPlaces, flowWarm } from './flow.mjs';
import { chatAllow, chatConnect, chatImage, chatInfo, chatLogin } from './chatgpt.mjs';

const runningCodexVersion = isVersion(process.env.TTPQ_CODEX_VERSION) ? process.env.TTPQ_CODEX_VERSION : null;
await mkdir(root, { recursive: true, mode: 0o700 });
const bridge = await mkdtemp(join(root, 'session-'));
const maxBody = 20 * 1024 * 1024; // a 2048 px crop and its map
const maxPromptLength = 12_000;
const maxReferences = 4;
const maxReferenceBytes = 8 * 1024 * 1024;
const referenceRoleGuidance = new Map([
  ['', 'general visual reference'],
  ['subject', 'preserve the product or character identity, shape, and distinctive details'],
  ['composition', 'follow the framing, layout, and perspective, not the subject or style'],
  ['lighting', 'follow the color palette, lighting, and mood, not the layout'],
  ['style', 'follow the visual treatment and texture, not the subject or layout'],
]);
// Image jobs run side by side up to these limits. Antigravity's image quota is small, so those go one
// at a time; ChatGPT and Flow get a browser tab for each.
const parallelImages = { codex: 3, antigravity: 1, flow: flowPlaces, chatgpt: 2 };
// Other work next to images, how many of each kind at once. A whole chapter asks for many scenes.
const parallelWork = { light: 1, rewrite: 1, 'layout-plan': 1, 'script-translate': 1, 'scene-ideas': 3, 'scene-prompt': 3, 'scene-staging': 3, storyboard: 1, picture: 1, 'flow-warm': flowPlaces, 'picture-look': 3, 'chapter-direct': 1, 'picture-check': 3 };
// Short jobs that may run next to images, one at a time. Everything else (sign-in, updates,
// Codex · Photoshop…) changes shared state and runs alone.
const lightJobs = new Set(['status', 'codex-info', 'claude-info', 'app-info', 'indesign-update-info', 'antigravity-info', 'flow-info', 'chat-info', 'diagnostics', 'copy-image']);
const running = new Map(); // job folder name -> { kind, directory, controller, done }
let scanning = false;
let stopping = false;

async function heartbeat() {
  const temporary = join(bridge, 'heartbeat.tmp');
  await writeFile(temporary, String(Date.now()), { mode: 0o600 });
  await rename(temporary, join(bridge, 'heartbeat'));
}

async function exists(path) {
  try {
    return (await lstat(path)).isFile();
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return false;
  }
}

async function stageReferences(directory, workspace, files) {
  if (!Array.isArray(files) || files.length > maxReferences ||
      files.some((name, index) => name !== `ref-${index + 1}.png` && name !== `ref-${index + 1}.jpg`)) {
    throw new Error('Danh sách ảnh tham chiếu không hợp lệ.');
  }
  const paths = [];
  for (const name of files) {
    const path = join(directory, name);
    const info = await lstat(path);
    if (!info.isFile() || info.size > maxReferenceBytes) throw new Error('Mỗi ảnh tham chiếu phải là PNG/JPG tối đa 8 MB.');
    const bytes = await readFile(path);
    const valid = name.endsWith('.png') ? bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
      : bytes.subarray(0, 3).toString('hex') === 'ffd8ff';
    if (!valid) throw new Error('Ảnh tham chiếu không đúng định dạng PNG/JPG.');
    const target = join(workspace, name);
    await writeFile(target, bytes, { mode: 0o600 });
    paths.push(target);
  }
  return paths;
}

// Check the request and write its images into the workspace. Attachments are numbered
// source, selection guide, references; both image providers receive them in that order.
async function prepareImage(payload, directory, workspace) {
  let source;
  let prompt = 'Create a new standalone image from the description below. No Photoshop source image is attached in this mode. Do not ask for a source image; if the description mentions changing an object, depict the requested final appearance in a new image.\n\n' + payload.prompt;
  if (payload.source) {
    const bytes = Buffer.from(payload.source, 'base64');
    if (bytes.subarray(0, 3).toString('hex') !== 'ffd8ff') throw new Error('Ảnh đầu vào không phải JPEG.');
    source = join(workspace, 'source.jpg');
    await writeFile(source, bytes, { mode: 0o600 });
    prompt = 'Edit attachment 1, the original Photoshop crop. Keep the exact framing, aspect ratio, object locations, colors, white balance, and lighting except as requested. ' + payload.prompt;
    prompt += '\n\nFor a person or character replacement, use the original crop as the authority for pose, scale, and framing. If the original head is fully visible and the user has not asked to reframe, keep the entire replacement head, including hair and headwear, visible with clearance above it. Do not zoom in or enlarge the replacement to match a reference close-up. Keep the new silhouette inside the editable area without clipping anatomical features at its boundary. If larger hair or headwear would not fit, adapt its silhouette naturally rather than cutting it off. Do not invent body parts outside the framing of the original crop.';
  }
  const references = await stageReferences(directory, workspace, payload.references ?? []);
  const roles = payload.referenceRoles;
  if (roles !== undefined && (!Array.isArray(roles) || roles.length !== references.length ||
      roles.some(role => !referenceRoleGuidance.has(role)))) {
    throw new Error('Vai trò ảnh tham chiếu không hợp lệ.');
  }
  const ratio = payload.aspectRatio;
  if (ratio !== undefined) {
    if (!Array.isArray(ratio) || ratio.length !== 2 ||
        ratio.some(value => !Number.isInteger(value) || value < 1 || value > 300000)) {
      throw new Error('Tỉ lệ ảnh tạo không hợp lệ.');
    }
    // An edit already says how to keep the shape of its crop; there the ratio only sets the model's own menu.
    if (!source) prompt = `Target width-to-height ratio: ${ratio[0]}:${ratio[1]}. Compose for that ratio; if the image tool returns a different shape, leave enough space for a centered crop. Do not add bars or borders.\n\n` + prompt;
  }
  let guide;
  if (payload.selectionGuide !== undefined) {
    if (!source || typeof payload.selectionGuide !== 'string') throw new Error('Bản đồ vùng chọn không hợp lệ.');
    const bytes = Buffer.from(payload.selectionGuide, 'base64');
    if (bytes.subarray(0, 3).toString('hex') !== 'ffd8ff') throw new Error('Bản đồ vùng chọn không phải JPEG.');
    guide = join(workspace, 'selection-guide.jpg');
    await writeFile(guide, bytes, { mode: 0o600 });
    prompt = 'Attachment 1 is the original crop. Attachment 2 is a black-and-white location guide aligned to the crop: white identifies where to edit, black identifies what to preserve. Edit only the original crop. Never copy, overlay, or return the guide.\n\n' + prompt;
  }
  if (references.length) {
    const offset = guide ? 2 : source ? 1 : 0;
    const guidance = references.map((_, index) =>
      `Reference ${index + 1} = attachment ${offset + index + 1}: ${referenceRoleGuidance.get(roles?.[index] ?? '')}.`);
    prompt += '\n\nThese numbered images are visual references only. Do not edit or return a reference as the result.\n' + guidance.join('\n');
  }
  return { prompt, source, guide, references };
}

// The log goes into the diagnostics the user may send, so no account or home folder name.
const logText = text => String(text).split('\n')[0].replaceAll(homedir(), '~').replace(/[^\s@]+@[^\s@]+/g, '…').slice(0, 300);

const flowSettings = ({ size, thinking }) => ({ size: size === '1k' ? '1k' : '2k', thinking: thinking === 'low' ? 'Low' : 'Medium' });

async function handle(directory, signal) {
  let workspace;
  let reply;
  let provider;
  let brain;
  let type;
  try {
    const requestFile = join(directory, 'request.json');
    const info = await lstat(requestFile);
    if (!info.isFile() || info.size > maxBody) throw new Error('Yêu cầu không hợp lệ hoặc ảnh quá lớn.');
    const payload = JSON.parse(await readFile(requestFile, 'utf8'));
    provider = payload?.provider;
    brain = payload?.brain;
    type = payload?.type;
    job: {
    const status = payload?.type === 'status';
    if (accountJobs.has(payload?.type)) {
      reply = await accountJob(payload, directory, signal);
      break job;
    }
    if (codexJobs.has(payload?.type)) {
      reply = await codexJob(payload, directory, signal);
      break job;
    }
    if (payload?.type === 'claude-info') { reply = await claudeInfo(signal); break job; }
    if (payload?.type === 'claude-install') { reply = await claudeInstall(signal); break job; }
    if (payload?.type === 'claude-login') { reply = await claudeLogin(signal); break job; }
    if (payload?.type === 'app-info') { reply = await appInfo(payload.force === true); break job; }
    if (payload?.type === 'indesign-update-info') { reply = await indesignUpdateInfo(payload.version, payload.force === true); break job; }
    if (payload?.type === 'indesign-update') { reply = await indesignUpdate(payload.version, directory, signal); break job; }
    if (payload?.type === 'app-update') { reply = await appUpdate(directory, signal); break job; }
    if (payload?.type === 'app-rollback') { reply = await appRollback(directory, signal); break job; }
    if (payload?.type === 'diagnostics') { reply = await diagnostics(); break job; }
    if (payload?.type === 'plugin-install') { reply = await pluginInstall(signal); break job; }
    if (payload?.type === 'photoshop-restart') { reply = await photoshopRestart(); break job; }
    if (payload?.type === 'copy-image') { reply = await copyImage(payload, directory); break job; }
    if (payload?.type === 'antigravity-info') { reply = await antigravityInfo(); break job; }
    if (payload?.type === 'antigravity-install') { reply = await antigravityInstall(signal); break job; }
    if (payload?.type === 'antigravity-login') { reply = await antigravityLogin(); break job; }
    if (payload?.type === 'flow-info') { reply = await flowInfo(); break job; }
    if (payload?.type === 'flow-login') { reply = await flowLogin(signal); break job; }
    if (payload?.type === 'flow-allow') { reply = await flowAllow(); break job; }
    if (payload?.type === 'flow-connect') { reply = await flowConnect(signal); break job; }
    if (payload?.type === 'flow-warm') { // from the InDesign panel, while the AI thinks about the picture
      const ratio = payload.aspectRatio;
      if (!Array.isArray(ratio) || ratio.length !== 2 || !ratio.every(value => Number.isInteger(value) && value > 0)) throw new Error('Tỉ lệ ảnh tạo không hợp lệ.');
      usingChrome.add(directory);
      reply = await flowWarm({ ...flowSettings(payload), ratio, signal });
      break job;
    }
    if (payload?.type === 'chat-info') { reply = await chatInfo(); break job; }
    if (payload?.type === 'chat-login') { reply = await chatLogin(signal); break job; }
    if (payload?.type === 'chat-allow') { reply = await chatAllow(); break job; }
    if (payload?.type === 'chat-connect') { reply = await chatConnect(signal); break job; }
    if (payload?.type === 'ps-agent') { reply = await photoshopAgent(payload, directory, signal); break job; }
    if (payload?.type === 'layout-plan') { // from the InDesign panel
      workspace = await mkdtemp(join(tmpdir(), 'ttpq-layout-'));
      reply = await layoutPlan({ payload, workspace, signal });
      break job;
    }
    if (payload?.type === 'script-translate') { // from the InDesign panel
      workspace = await mkdtemp(join(tmpdir(), 'ttpq-translate-'));
      reply = await translateScript({ payload, workspace, signal });
      break job;
    }
    if (['scene-ideas', 'scene-prompt', 'scene-staging'].includes(payload?.type)) { // from the InDesign panel
      workspace = await mkdtemp(join(tmpdir(), 'ttpq-scenes-'));
      reply = await ({ 'scene-ideas': sceneIdeas, 'scene-prompt': scenePrompt, 'scene-staging': sceneStaging })[payload.type]({ payload, workspace, signal });
      break job;
    }
    if (payload?.type === 'chapter-direct') { // from the InDesign panel
      workspace = await mkdtemp(join(tmpdir(), 'ttpq-direct-'));
      reply = await chapterDirection({ payload, workspace, signal });
      break job;
    }
    if (payload?.type === 'picture-check') { // from the InDesign panel
      workspace = await mkdtemp(join(tmpdir(), 'ttpq-check-'));
      reply = await checkJob({ payload, workspace, signal, portraits: await stageReferences(directory, workspace, payload.references) });
      break job;
    }
    if (payload?.type === 'storyboard') { reply = await storyboardCards(payload); break job; } // from the InDesign panel
    if (payload?.type === 'picture-look') { // from the InDesign panel on Windows
      workspace = await mkdtemp(join(tmpdir(), 'ttpq-look-'));
      reply = await lookJob({ payload, workspace, signal });
      break job;
    }
    if (payload?.type === 'picture') { reply = await pictureJob(payload); break job; } // from the InDesign panel
    if (payload?.type === 'rewrite') {
      checkWish(payload);
      workspace = await mkdtemp(join(tmpdir(), 'ttpq-rewrite-'));
      // Same checks and numbering as an image job; only its prompt is not needed here.
      const { source, guide, references } = await prepareImage({ ...payload, prompt: '' }, directory, workspace);
      reply = await rewritePrompt({
        payload, workspace, images: { source, guide, references }, signal,
        roles: references.map((_, index) => referenceRoleGuidance.get(payload.referenceRoles?.[index] ?? '')),
      });
      break job;
    }
    if (!status && (payload?.type !== 'image' || typeof payload.prompt !== 'string' ||
        !payload.prompt.trim() ||
        (payload.source !== undefined && typeof payload.source !== 'string'))) {
      throw new Error('Prompt hoặc ảnh không hợp lệ.');
    }
    if (!status && payload.prompt.length > maxPromptLength) {
      throw new Error('Prompt sau khi ghép preset tối đa ' + maxPromptLength + ' ký tự.');
    }

    workspace = await mkdtemp(join(tmpdir(), 'inpaintkit-job-'));
    if (!status) await writeFile(join(directory, 'connecting'), '');
    if (!status && ['antigravity', 'flow', 'chatgpt'].includes(payload.provider)) {
      const flow = payload.provider === 'flow';
      const { prompt, source, guide, references } = await prepareImage(payload, directory, workspace);
      const draw = { antigravity: antigravityImage, flow: flowImage, chatgpt: chatImage }[payload.provider];
      if (payload.provider !== 'antigravity') usingChrome.add(directory);
      let waiting = null;
      let marking = Promise.resolve();
      const result = await draw({
        ...(flow ? {
          ...flowSettings(payload),
          count: [2, 3, 4].includes(payload.count) ? payload.count : 1,
        } : {}),
        ...(payload.provider === 'chatgpt' && typeof payload.level === 'string' ? { level: payload.level.slice(0, 80) } : {}),
        workspace, prompt, images: [source, guide, ...references].filter(Boolean), ratio: payload.aspectRatio ?? [1, 1], signal,
        onStarted: () => { void writeFile(join(directory, 'submitted'), '').catch(() => {}); },
        onStep: step => { void writeFile(join(directory, step), '').catch(() => {}); },
        onSlow: () => { void writeFile(join(directory, 'slow'), '').catch(() => {}); },
        // What the job is waiting for the user to do, for the panel to show; null once it goes on.
        onWait: kind => {
          marking = marking.then(async () => {
            if (waiting) await rm(join(directory, waiting), { force: true });
            waiting = kind ? 'wait-' + kind : null;
            if (waiting) await writeFile(join(directory, waiting), '');
          }).catch(() => {});
        },
        onRetry: attempt => { void writeFile(join(directory, 'retry-' + attempt), '').catch(() => {}); },
      });
      signal.throwIfAborted();
      await writeFile(join(directory, 'delivering'), '');
      const pictures = flow ? result : [result];
      for (const [index, picture] of pictures.entries()) {
        await writeFile(join(directory, index ? 'result-' + (index + 1) + '.png' : 'result.png'),
          payload.png === true ? await toPng(picture, workspace) : picture, { mode: 0o600 });
      }
      reply = { image: true, count: pictures.length };
      break job;
    }
    reply = await withCodex(workspace, async ({ request, imageTurn }) => {
      const { account } = await request('account/read', { refreshToken: false });
      if (status) return statusReply(request, account);
      requireChatGPT(account);

      const settings = {};
      const models = payload.effort == null || payload.model != null ? await listImageWorkflowModels(request) : [];
      if (payload.model != null) {
        const model = models.find(option => option.id === payload.model);
        if (!model) throw new Error('Model đã chọn không còn khả dụng. Hãy kết nối lại để cập nhật danh sách.');
        settings.model = model.id;
        if (payload.effort != null) {
          if (!model.efforts.includes(payload.effort)) throw new Error('Model này không hỗ trợ mức effort đã chọn.');
          settings.effort = payload.effort;
        }
      } else if (payload.effort != null) {
        throw new Error('Chọn model trước khi đặt effort.');
      }
      // Auto: Codex only passes the request on to GPT Image, so more reasoning just adds waiting.
      if (!settings.effort) {
        const candidates = settings.model ? models.filter(option => option.id === settings.model) : models;
        if (candidates.length && candidates.every(option => option.efforts.includes('low'))) settings.effort = 'low';
      }

      const { prompt, source, guide, references } = await prepareImage(payload, directory, workspace);
      const threadId = await newThread(request, workspace);
      const output = await imageTurn(threadId, prompt, 'result.png', source,
        () => writeFile(join(directory, 'submitted'), ''), settings, guide ? [guide, ...references] : references);
      signal.throwIfAborted();
      await writeFile(join(directory, 'delivering'), '');
      const png = await readFile(output);
      await writeFile(join(directory, 'result.png'), png, { mode: 0o600 });
      return { image: true };
    }, signal);
    }
  } catch (error) {
    reply = { error: error.message, needsLogin: brain !== 'claude' && !error.needsGoogleLogin && !['antigravity', 'flow', 'chatgpt'].includes(provider) && isAuthError(error), needsGoogleLogin: error.needsGoogleLogin === true,
      needsFlowLogin: error.needsFlowLogin === true, needsChatLogin: error.needsChatLogin === true };
  } finally {
    usingChrome.delete(directory);
    if (workspace) await rm(workspace, { recursive: true, force: true }).catch(console.error);
  }

  const restart = reply?.restart;
  if (restart) delete reply.restart;
  const pending = join(directory, 'response.tmp');
  await writeFile(pending, JSON.stringify(reply), { mode: 0o600 });
  await rename(pending, join(directory, 'response.json'));
  if (restart) restartConnector();
  if (reply.image) console.log('[TTPQ] Đã gửi PNG cho Photoshop.');
  else if (signal.aborted) console.log('[TTPQ] Đã hủy tác vụ.');
  else if (reply.error) {
    console.log('[TTPQ] Tác vụ không hoàn tất (' + [type, provider].filter(value => /^[a-z-]{1,24}$/.test(value)).join(' · ') + '): ' + logText(reply.error));
  }
  else if ('auth' in reply) console.log('[TTPQ] Trạng thái kết nối: ' + (reply.auth ?? 'chưa đăng nhập'));
}

// ---- Account: status, sign-in, sign-out ----
const accountJobs = new Set(['login', 'logout']);
const loginTimeoutMs = 15 * 60_000;

function isAuthError(error) {
  const text = String(error?.message ?? error);
  return /Cần đăng nhập ChatGPT|unauthori[sz]ed|\b401\b|refresh token|sign in again|log in again|not logged in|login required/i.test(text);
}

function withTimeout(promise, ms) {
  return Promise.race([promise, new Promise(resolveWait => setTimeout(() => resolveWait(null), ms))]);
}

function summarizeLimits(result) {
  const snapshot = result?.rateLimitsByLimitId?.codex ?? result?.rateLimits;
  if (!snapshot) return null;
  const windows = [snapshot.primary, snapshot.secondary].filter(Boolean).map(window => ({
    usedPercent: window.usedPercent,
    windowMinutes: window.windowDurationMins ?? null,
    resetsAt: window.resetsAt ? window.resetsAt * (window.resetsAt < 1e12 ? 1000 : 1) : null,
  }));
  return { windows, reached: snapshot.rateLimitReachedType ?? null, allowed: result.ordinaryUsageAllowed ?? null };
}

async function statusReply(request, account) {
  const signedIn = account?.type === 'chatgpt';
  let limits = null;
  if (signedIn) {
    try {
      limits = summarizeLimits(await withTimeout(request('account/rateLimits/read', null), 5000));
    } catch {
      // Usage is informational only.
    }
  }
  return {
    auth: account?.type ?? null,
    plan: account?.planType ?? null,
    email: signedIn ? account.email ?? null : null,
    workspace: signedIn ? account.workspaceName ?? null : null,
    limits,
    codexVersion: runningCodexVersion,
    connectorVersion: await productVersion(),
    installed: Boolean(await installInfo()),
    pluginInstall: await pluginState(),
    pluginTools: true,
    photoshopRestart: true,
    clipboard: true,
    photoshopAgent: true,
    rewrite: true,
    rewriteSwap: true,
    layoutPlan: true,
    indesignUpdates: true,
    claudeBrain: true,
    claudeSetup: true,
    claudeOptions,
    layoutVolume: true,
    scriptTranslate: true,
    spreadPictures: true,
    scenePrompts: true,
    storyboard: true,
    antigravity: true,
    antigravityInstall: true,
    flow: true,
    flowWarm: true,
    figures: true,
    staging: true,
    arranging: true, pairing: true, moving: true, leading: true, melting: true, folding: true, siding: true, roomy: true, cornering: true, small: true, // layout-plan tells how the chapter reads, the panel divides it
    chatWeb: true,
    parallelImages: { ...parallelImages, flow: 1 }, // the Photoshop panel draws its variants in one run of Flow
    pictureLimits: parallelImages, // for the InDesign panel
    models: signedIn ? await listImageWorkflowModels(request) : [],
    maxReferences,
    imageGuidance: true,
    editShapes: true,
    accountTools: true,
  };
}

async function writeJson(path, value) {
  const temporary = path + '.tmp';
  await writeFile(temporary, JSON.stringify(value), { mode: 0o600 });
  await rename(temporary, path);
}

async function accountJob(payload, directory, signal) {
  const workspace = await mkdtemp(join(tmpdir(), 'inpaintkit-account-'));
  try {
    return await withCodex(workspace, async ({ request, observe }) => {
      if (payload.type === 'logout') {
        await request('account/logout', null);
        const { account } = await request('account/read', { refreshToken: false });
        return statusReply(request, account);
      }
      const device = payload.method === 'device';
      // Browser sign-in returns to a local callback on this machine; the device code works
      // even when that callback cannot run, at the cost of typing a code.
      const { match } = await observe(async () => {
        const login = await request('account/login/start', device ? { type: 'chatgptDeviceCode' } : { type: 'chatgpt' });
        await writeJson(join(directory, 'login.json'), {
          method: device ? 'device' : 'browser',
          authUrl: login.authUrl ?? null,
          userCode: login.userCode ?? null,
          verificationUrl: login.verificationUrl ?? null,
        });
        signal.addEventListener('abort', () => {
          request('account/login/cancel', { loginId: login.loginId }).catch(() => {});
        }, { once: true });
        return login;
      }, ({ method }) => method === 'account/login/completed',
      ({ params }, login) => !params.loginId || params.loginId === login.loginId, loginTimeoutMs);
      if (!match.params.success) {
        throw new Error('Đăng nhập ChatGPT chưa thành công' + (match.params.error ? ': ' + match.params.error : '.'));
      }
      const { account } = await request('account/read', { refreshToken: false });
      return statusReply(request, account);
    }, signal);
  } finally {
    await rm(workspace, { recursive: true, force: true }).catch(console.error);
  }
}

// ---- Codex CLI version: check, update, roll back ----
const codexJobs = new Set(['codex-info', 'codex-update', 'codex-rollback']);
const registryUrl = 'https://registry.npmjs.org/' + codexPackage.replace('/', '%2f');

async function registry() {
  const response = await fetch(registryUrl, {
    headers: { accept: 'application/vnd.npm.install-v1+json' },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error('npm registry trả lỗi ' + response.status + '.');
  return response.json();
}

async function codexInfo(force) {
  const config = await readCodexConfig();
  let check = config.lastCheck;
  let checkError = null;
  if (force || !check || !(Date.now() - check.at < 24 * 3600_000)) {
    try {
      const data = await registry();
      const latest = data['dist-tags']?.latest;
      if (!isVersion(latest)) throw new Error('Không đọc được bản mới nhất.');
      check = { at: Date.now(), latest, engines: data.versions?.[latest]?.engines?.node ?? null };
      await writeCodexConfig({ lastCheck: check });
    } catch (error) {
      checkError = 'Không kiểm tra được bản mới: ' + error.message;
    }
  }
  return {
    current: runningCodexVersion ?? config.version,
    configured: config.version,
    previous: config.previous,
    verified: verifiedCodexVersion,
    latest: check?.latest ?? null,
    latestEngines: check?.engines ?? null,
    latestSupported: check ? nodeSatisfies(check.engines) : null,
    node: process.versions.node,
    checkedAt: check?.at ?? null,
    checkError,
  };
}

function run(command, args, signal, timeoutMs) {
  return new Promise((resolveRun, reject) => {
    const child = spawn(command, args, { cwd: appDir, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    const collect = chunk => { output = (output + chunk).slice(-4000); };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    const kill = () => child.kill();
    const timer = setTimeout(() => { output += '\nHết thời gian chờ.'; kill(); }, timeoutMs);
    signal.addEventListener('abort', kill, { once: true });
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('exit', code => {
      clearTimeout(timer);
      signal.removeEventListener('abort', kill);
      if (signal.aborted) reject(signal.reason);
      else if (code === 0) resolveRun(output);
      else reject(new Error(output.trim().split('\n').slice(-3).join(' ') || 'Mã thoát ' + code));
    });
  });
}

async function switchCodex(version, directory, signal) {
  const current = runningCodexVersion ?? (await readCodexConfig()).version;
  if (version === current) throw new Error('Connector đang dùng Codex ' + version + '.');
  await writeFile(join(directory, 'downloading'), '');
  const npm = await npmCli();
  // Download the new version next to the running one and run a smoke test that spends no image quota.
  try {
    const output = await run(process.execPath, codexExecArgs(npm, version, [process.execPath, join(appDir, 'probe.mjs'), 'smoke']),
      signal, 10 * 60_000);
    const agent = /"userAgent":"[^"]*?\/(\d+\.\d+\.\d+[^ "]*)/.exec(output)?.[1];
    if (agent && agent !== version) throw new Error('App Server báo phiên bản ' + agent + '.');
  } catch (error) {
    if (signal.aborted) throw error;
    throw new Error('Codex ' + version + ' chưa chạy được với plugin, vẫn giữ bản ' + current + '. ' + error.message);
  }
  await writeFile(join(directory, 'restarting'), '');
  await writeCodexConfig({ version, previous: current });
  console.log('[TTPQ] Chuyển Codex ' + current + ' → ' + version + ', khởi động lại Connector.');
  return { ok: true, version, previous: current, restart: true };
}

async function codexJob(payload, directory, signal) {
  if (payload.type === 'codex-info') return codexInfo(payload.force === true);
  if (payload.type === 'codex-rollback') {
    const { previous } = await readCodexConfig();
    if (!previous) throw new Error('Chưa có bản Codex trước để quay lại.');
    return switchCodex(previous, directory, signal);
  }
  const version = payload.version;
  if (!isVersion(version)) throw new Error('Phiên bản Codex không hợp lệ.');
  if (version !== verifiedCodexVersion) {
    const data = await registry();
    const meta = data.versions?.[version];
    if (!meta) throw new Error('Không có Codex ' + version + ' trên npm.');
    if (!nodeSatisfies(meta.engines?.node)) {
      throw new Error('Codex ' + version + ' cần Node ' + meta.engines.node + ', Connector đang chạy Node ' + process.versions.node + '. Cài lại bộ cài mới để cập nhật Node.');
    }
  }
  return switchCodex(version, directory, signal);
}

function restartConnector() {
  const child = spawn(process.execPath, [join(appDir, 'connector-launch.mjs'), '--restart'], {
    cwd: appDir, detached: true, windowsHide: true, stdio: 'ignore',
  });
  child.unref();
}

async function jobKind(directory) {
  try {
    const file = join(directory, 'request.json');
    if ((await lstat(file)).size > maxBody) return 'light'; // handle() refuses it
    const payload = JSON.parse(await readFile(file, 'utf8'));
    if (payload?.type === 'image') return Object.hasOwn(parallelImages, payload.provider) ? payload.provider : 'codex';
    if (payload?.type !== 'light' && Object.hasOwn(parallelWork, payload?.type)) return payload.type;
    return lightJobs.has(payload?.type) ? 'light' : 'exclusive';
  } catch {
    return 'light';
  }
}

function mayStart(kind, exclusiveWaiting) {
  const kinds = [...running.values()].map(job => job.kind);
  if (kind === 'exclusive') return kinds.length === 0;
  if (kinds.includes('exclusive')) return false;
  const same = kinds.filter(other => other === kind).length;
  if (Object.hasOwn(parallelWork, kind)) return same < parallelWork[kind];
  return !exclusiveWaiting && same < parallelImages[kind];
}

async function scan() {
  if (scanning || stopping) return;
  scanning = true;
  try {
    if (await exists(join(bridge, 'stop'))) {
      void shutdown();
      return;
    }
    for (const job of running.values()) {
      if (!job.controller.signal.aborted && await exists(join(job.directory, 'cancel'))) {
        job.controller.abort(new Error('Đã hủy tác vụ.'));
      }
    }
    // Names start with the time the panel made them, so this is first come, first served.
    const names = (await readdir(bridge, { withFileTypes: true }))
      .filter(entry => entry.isDirectory() && /^job-[a-z0-9-]+$/.test(entry.name)).map(entry => entry.name).sort();
    let exclusiveWaiting = false;
    for (const name of names) {
      if (running.has(name)) continue;
      const directory = join(bridge, name);
      if (!(await exists(join(directory, 'ready'))) || await exists(join(directory, 'response.json'))) continue;
      const cancelled = await exists(join(directory, 'cancel'));
      const kind = await jobKind(directory);
      if (!cancelled && !mayStart(kind, exclusiveWaiting)) {
        // Images that came later must not keep an exclusive job waiting forever.
        if (kind === 'exclusive') exclusiveWaiting = true;
        continue;
      }
      const controller = new AbortController();
      if (cancelled) controller.abort(new Error('Đã hủy tác vụ.'));
      const done = handle(directory, controller.signal).catch(console.error).finally(() => running.delete(name));
      running.set(name, { kind: cancelled ? 'cancelled' : kind, directory, controller, done });
    }
  } finally {
    scanning = false;
  }
}

await heartbeat();
// Resume a plugin install that was waiting for Photoshop to quit before this restart.
await pluginState().catch(console.error);
let heartbeatTask = Promise.resolve();
const heartbeatTimer = setInterval(() => {
  heartbeatTask = heartbeatTask.then(heartbeat).catch(console.error);
}, 2000);
const timer = setInterval(() => scan().catch(console.error), 300);
async function shutdown() {
  if (stopping) return;
  stopping = true;
  clearInterval(timer);
  clearInterval(heartbeatTimer);
  while (scanning) await new Promise(resolve => setTimeout(resolve, 20));
  for (const job of running.values()) job.controller.abort(new Error('Helper đã dừng.'));
  void disconnectChrome(); // an open connection would keep this process alive
  await Promise.all([...running.values()].map(job => job.done));
  await heartbeatTask;
  await rm(bridge, { recursive: true, force: true }).catch(console.error);
  // So would a connection that Chrome is still asking the user about.
  setTimeout(() => process.exit(), 2000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
console.log('Thư mục kết nối Photoshop: ' + root);
