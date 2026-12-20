import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { planName, rows } = createRequire(import.meta.url)('../indesign/account.js');

test('what was used of Codex: one row per window, the day only when it is not today', () => {
  const now = new Date(2026, 11, 20, 9, 0).getTime();
  const window = (usedPercent, windowMinutes, resetsAt) => ({ usedPercent, windowMinutes, resetsAt });
  assert.deepEqual(rows({ windows: [window(41.6, 300, new Date(2026, 11, 20, 14, 5).getTime()), window(83, 10080, new Date(2026, 11, 24, 7, 30).getTime()), window(130, 45, null)] }, now), [
    { name: 'Hạn mức 5 giờ', used: 42, level: '', reset: '14:05' },
    { name: 'Hạn mức 7 ngày', used: 83, level: 'high', reset: '07:30 24/12' },
    { name: 'Hạn mức 45 phút', used: 100, level: 'full', reset: '' },
  ]);
  assert.deepEqual([rows(null), planName('plus'), planName('unknown'), planName('self_serve')], [[], 'ChatGPT Plus', 'ChatGPT', 'ChatGPT Self serve']);
});
