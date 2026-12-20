// node --test tests/connector.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const require = createRequire(import.meta.url);
const real = require('fs');
const strip = path => String(path).replace(/^file:/, '');
const Module = require('node:module');
const load = Module._load;
const uxpFs = { // as in UXP: paths with "file:", and promises
  readFileSync: (path, ...rest) => real.readFileSync(strip(path), ...rest), writeFileSync: (path, ...rest) => real.writeFileSync(strip(path), ...rest),
  ...Object.fromEntries(['readdir', 'mkdir', 'unlink', 'rmdir'].map(name => [name, path => real.promises[name](strip(path))])),
};
Module._load = (name, ...rest) => (name === 'fs' ? uxpFs : name === 'uxp' ? { shell: {} } : load(name, ...rest));
const connector = require('../indesign/connector.js');
Module._load = load;

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function play(names, reply) { // a Connector that only leaves the signs of a job
  const root = real.mkdtempSync(join(tmpdir(), 'ttpq-connector-'));
  const session = join(root, 'session-a');
  real.mkdirSync(session);
  real.writeFileSync(join(session, 'heartbeat'), String(Date.now()));
  const stages = [];
  const sent = connector.send({ type: 'image' }, { root, onStage: stage => stages.push(stage) });
  sent.catch(() => {});
  await pause(700);
  const job = join(session, real.readdirSync(session).find(name => name.startsWith('job-')));
  for (const name of names) {
    if (name.startsWith('-')) real.unlinkSync(join(job, name.slice(1))); else real.writeFileSync(join(job, name), '');
    await pause(600);
  }
  real.writeFileSync(join(job, 'response.json'), JSON.stringify(reply));
  return { stages, sent };
}

test('the panel is told how far a picture is, and when the user has to do something', async () => {
  const { stages, sent } = await play(['connecting', 'wait-verify', '-wait-verify', 'sending', 'submitted', 'saving'], { image: true });
  assert.ok((await sent).image);
  assert.deepEqual(stages, ['', 'connecting', 'wait-verify', 'connecting', 'sending', 'submitted', 'saving']);
});

test('signed out of Flow stops the other spreads, a single failed picture does not', async () => {
  await assert.rejects((await play([], { error: 'Chưa đăng nhập.', needsFlowLogin: true })).sent, error => error.stop && /3 bước/.test(error.message));
  await assert.rejects((await play([], { error: 'Flow không tạo được ảnh này.' })).sent, error => !error.stop);
});
