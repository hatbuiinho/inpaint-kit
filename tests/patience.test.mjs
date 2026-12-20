import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { whenFree, watch, isWaiting, explain } = createRequire(import.meta.url)('../indesign/patience.js');
const blocked = () => new Error('Cannot handle the request because a modal dialog or alert is active.');

test('a dialog in InDesign is waited out, other errors are not', async () => {
  const seen = [];
  watch({ changed: () => seen.push(isWaiting()), isCancelled: () => false });
  let tries = 0;
  assert.equal(await whenFree(() => { if (++tries < 3) throw blocked(); return 'xong'; }, { pause: 1 }), 'xong');
  assert.deepEqual([tries, seen], [3, [true, false]]);
  tries = 0;
  await assert.rejects(whenFree(() => { tries++; throw new Error('khác'); }, { pause: 1 }), /khác/);
  assert.equal(tries, 1);
});

test('cancelling ends the waiting, but not for putting things back', async () => {
  watch({ changed: () => {}, isCancelled: () => true });
  await assert.rejects(whenFree(() => { throw blocked(); }, { pause: 1 }), error => /Đóng hộp thoại đó rồi bấm lại/.test(explain(error)));
  let tries = 0;
  assert.equal(await whenFree(() => { if (++tries < 3) throw blocked(); return tries; }, { pause: 1, always: true }), 3);
  watch({ isCancelled: () => false });
});
