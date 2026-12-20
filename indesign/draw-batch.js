// Drawing many spreads of a chapter at the same time. No InDesign and no interface here, so that the
// order of things can be tested.

// What can be drawn on a spread, and whether it is ticked unless the user says otherwise.
// mode: 'board' (a rough sketch for the storyboard), 'sheet' (four sketches) or 'final' (the finished picture).
function wanted(record, mode) {
  if (record.recheck) return false; // has pictures already, they only wait for a look
  if (mode === 'final' && record.agreed === false) return false; // its storyboard sketch is not agreed to yet
  return mode !== 'final' ? !record.options.length && !record.finals.length : !record.finals.length;
}

// Runs work(item) for all items, at most `limit` at once. Each result is { item, value } or { item, error }.
// An error with stop: true (signed out, out of quota, no Connector) keeps the rest from starting.
async function pool(items, limit, work, isCancelled = () => false) {
  const results = [];
  const queue = [...items];
  let stopped = null;
  const lane = async () => {
    while (queue.length && !stopped && !isCancelled()) {
      const item = queue.shift();
      try {
        results.push({ item, value: await work(item) });
      } catch (error) {
        results.push({ item, error });
        if (error.stop) stopped = error;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
  return { results, rest: queue, stopped };
}

// Four spreads share one drawing of the storyboard, in the order of the book.
// alone: for one that needs a drawing of its own, as two scenes in their frames do.
const inFours = (items, alone = () => false) => {
  const [single, shared] = [items.filter(alone), items.filter(item => !alone(item))];
  return [...Array.from({ length: Math.ceil(shared.length / 4) }, (_, index) => shared.slice(4 * index, 4 * index + 4)), ...single.map(item => [item])];
};

// One after the other, in the order asked for: InDesign has one state for all open documents.
function turns() {
  let last = Promise.resolve();
  return work => {
    const turn = last.then(work);
    last = turn.catch(() => {});
    return turn;
  };
}

module.exports = { wanted, pool, inFours, turns };
