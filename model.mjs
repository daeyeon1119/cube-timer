export const modes = {
  practice: { label: '일반 연습', size: 0 },
  single: { label: '싱글', size: 1 },
  ao5: { label: '5회', size: 5 },
  ao12: { label: '12회', size: 12 },
  wca: { label: 'WCA 실전', size: 5 },
};

export const solveLimit = 60000;

export function inspectionPenalty(milliseconds) {
  if (milliseconds >= 17000) return 'dnf';
  return milliseconds >= 15000 ? 'plus2' : 'ok';
}

export function penaltySeconds(record) {
  return (record.manualSeconds ?? 0) + (record.inspection === 'plus2' ? 2 : 0);
}

// Store integer centiseconds so the displayed time and subsequent calculations agree.
export function resultOf(record) {
  if (record.penalty === 'dnf' || record.inspection === 'dnf') return Infinity;
  const adjusted = record.centiseconds + penaltySeconds(record) * 100;
  return adjusted >= solveLimit ? Infinity : adjusted;
}

export function formatTime(centiseconds) {
  if (centiseconds === null || centiseconds === undefined) return '—';
  if (centiseconds === Infinity) return 'DNF';
  const rounded = Math.round(Math.max(0, centiseconds));
  const seconds = Math.floor(rounded / 100);
  const fraction = String(rounded % 100).padStart(2, '0');
  if (seconds < 60) return `${seconds}.${fraction}`;
  const remaining = String(seconds % 60).padStart(2, '0');
  if (seconds >= 3600) return `${Math.floor(seconds / 3600)}:${String(Math.floor(seconds / 60) % 60).padStart(2, '0')}:${remaining}`;
  if (seconds >= 600) return `${Math.floor(seconds / 60)}:${remaining}`;
  return `${Math.floor(seconds / 60)}:${remaining}.${fraction}`;
}

export function trimmedAverage(values) {
  if (values.length < 3) return null;
  const sorted = [...values].sort((a, b) => a - b).slice(1, -1);
  return sorted.reduce((total, time) => total + time, 0) / sorted.length;
}

export function rollingAverage(values, size) {
  return values.map((_, index) => {
    const end = index + 1;
    return end >= size ? trimmedAverage(values.slice(end - size, end)) : null;
  });
}

function bestValue(values) {
  return values.reduce((best, current) => {
    if (current === null) return best;
    return best === null ? current : Math.min(best, current);
  }, null);
}

export function quantile(sorted, probability) {
  if (!sorted.length) return null;
  const rank = (sorted.length - 1) * probability;
  const index = Math.floor(rank);
  const fraction = rank - index;
  return sorted[index] + fraction * (sorted[Math.ceil(rank)] - sorted[index]);
}

export function compareRecent(times, size) {
  if (times.length < size * 2) return null;
  const previous = times.slice(-size * 2, -size);
  const recent = times.slice(-size);
  return [previous, recent].map((period) => {
    const completed = period.filter(Number.isFinite).sort((a, b) => a - b);
    return { median: quantile(completed, .5), count: completed.length };
  });
}

export function summarize(records) {
  const times = records.map(resultOf);
  const valid = times.filter(Number.isFinite);
  const sorted = [...valid].sort((a, b) => a - b);
  const mean = valid.length ? valid.reduce((total, value) => total + value, 0) / valid.length : null;
  const median = quantile(sorted, .5);
  const deviation = mean === null ? null : Math.sqrt(
    valid.reduce((total, value) => total + (value - mean) ** 2, 0) / valid.length,
  );
  const ao5 = rollingAverage(times, 5);
  const ao12 = rollingAverage(times, 12);
  return {
    count: times.length,
    dnf: times.length - valid.length,
    best: bestValue(valid),
    mean,
    median,
    middleHalf: sorted.length > 1 ? [quantile(sorted, .25), quantile(sorted, .75)] : null,
    deviation,
    latest5: ao5.at(-1) ?? null,
    best5: bestValue(ao5),
    latest12: ao12.at(-1) ?? null,
    best12: bestValue(ao12),
    ao5,
    times,
  };
}

export function currentRound(records, mode) {
  const recent = records.findLast((record) => record.mode === mode);
  return recent ? records.filter((record) => record.round === recent.round && record.mode === mode) : [];
}
