// Finds the people and the main things in a picture, so that the text can keep clear of them. Uses
// Vision, which is part of macOS: it runs on this computer and asks no AI service. Windows has nothing like
// it, so there Codex looks at the picture. When neither has an answer the text goes by the pixels alone
// (see obstacles() in picture.mjs).
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { askBrain } from './layout.mjs';

// TTPQ_FIGURES=codex tries the Windows way on a Mac.
export const codexLooks = process.platform !== 'darwin' || process.env.TTPQ_FIGURES === 'codex';

// Two requests: persons (also small ones at the back), and whatever stands out from the ground.
const script = `
ObjC.import('Vision'); ObjC.import('CoreImage'); ObjC.import('AppKit');
function run([input, persons, things]) {
  const handler = $.VNImageRequestHandler.alloc.initWithURLOptions($.NSURL.fileURLWithPath(input), $());
  const save = (buffer, path) => $.NSBitmapImageRep.alloc.initWithCIImage($.CIImage.imageWithCVPixelBuffer(buffer))
    .representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $()).writeToFileAtomically(path, true);
  try {
    const request = $.VNGeneratePersonSegmentationRequest.alloc.init;
    request.qualityLevel = 0;
    handler.performRequestsError($([request]), Ref());
    if (request.results.count) save(request.results.objectAtIndex(0).pixelBuffer, persons);
  } catch (error) {}
  try {
    const request = $.VNGenerateForegroundInstanceMaskRequest.alloc.init; // macOS 14
    handler.performRequestsError($([request]), Ref());
    if (request.results.count) {
      const found = request.results.objectAtIndex(0);
      save(found.generateScaledMaskForImageForInstancesFromRequestHandlerError(found.allInstances, handler, Ref()), things);
    }
  } catch (error) {}
}`;

// Returns the masks as PNG bytes.
export async function findFigures(path) {
  if (codexLooks) return [];
  const folder = await mkdtemp(join(tmpdir(), 'ttpq-figures-'));
  const files = [join(folder, 'persons.png'), join(folder, 'things.png')];
  try {
    await new Promise((resolve, reject) => {
      const child = spawn('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script, path, ...files], { stdio: 'ignore', timeout: 60_000 });
      child.once('error', reject);
      child.once('exit', resolve);
    });
    return (await Promise.all(files.map(file => readFile(file).catch(() => null)))).filter(Boolean);
  } catch {
    return [];
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

// ---- Codex, for Windows ----

const instructions = `You see one illustration over a double page of a book. Text will be printed on it and has to flow around what matters. You trace what matters, precisely, for the typesetter.
Answer from the picture only. Do not run commands, read files, use tools or make a picture.
- Trace every person whose face or figure a reader would look at, each on their own: the whole visible silhouette with hair, veil, clothing, hands and what they hold. Leave out people who are tiny in the far distance.
- Then at most two things that the picture is about, when they are not a person (a letter, an empty seat, footprints, an animal). Never background: walls, doors, houses, trees, leaves, sky, ground, furniture that is only there.
- outline: 12 to 24 points [x, y] around the silhouette, clockwise from its top. x runs from 0 at the left edge of the picture to 1000 at the right edge, y from 0 at the top edge to 1000 at the bottom edge. Follow the head closely: its top, both sides, the neck, the shoulders. A point may lie a little outside the figure, never inside.
- head: the box [left, top, right, bottom] of the head with hair, veil and headwear, in the same measure; for a thing, or a person without a visible head, the box of all of it.
- name: two to five words in Vietnamese.
No such person or thing: an empty list.`;

const numbers = { type: 'array', items: { type: 'number' } };
const outputSchema = {
  type: 'object', additionalProperties: false, required: ['figures'],
  properties: { figures: { type: 'array', items: {
    type: 'object', additionalProperties: false, required: ['name', 'head', 'outline'],
    properties: { name: { type: 'string' }, head: numbers, outline: { type: 'array', items: numbers } },
  } } },
};

// Shapes in shares of the picture, 0 to 1. What can not be a shape is left out.
export function readFigures(answer) {
  let reply;
  try { reply = JSON.parse(answer.replace(/^```(?:json)?\s*|\s*```$/g, '')); } catch { /* reported below */ }
  if (!Array.isArray(reply?.figures)) throw new Error('Codex không trả về vị trí nhân vật.');
  const share = value => Math.max(0, Math.min(1, value / 1000));
  const figures = reply.figures.slice(0, 30).map(figure => ({
    head: Array.isArray(figure?.head) && figure.head.length === 4 && figure.head.every(Number.isFinite) ? figure.head.map(share) : null,
    outline: (Array.isArray(figure?.outline) ? figure.outline : [])
      .filter(point => Array.isArray(point) && point.length === 2 && point.every(Number.isFinite)).map(point => point.map(share)),
  })).filter(({ outline }) => outline.length > 2);
  if (reply.figures.length && !figures.length) throw new Error('Codex trả về vị trí nhân vật không dùng được.');
  return figures;
}

// The shapes as a mask like the ones of Vision. The head is added as an oval, because it matters most, and
// everything gets a little wider, because a traced line is never exact.
export function maskOf(figures, width, height) {
  const inside = new Uint8Array(width * height);
  for (const { head, outline } of figures) {
    const points = outline.map(([x, y]) => [x * width, y * height]);
    for (let y = 0; y < height; y++) {
      const cuts = [];
      points.forEach(([x1, y1], i) => {
        const [x2, y2] = points[(i + 1) % points.length];
        if ((y1 > y + 0.5) !== (y2 > y + 0.5)) cuts.push(x1 + (x2 - x1) * (y + 0.5 - y1) / (y2 - y1));
      });
      cuts.sort((a, b) => a - b);
      for (let i = 0; i + 1 < cuts.length; i += 2) inside.fill(1, y * width + Math.round(cuts[i]), y * width + Math.round(cuts[i + 1]));
      if (!head) continue;
      const [left, top, right, bottom] = [head[0] * width, head[1] * height, head[2] * width, head[3] * height];
      const off = (y + 0.5 - (top + bottom) / 2) / ((bottom - top) / 2);
      if (!(right > left && bottom > top) || Math.abs(off) >= 1) continue;
      const half = (right - left) / 2 * Math.sqrt(1 - off * off);
      inside.fill(1, y * width + Math.round((left + right) / 2 - half), y * width + Math.round((left + right) / 2 + half));
    }
  }
  const reach = Math.round(width / 200);
  const data = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!inside[y * width + x]) continue;
      for (let row = Math.max(0, y - reach); row <= Math.min(height - 1, y + reach); row++) {
        data.fill(255, 3 * (row * width + Math.max(0, x - reach)), 3 * (row * width + Math.min(width, x + reach + 1)));
      }
    }
  }
  return { width, height, data };
}

// path: a PNG inside the workspace.
export const lookAt = async ({ path, payload, workspace, signal }) => readFigures(await askBrain({
  payload, workspace, signal, developerInstructions: instructions, outputSchema, text: 'Trace what matters in this picture.', images: [path],
}));
