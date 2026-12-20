// The words for the ChatGPT account and what it has used of Codex, the same as in the Photoshop panel.
const planName = plan => (!plan || plan === 'unknown' ? 'ChatGPT' : 'ChatGPT ' + plan.charAt(0).toUpperCase() + plan.slice(1).replace(/_/g, ' '));

const two = number => String(number).padStart(2, '0');
// The time, with the day when it is not today.
function clock(ms, now = Date.now()) {
  if (!ms) return '';
  const date = new Date(ms);
  const time = two(date.getHours()) + ':' + two(date.getMinutes());
  return date.toDateString() === new Date(now).toDateString() ? time : `${time} ${two(date.getDate())}/${two(date.getMonth() + 1)}`;
}

const windowName = minutes => 'Hạn mức' + (!minutes ? '' : minutes % 1440 === 0 ? ` ${minutes / 1440} ngày` : minutes % 60 === 0 ? ` ${minutes / 60} giờ` : ` ${minutes} phút`);

// limits: as helper.mjs sums them up, or null. One row for each window of time.
function rows(limits, now) {
  return ((limits && limits.windows) || []).map(({ usedPercent, windowMinutes, resetsAt }) => {
    const used = Math.max(0, Math.min(100, Math.round(usedPercent || 0)));
    return { name: windowName(windowMinutes), used, level: used >= 100 ? 'full' : used >= 80 ? 'high' : '', reset: clock(resetsAt, now) };
  });
}

module.exports = { planName, clock, rows };
