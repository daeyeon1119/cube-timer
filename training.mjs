import { quantile, resultOf } from './model.mjs?v=4';

const dayMilliseconds = 86400000;
const periodDays = 14;
export const minimumBootstrapDays = 10;
export const minimumTrendDays = 5;
const resamples = 2500;

export function analyzeTraining(records, goal, comparisonSize) {
  if (!records.length) return null;
  const days = new Map();
  const results = records.map(resultOf);
  let latest = -Infinity;
  records.forEach(({ date }, index) => {
    const timestamp = new Date(date);
    const localDay = Math.floor((timestamp.getTime() - timestamp.getTimezoneOffset() * 60000) / dayMilliseconds);
    if (!days.has(localDay)) days.set(localDay, []);
    days.get(localDay).push(results[index]);
    latest = Math.max(latest, localDay);
  });

  const boundary = latest - periodDays + 1;
  const start = boundary - periodDays;
  const earlierDays = [];
  const recentDays = [];
  const dailyMedians = [];

  for (const [day, times] of days) {
    if (day < start) continue;
    const row = {
      attempts: times.length,
      hits: times.filter((time) => time <= goal).length,
    };
    (day < boundary ? earlierDays : recentDays).push(row);
    const completed = times.filter(Number.isFinite).sort((a, b) => a - b);
    if (completed.length) dailyMedians.push({ day, median: quantile(completed, .5) });
  }

  return {
    periods: [
      { ...goalTotals(earlierDays), start, end: boundary - 1 },
      { ...goalTotals(recentDays), start: boundary, end: latest },
    ],
    interval: bootstrapDifference(earlierDays, recentDays),
    superiority: compareAttempts(results, comparisonSize),
    trendDays: dailyMedians.length,
    weeklyTrend: theilSen(dailyMedians),
  };
}

function goalTotals(days) {
  let attempts = 0;
  let hits = 0;
  for (const day of days) {
    attempts += day.attempts;
    hits += day.hits;
  }
  return { attempts, hits, rate: attempts ? hits / attempts : null, days: days.length };
}

function bootstrapDifference(previous, recent) {
  const hasVariation = (days) => days.length >= minimumBootstrapDays &&
    days.some(({ hits, attempts }) => hits * days[0].attempts !== attempts * days[0].hits);
  if (!hasVariation(previous) || !hasVariation(recent)) return null;

  // Use the same random draws when the panel is reopened with identical data.
  let seed = 0x3cfab2e7;
  function sampledRate(days) {
    let hits = 0;
    let attempts = 0;
    for (let i = 0; i < days.length; i += 1) {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      const sample = days[Math.floor((seed >>> 0) / 2 ** 32 * days.length)];
      hits += sample.hits;
      attempts += sample.attempts;
    }
    return hits / attempts;
  }

  const differences = Array.from({ length: resamples }, () => sampledRate(recent) - sampledRate(previous));
  differences.sort((a, b) => a - b);
  return [quantile(differences, .025), quantile(differences, .975)];
}

function compareAttempts(times, size) {
  if (times.length < size * 2) return null;
  const previous = times.slice(-size * 2, -size);
  const recent = times.slice(-size);
  let wins = 0;
  for (const time of recent) {
    for (const earlier of previous) {
      if (time < earlier) wins += 1;
      else if (time === earlier) wins += .5;
    }
  }
  return wins / (recent.length * previous.length);
}

function theilSen(dailyMedians) {
  if (dailyMedians.length < minimumTrendDays) return null;
  const slopes = [];
  for (let i = 0; i < dailyMedians.length - 1; i += 1) {
    const earlier = dailyMedians[i];
    for (let j = i + 1; j < dailyMedians.length; j += 1) {
      const other = dailyMedians[j];
      slopes.push((other.median - earlier.median) / (other.day - earlier.day));
    }
  }
  slopes.sort((a, b) => a - b);
  return quantile(slopes, .5) * 7;
}
