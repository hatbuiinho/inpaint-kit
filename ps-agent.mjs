// "Codex · Photoshop": Codex works on the open document through a fixed set of Photoshop tools.
// Codex runs here; only the panel can drive Photoshop, so each tool call is written to the job
// folder as tool-<n>.json and the panel answers with tool-<n>.result.json.
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { withCodex, requireChatGPT } from './codex.mjs';

const layerId = { type: 'integer', description: 'Layer id from list_layers.' };
const layerIds = { type: 'array', items: { type: 'integer' }, minItems: 1, description: 'Layer ids from list_layers.' };
const bounds = {
  left: { type: 'number' }, top: { type: 'number' }, right: { type: 'number' }, bottom: { type: 'number' },
};
const object = (properties = {}, required = []) => ({ type: 'object', properties, required, additionalProperties: false });

// read: safe while planning. Every other tool changes the document.
export const photoshopTools = [
  { name: 'get_document_info', read: true, description: 'Active document: name, size in px, resolution, color mode, bit depth, selection bounds, active layers, history state.', inputSchema: object() },
  { name: 'list_layers', read: true, description: 'Layer tree of the active document (top first): id, name, kind, visible, opacity, fillOpacity, blendMode, locked, bounds, children for groups.', inputSchema: object() },
  { name: 'select_layers', description: 'Make these layers the active (selected) layers.', inputSchema: object({ layerIds }, ['layerIds']) },
  { name: 'set_layer', description: 'Change layer properties. Only the given fields change. blendMode: normal, multiply, screen, overlay, softLight, hardLight, colorDodge, colorBurn, darken, lighten, difference, exclusion, hue, saturation, color, luminosity.', inputSchema: object({ layerId, name: { type: 'string' }, visible: { type: 'boolean' }, opacity: { type: 'number', minimum: 0, maximum: 100 }, fillOpacity: { type: 'number', minimum: 0, maximum: 100 }, blendMode: { type: 'string' }, locked: { type: 'boolean' } }, ['layerId']) },
  { name: 'duplicate_layer', description: 'Duplicate a layer (placed above it). Returns the new layer id.', inputSchema: object({ layerId, name: { type: 'string' } }, ['layerId']) },
  { name: 'delete_layers', description: 'Delete layers.', inputSchema: object({ layerIds }, ['layerIds']) },
  { name: 'group_layers', description: 'Put layers into a new group. Returns the group id.', inputSchema: object({ layerIds, name: { type: 'string' } }, ['layerIds']) },
  { name: 'move_layer', description: 'Move a layer above or below another layer, or inside a group.', inputSchema: object({ layerId, targetLayerId: layerId, placement: { type: 'string', enum: ['above', 'below', 'inside'] } }, ['layerId', 'targetLayerId', 'placement']) },
  { name: 'merge_layers', description: 'Merge layers into one (at least two). Returns the merged layer id.', inputSchema: object({ layerIds }, ['layerIds']) },
  { name: 'new_layer', description: 'Create an empty pixel layer at the top, optionally filling the current selection (or everything) with a hex color like #ff8800. Returns its id.', inputSchema: object({ name: { type: 'string' }, fillColor: { type: 'string' } }) },
  { name: 'add_layer_mask', description: 'Add a layer mask: reveal the current selection, reveal all or hide all.', inputSchema: object({ layerId, mode: { type: 'string', enum: ['selection', 'revealAll', 'hideAll'] } }, ['layerId', 'mode']) },
  { name: 'select_all', description: 'Select the whole canvas.', inputSchema: object() },
  { name: 'deselect', description: 'Remove the selection.', inputSchema: object() },
  { name: 'invert_selection', description: 'Invert the selection.', inputSchema: object() },
  { name: 'select_rectangle', description: 'Replace the selection with a rectangle in document pixels.', inputSchema: object({ ...bounds, feather: { type: 'number', minimum: 0 } }, ['left', 'top', 'right', 'bottom']) },
  { name: 'select_subject', description: 'Photoshop Select Subject on the active layer.', inputSchema: object() },
  { name: 'modify_selection', description: 'Expand, contract, feather or smooth the selection by pixels.', inputSchema: object({ action: { type: 'string', enum: ['expand', 'contract', 'feather', 'smooth'] }, pixels: { type: 'number', minimum: 0, maximum: 500 } }, ['action', 'pixels']) },
  { name: 'add_adjustment_layer', description: 'Add an adjustment layer at the top, or clipped to clipToLayerId. kind and settings: brightnessContrast {brightness -150..150, contrast -50..100}; hueSaturation {hue -180..180, saturation -100..100, lightness -100..100}; vibrance {vibrance -100..100, saturation -100..100}; exposure {exposure -20..20, offset -0.5..0.5, gamma 0.01..9.99}; levels {inputBlack 0..253, inputWhite 2..255, gamma 0.1..9.99, outputBlack, outputWhite}; curves {points [[input, output], ...] 0..255 for RGB}. Returns its id.', inputSchema: object({ kind: { type: 'string', enum: ['brightnessContrast', 'hueSaturation', 'vibrance', 'exposure', 'levels', 'curves'] }, settings: { type: 'object' }, name: { type: 'string' }, clipToLayerId: layerId }, ['kind', 'settings']) },
  { name: 'apply_filter', description: 'Apply a filter to a pixel layer (destructive). gaussianBlur {radius}; unsharpMask {amount 1..500, radius, threshold 0..255}; highPass {radius}; addNoise {amount 0.1..400, monochromatic}.', inputSchema: object({ layerId, filter: { type: 'string', enum: ['gaussianBlur', 'unsharpMask', 'highPass', 'addNoise'] }, settings: { type: 'object' } }, ['layerId', 'filter', 'settings']) },
  { name: 'resize_image', description: 'Resize the image (resample). Give width and/or height in px, or percent. Keeps aspect ratio when only one is given.', inputSchema: object({ width: { type: 'number' }, height: { type: 'number' }, percent: { type: 'number' } }) },
  { name: 'resize_canvas', description: 'Change canvas size without scaling. anchor: topLeft, topCenter, topRight, middleLeft, middleCenter, middleRight, bottomLeft, bottomCenter, bottomRight.', inputSchema: object({ width: { type: 'number' }, height: { type: 'number' }, anchor: { type: 'string' } }, ['width', 'height']) },
  { name: 'crop', description: 'Crop the document to a rectangle in document pixels.', inputSchema: object(bounds, ['left', 'top', 'right', 'bottom']) },
  { name: 'rotate_canvas', description: 'Rotate the whole canvas by degrees (positive = clockwise).', inputSchema: object({ angle: { type: 'number' } }, ['angle']) },
  { name: 'flip_canvas', description: 'Flip the whole canvas.', inputSchema: object({ direction: { type: 'string', enum: ['horizontal', 'vertical'] } }, ['direction']) },
  { name: 'convert_to_rgb8', description: 'Convert the document to RGB color, 8 bits per channel.', inputSchema: object() },
  { name: 'flatten_image', description: 'Flatten all layers into a background.', inputSchema: object() },
];

const readTools = new Set(photoshopTools.filter(tool => tool.read).map(tool => tool.name));

const instructions = `You operate Adobe Photoshop for the user through the photoshop tools only.
Rules:
- Only the provided tools touch Photoshop. Do not run shell commands, write files or use other tools.
- Start with get_document_info and, when layers matter, list_layers. Use real ids from them; never guess ids.
- Do the smallest set of steps that fulfils the request. Do not delete, flatten, merge or resample unless the user asked for it.
- If a tool fails, read the error and adjust once; if it still fails, stop and explain.
- Coordinates are document pixels with the origin at the top left.
- Reply in Vietnamese, briefly.`;

// The panel polls the job folder, so files appear whole: written aside, then renamed.
async function writeWhole(path, text) {
  await writeFile(path + '.partial', text);
  await rename(path + '.partial', path);
}

// Wait for a non-empty file the panel writes (it may be created before it is written).
async function waitFor(path, signal, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    signal?.throwIfAborted();
    try {
      const text = await readFile(path, 'utf8');
      if (text.trim()) return text;
    } catch {
      // Not there yet.
    }
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  return null;
}

async function readTurn({ request, observe }, threadId, text, settings) {
  const { match, notifications, result } = await observe(
    () => request('turn/start', { threadId, input: [{ type: 'text', text }], ...settings }),
    ({ method, params }) => params?.threadId === threadId && ['item/completed', 'turn/completed'].includes(method),
    ({ method, params }, started) => method === 'turn/completed' && params.turn.id === started.turn.id,
    15 * 60_000,
  );
  const { turn } = match.params;
  if (turn.status !== 'completed') throw new Error(`Codex dừng: ${turn.error?.message ?? turn.status}`);
  return notifications.filter(({ method, params }) => method === 'item/completed' && params.turnId === result.turn.id)
    .map(({ params }) => params.item).filter(item => item.type === 'agentMessage' && item.text?.trim())
    .at(-1)?.text.trim() ?? '';
}

export async function photoshopAgent(payload, directory, signal) {
  const prompt = typeof payload?.prompt === 'string' ? payload.prompt.trim() : '';
  if (!prompt || prompt.length > 4000) throw new Error('Nhập yêu cầu cho Codex (tối đa 4000 ký tự).');
  const workspace = await mkdtemp(join(tmpdir(), 'ttpq-agent-'));
  let sequence = 0;
  let planning = Boolean(payload.confirm);
  const calls = [];

  // One tool call: hand it to the panel and wait for the answer.
  async function callTool({ params }) {
    const name = params.tool;
    const tool = photoshopTools.find(item => item.name === name);
    const fail = message => ({ contentItems: [{ type: 'inputText', text: message }], success: false });
    if (!tool) return fail('Unknown tool ' + name);
    if (planning && !tool.read) return fail('Planning only: describe this step in the plan, do not run it yet.');
    const index = ++sequence;
    calls.push(name);
    await writeWhole(join(directory, `tool-${index}.json`), JSON.stringify({ tool: name, arguments: params.arguments ?? {} }));
    const answer = await waitFor(join(directory, `tool-${index}.result.json`), signal, 180_000);
    if (answer == null) return fail('Photoshop did not answer (panel closed or busy).');
    let result;
    try {
      result = JSON.parse(answer);
    } catch {
      return fail('Photoshop answered with unreadable data.');
    }
    return result.ok
      ? { contentItems: [{ type: 'inputText', text: JSON.stringify(result.data ?? 'ok') }], success: true }
      : fail(result.error || 'Tool failed.');
  }

  try {
    return await withCodex(workspace, async codex => {
      const { request } = codex;
      const { account } = await request('account/read', { refreshToken: false });
      requireChatGPT(account);
      const settings = {};
      if (typeof payload.model === 'string') settings.model = payload.model;
      if (typeof payload.effort === 'string') settings.effort = payload.effort;
      const { thread } = await request('thread/start', {
        cwd: workspace, ephemeral: true, approvalPolicy: 'never', sandbox: 'read-only',
        developerInstructions: instructions,
        dynamicTools: photoshopTools.map(({ name, description, inputSchema }) => ({ type: 'function', name, description, inputSchema })),
      });
      await writeFile(join(directory, 'submitted'), '');
      if (planning) {
        const plan = await readTurn(codex, thread.id,
          'User request: ' + prompt + '\n\nInspect the document with the read-only tools, then reply with a short numbered plan ' +
          '(the tools and values you will use). Do not change anything yet.', settings);
        await writeWhole(join(directory, 'plan.json'), JSON.stringify({ plan }));
        const decision = await waitFor(join(directory, 'decision'), signal, 30 * 60_000);
        if (decision == null) throw new Error('Hết thời gian chờ xác nhận kế hoạch.');
        if (decision.trim() !== 'approve') return { agent: true, cancelled: true, plan, summary: 'Đã bỏ kế hoạch, Photoshop không bị thay đổi.' };
        planning = false;
        const summary = await readTurn(codex, thread.id, 'The user approved the plan. Carry it out now, then summarize what changed.', settings);
        return { agent: true, plan, summary, calls };
      }
      const summary = await readTurn(codex, thread.id, prompt, settings);
      return { agent: true, summary, calls };
    }, signal, {
      experimental: true,
      onServerRequest: message => message.method === 'item/tool/call' ? callTool(message) : null,
    });
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
}
