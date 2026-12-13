import { lstat, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { withCodex, newThread, requireChatGPT, listImageWorkflowModels } from './codex.mjs';

const root = resolve(process.env.TTPQ_CONNECTION_DIR || join(homedir(), 'TTPQ AI Studio Connection'));
await mkdir(root, { recursive: true, mode: 0o700 });
const bridge = await mkdtemp(join(root, 'session-'));
const maxBody = 8 * 1024 * 1024;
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
let active;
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

async function handle(directory, signal) {
  let workspace;
  let reply;
  try {
    const requestFile = join(directory, 'request.json');
    const info = await lstat(requestFile);
    if (!info.isFile() || info.size > maxBody) throw new Error('Yêu cầu không hợp lệ hoặc ảnh quá lớn.');
    const payload = JSON.parse(await readFile(requestFile, 'utf8'));
    const status = payload?.type === 'status';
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
    reply = await withCodex(workspace, async ({ request, imageTurn }) => {
      const { account } = await request('account/read', { refreshToken: false });
      if (status) return {
        auth: account?.type ?? null,
        plan: account?.planType ?? null,
        models: account?.type === 'chatgpt' ? await listImageWorkflowModels(request) : [],
        maxReferences,
        imageGuidance: true,
      };
      requireChatGPT(account);

      const settings = {};
      if (payload.model != null) {
        const models = await listImageWorkflowModels(request);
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

      let source;
      let prompt = 'Create a new standalone image from the description below. No Photoshop source image is attached in this mode. Do not ask for a source image; if the description mentions changing an object, depict the requested final appearance in a new image.\n\n' + payload.prompt;
      if (payload.source) {
        const bytes = Buffer.from(payload.source, 'base64');
        if (bytes.subarray(0, 3).toString('hex') !== 'ffd8ff') throw new Error('Ảnh đầu vào không phải JPEG.');
        source = join(workspace, 'source.jpg');
        await writeFile(source, bytes, { mode: 0o600 });
        prompt = 'Edit attachment 1, the original Photoshop crop. Keep the exact framing, aspect ratio, object locations, and lighting except as requested. ' + payload.prompt;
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
        if (source || !Array.isArray(ratio) || ratio.length !== 2 ||
            ratio.some(value => !Number.isInteger(value) || value < 1 || value > 300000)) {
          throw new Error('Tỉ lệ ảnh tạo không hợp lệ.');
        }
        prompt = `Target width-to-height ratio: ${ratio[0]}:${ratio[1]}. Compose for that ratio; if the image tool returns a different shape, leave enough space for a centered crop. Do not add bars or borders.\n\n` + prompt;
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
      const threadId = await newThread(request, workspace);
      const output = await imageTurn(threadId, prompt, 'result.png', source,
        () => writeFile(join(directory, 'submitted'), ''), settings, guide ? [guide, ...references] : references);
      signal.throwIfAborted();
      await writeFile(join(directory, 'delivering'), '');
      const png = await readFile(output);
      await writeFile(join(directory, 'result.png'), png, { mode: 0o600 });
      return { image: true };
    }, signal);
  } catch (error) {
    reply = { error: error.message };
  } finally {
    if (workspace) await rm(workspace, { recursive: true, force: true }).catch(console.error);
  }

  const pending = join(directory, 'response.tmp');
  await writeFile(pending, JSON.stringify(reply), { mode: 0o600 });
  await rename(pending, join(directory, 'response.json'));
  if (reply.image) console.log('[TTPQ] Đã gửi PNG cho Photoshop.');
  else if (reply.error) console.log('[TTPQ] Tác vụ không hoàn tất. Xem chi tiết trong panel.');
  else console.log('[TTPQ] Trạng thái kết nối: ' + (reply.auth ?? 'chưa đăng nhập'));
}

async function scan() {
  if (scanning || stopping) return;
  scanning = true;
  try {
    if (await exists(join(bridge, 'stop'))) {
      void shutdown();
      return;
    }
    if (active) {
      if (await exists(join(active.directory, 'cancel'))) {
        active.controller.abort(new Error('Đã hủy tác vụ.'));
      }
      return;
    }
    for (const entry of await readdir(bridge, { withFileTypes: true })) {
      if (!entry.isDirectory() || !/^job-[a-z0-9-]+$/.test(entry.name)) continue;
      const directory = join(bridge, entry.name);
      if (!(await exists(join(directory, 'ready'))) || await exists(join(directory, 'response.json'))) continue;
      const controller = new AbortController();
      if (await exists(join(directory, 'cancel'))) controller.abort(new Error('Đã hủy tác vụ.'));
      const done = handle(directory, controller.signal).catch(console.error).finally(() => { active = undefined; });
      active = { directory, controller, done };
      break;
    }
  } finally {
    scanning = false;
  }
}

await heartbeat();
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
  active?.controller.abort(new Error('Helper đã dừng.'));
  await active?.done;
  await heartbeatTask;
  await rm(bridge, { recursive: true, force: true }).catch(console.error);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
console.log('Thư mục kết nối Photoshop: ' + root);
