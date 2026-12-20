// InDesign refuses every command while one of its dialogs or alerts is open ("Cannot handle the request because a
// modal dialog or alert is active."). The user may well save or place something while pictures are being drawn, so
// the work waits until the dialog is closed instead of failing.
const isBlocked = error => /modal dialog|alert is active/i.test((error && error.message) || String(error));
const closeIt = 'InDesign đang mở một hộp thoại. Đóng hộp thoại đó để chạy tiếp.';
// What to show for an error that nobody could wait out.
const explain = error => (isBlocked(error) ? 'InDesign đang mở một hộp thoại nên không nhận lệnh. Đóng hộp thoại đó rồi bấm lại.' : (error && error.message) || String(error));

const every = 700; // ms
const longest = 10 * 60_000;
let waiting = 0;
let watcher = { changed: () => {}, isCancelled: () => false };
const watch = one => { watcher = { ...watcher, ...one }; };
const isWaiting = () => waiting > 0;

// Runs work() again until no dialog is in its way, so it must do no harm when it is begun twice.
// always: for putting things back, which also has to happen after the user has cancelled.
async function whenFree(work, { always = false, pause = every } = {}) {
  let begun = 0;
  try {
    for (;;) {
      try {
        return await work();
      } catch (error) {
        if (!isBlocked(error) || (!always && watcher.isCancelled()) || (begun && Date.now() - begun > longest)) throw error;
        if (!begun) { begun = Date.now(); waiting++; watcher.changed(); }
        await new Promise(resolve => setTimeout(resolve, pause));
      }
    }
  } finally {
    if (begun) { waiting--; watcher.changed(); }
  }
}

module.exports = { isBlocked, closeIt, explain, watch, isWaiting, whenFree };
