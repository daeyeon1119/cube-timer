import { compareRecent, currentRound, formatTime, inspectionPenalty, modes, penaltySeconds, resultOf, solveLimit, summarize, trimmedAverage } from './model.mjs?v=4';
import { drawChart } from './chart.mjs?v=7';
import { analyzeTraining, minimumBootstrapDays, minimumTrendDays } from './training.mjs?v=2';
import { advanceRound, createTwoPadInput, restoreRound, roundSize } from './wca.mjs?v=1';

const $ = (id) => document.getElementById(id);
const modeDescriptions = {
  practice: '측정 후 바로 다음 연습',
  single: '한 번씩 결과와 최고 기록 비교',
  ao5: '세트 평균 Ao5',
  ao12: '세트 평균 Ao12',
  wca: '3×3 모의 대회 · 시도별 판정',
};
const nav = [...document.querySelectorAll('[data-page]')];
const statsTabs = [...$('stats-tabs').querySelectorAll('[role="tab"]')];
const storageKey = 'cube-timer.records.v1';
const modeKey = 'cube-timer.mode.v1';
const goalKey = 'cube-timer.goal.v1';
const wcaRoundKey = 'cube-timer.wca-round.v1';
const wcaPadKey = 'cube-timer.wca-pads.v1';
const holdMilliseconds = 350;
const pads = createTwoPadInput(holdMilliseconds);
const dateFormat = new Intl.DateTimeFormat('ko-KR', {
  month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
});
const periodDateFormat = new Intl.DateTimeFormat('ko-KR', { month: 'numeric', day: 'numeric', timeZone: 'UTC' });
const historyChunk = 30;
const recentWindowSize = 12;

function readStorage(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function readRecords() {
  try {
    const stored = JSON.parse(readStorage(storageKey));
    if (!Array.isArray(stored)) return null;
    return stored.filter((record) => record && Object.hasOwn(modes, record.mode)
      && Number.isSafeInteger(record.centiseconds) && record.centiseconds >= 0
      && typeof record.id === 'string' && typeof record.scramble === 'string'
      && Number.isFinite(new Date(record.date).getTime()));
  } catch {
    return null;
  }
}

let records = readRecords() ?? [];
const savedWcaRound = readStorage(wcaRoundKey);
let wcaRound = restoreRound(savedWcaRound, records);
let hasUnsavedRecords = false;
const savedMode = readStorage(modeKey);
const initialMode = Object.hasOwn(modes, savedMode) ? savedMode : 'practice';
let openPicker = null;
let page = 'timer';
let historyLimit = historyChunk;
let historySelection = null;
let detailId = null;
let deleting = false;
let stats;
const savedGoal = Number(readStorage(goalKey));
let goal = Number.isInteger(savedGoal) && savedGoal > 0 && savedGoal <= solveLimit ? savedGoal : 1500;
let toastTimeout;
let installPrompt;

const surface = $('timer-surface');
const timerValue = $('time');
const timeText = $('time-text');
const timerGlyphs = $('timer-glyphs');
const segmentMasks = {
  '0': 'a b c d e f',
  '1': 'b c',
  '2': 'a b d e g',
  '3': 'a b c d g',
  '4': 'b c f g',
  '5': 'a c d f g',
  '6': 'a c d e f g',
  '7': 'a b c',
  '8': 'a b c d e f g',
  '9': 'a b c d f g',
};

function updateRecords(change) {
  records = change((hasUnsavedRecords ? null : readRecords()) ?? records);
  try {
    localStorage.setItem(storageKey, JSON.stringify(records));
    hasUnsavedRecords = false;
  } catch {
    hasUnsavedRecords = true;
  }
  renderRecords();
}

function toast(message) {
  $('toast').textContent = message;
  $('toast').hidden = false;
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => { $('toast').hidden = true; }, 4500);
}

function notifySave(message) {
  toast(hasUnsavedRecords ? '기기 저장 공간에 접근할 수 없어 이번 변경은 열린 화면에만 반영됐어요.' : message);
}

function deleteRecords(ids) {
  let count = 0;
  updateRecords((latest) => {
    const kept = latest.filter((record) => !ids.has(record.id));
    count = latest.length - kept.length;
    return kept;
  });
  notifySave(count ? `기록 ${count}개를 삭제했어요.` : '이미 삭제된 기록이에요.');
}

const modeChoices = Object.entries(modes).map(([key, { label }]) => [key, label]);
const filterChoices = [['all', '전체 모드'], ...modeChoices];
const timerMode = createPicker('timer-mode', '연습 모드',
  modeChoices.map(([key, label]) => [key, label, modeDescriptions[key]]), initialMode, (value) => {
    try { localStorage.setItem(modeKey, value); } catch { /* The current selection still works. */ }
    if (value === 'wca' && wantsWcaScrambles() && !scrambleError) requestScramble();
    renderTimerRecords();
    paintScramble();
  });
const historyMode = createPicker('history-mode', '연습 모드', filterChoices, 'all', () => {
  historyLimit = historyChunk;
  historySelection = null;
  renderHistory();
});
const statsMode = createPicker('stats-mode', '연습 모드', filterChoices, 'all', renderStats);
const chartRange = createPicker('chart-range', '그래프 범위', [
  [25, '최근 25회'], [50, '최근 50회'], [100, '최근 100회'], [null, '전체'],
], 25, paintChart);

function closePicker(restoreFocus = false) {
  if (!openPicker) return;
  const { trigger, options } = openPicker;
  openPicker = null;
  options.hidden = true;
  trigger.setAttribute('aria-expanded', 'false');
  if (restoreFocus) trigger.focus({ preventScroll: true });
}

function createPicker(id, name, choices, initialValue, onChange) {
  const root = $(id);
  const trigger = element('button', 'picker-trigger');
  const current = element('span');
  const options = element('div', 'picker-options');
  const picker = { root, trigger, options, value: initialValue };
  trigger.type = 'button';
  trigger.append(element('span', 'visually-hidden', `${name} `), current);
  options.id = `${id}-options`;
  options.hidden = true;
  options.setAttribute('role', 'group');
  options.setAttribute('aria-label', `${name} 선택`);
  trigger.setAttribute('aria-controls', options.id);
  trigger.setAttribute('aria-expanded', 'false');

  let selected;
  const buttons = choices.map(([value, label, description]) => {
    const button = element('button', 'picker-option');
    button.type = 'button';
    const text = element('span');
    text.append(element('strong', '', label));
    if (description) text.append(element('span', 'picker-description', description));
    button.append(text);
    button.setAttribute('aria-pressed', String(value === initialValue));
    if (value === initialValue) {
      selected = button;
      current.textContent = label;
    }
    button.addEventListener('click', () => {
      closePicker(true);
      if (picker.value === value) return;
      selected.setAttribute('aria-pressed', 'false');
      selected = button;
      selected.setAttribute('aria-pressed', 'true');
      current.textContent = label;
      picker.value = value;
      onChange(value);
    });
    return button;
  });
  options.append(...buttons);
  root.append(trigger, options);

  function open() {
    closePicker();
    openPicker = picker;
    options.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    selected.focus();
  }

  trigger.addEventListener('click', () => {
    if (openPicker === picker) closePicker(true);
    else open();
  });
  root.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    if (openPicker !== picker) {
      open();
      return;
    }
    const index = buttons.indexOf(document.activeElement);
    const direction = event.key === 'ArrowDown' ? 1 : -1;
    buttons[(index + direction + buttons.length) % buttons.length].focus();
  });
  root.addEventListener('focusout', (event) => {
    if (openPicker === picker && event.relatedTarget && !root.contains(event.relatedTarget)) closePicker();
  });
  return picker;
}

function filteredRecords(filter) {
  return filter === 'all' ? records : records.filter((record) => record.mode === filter);
}

function element(tag, className, value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value !== undefined) node.textContent = value;
  return node;
}

function timeNode(record, { segmented = false } = {}) {
  const value = resultOf(record);
  const extra = penaltySeconds(record);
  const text = formatTime(value) + (Number.isFinite(value) && extra > 0 ? '+' : '');
  const node = element('span', 'record-time');
  node.dataset.penalized = String(extra > 0);
  node.dataset.dnf = String(value === Infinity);
  if (segmented) {
    const glyphs = element('span', 'timer-glyphs');
    glyphs.setAttribute('aria-hidden', 'true');
    renderTimerGlyphs(glyphs, text);
    node.append(element('span', 'visually-hidden timer-text', text), glyphs);
  } else {
    node.textContent = text;
  }
  return node;
}

function renderTimerRecords() {
  const lastRecord = $('last-record');
  const recent = records.at(-1);
  lastRecord.hidden = !recent || isWcaMode();
  if (recent) {
    lastRecord.dataset.record = recent.id;
    lastRecord.replaceChildren(element('span', '', '직전 기록'), timeNode(recent, { segmented: true }));
  }
  renderRound();
  if (phase === 'idle') paintIdle();
}

function renderRound() {
  const mode = timerMode.value;
  const { size } = modes[mode];
  $('round-bar').hidden = size < 2 || isWcaMode();
  if ($('round-bar').hidden) return;
  const group = currentRound(records, mode);
  const nextGroup = phase !== 'idle' && group.length >= size;
  const shown = nextGroup ? [] : group;
  $('round-label').textContent = `세트 ${shown.length}/${size}`;
  $('round-result').textContent = shown.length === size
    ? `Ao${size} ${formatTime(trimmedAverage(shown.map(resultOf)))}` : '';
}

function showRoundResults(group) {
  const { times, best, mean, dnf } = summarize(group);
  const average = trimmedAverage(times);
  const ranked = times.map((time, index) => ({ time, index })).sort((a, b) => a.time - b.time);
  const fastest = ranked[0];
  const slowest = ranked.at(-1);
  $('round-dialog-title').textContent = group[0].mode === 'wca' ? 'WCA 실전 기록지' : `${group.length}회 세트 결과`;
  $('round-average-label').textContent = `Ao${group.length}`;
  $('round-average').textContent = formatTime(average);
  $('round-average').dataset.dnf = String(average === Infinity);
  $('round-best').textContent = formatTime(best);
  $('round-worst').textContent = formatTime(slowest.time);
  $('round-mean').textContent = formatTime(mean);
  $('round-dnf').textContent = `${dnf}회`;
  const attempts = $('round-attempts');
  attempts.replaceChildren(...group.map((record, index) => {
    const item = element('li');
    const row = element('div', 'round-attempt');
    row.append(timeNode(record));
    if (index === fastest.index || index === slowest.index) {
      row.append(element('span', 'muted', '평균 제외'));
    }
    item.append(row);
    return item;
  }));
  $('round-dialog').showModal();
  attempts.scrollTop = 0;
}

function showSingleResult(record) {
  const result = resultOf(record);
  const best = records.reduce((previous, item) => {
    return item.mode === 'single' && item.id !== record.id ? Math.min(previous, resultOf(item)) : previous;
  }, Infinity);
  const difference = Number.isFinite(best) && Number.isFinite(result) ? result - best : null;
  const sign = difference > 0 ? '+' : difference < 0 ? '−' : '';
  const time = timeNode(record);
  time.classList.add('detail-time');
  $('single-time').replaceChildren(time);
  $('single-personal-best').hidden = result >= best;
  $('single-best').textContent = formatTime(Number.isFinite(best) ? best : null);
  $('single-difference').textContent = difference === null ? '—' : sign + formatTime(Math.abs(difference));
  $('single-dialog').showModal();
}

function syncHistorySelection(total = filteredRecords(historyMode.value).length) {
  const count = historySelection?.size ?? 0;
  $('history-select').textContent = historySelection ? '취소' : '선택';
  $('history-select-all').hidden = !historySelection;
  $('history-select-all').textContent = count > 0 && count === total ? '전체 해제' : '전체 선택';
  $('history-bulk-delete').hidden = !historySelection;
  $('history-bulk-delete').disabled = count === 0;
  $('history-bulk-delete').textContent = count ? `${count}개 삭제` : '선택 삭제';
}

function renderHistory() {
  const visible = filteredRecords(historyMode.value);
  const history = $('history');
  if (!visible.length) historySelection = null;
  if (historySelection?.size) {
    const visibleIds = new Set(visible.map((record) => record.id));
    for (const id of historySelection) {
      if (!visibleIds.has(id)) historySelection.delete(id);
    }
  }
  $('history-toolbar').hidden = visible.length === 0;
  $('history-count').textContent = `${visible.length}회`;
  $('show-more').hidden = historyLimit >= visible.length;
  syncHistorySelection(visible.length);
  if (!visible.length) {
    history.replaceChildren(element('p', 'empty', records.length ? '이 모드에 기록이 없습니다.' : '저장된 기록이 없습니다.'));
    return;
  }
  const table = element('table', 'history-table');
  table.setAttribute('aria-label', '저장된 연습 기록');
  const head = table.createTHead().insertRow();
  [historySelection ? '선택' : '#', '시간', '모드', '일시'].forEach((title) => {
    const column = element('th', '', title);
    column.scope = 'col';
    head.append(column);
  });
  const body = table.createTBody();
  visible.slice(-historyLimit).reverse().forEach((record, index) => {
    const row = body.insertRow();
    const position = visible.length - index;
    const numberCell = row.insertCell();
    const timeCell = row.insertCell();
    const result = timeNode(record);
    if (historySelection) {
      const target = element('label', 'history-check');
      const checkbox = element('input');
      checkbox.type = 'checkbox';
      checkbox.id = `history-select-${index}`;
      checkbox.value = record.id;
      checkbox.checked = historySelection.has(record.id);
      checkbox.setAttribute('aria-label', `${position}번째 기록 ${result.textContent} 선택`);
      target.append(checkbox);
      numberCell.append(target);
      const time = element('label', 'history-select-time');
      time.htmlFor = checkbox.id;
      time.append(result);
      timeCell.append(time);
    } else {
      numberCell.textContent = position;
      const button = element('button', 'button time-link');
      button.type = 'button';
      button.dataset.record = record.id;
      button.append(result);
      button.setAttribute('aria-label', `${position}번째 기록 ${result.textContent} 상세 보기`);
      timeCell.append(button);
    }
    row.insertCell().textContent = modes[record.mode].label;
    row.insertCell().textContent = dateFormat.format(new Date(record.date));
  });
  history.replaceChildren(table);
}

function renderStats() {
  const visible = filteredRecords(statsMode.value);
  stats = summarize(visible);
  $('stat-details').hidden = stats.count === 0;
  $('stats-empty').hidden = stats.count > 0;
  const comparisons = [
    ['싱글', stats.times.at(-1), stats.best],
    ['Ao5', stats.latest5, stats.best5],
    ['Ao12', stats.latest12, stats.best12],
  ];
  $('comparison').replaceChildren(...comparisons.map(([label, latest, best]) => {
    const row = element('tr');
    const title = element('th', '', label);
    title.scope = 'row';
    row.append(title);
    for (const time of [latest, best]) {
      const cell = row.insertCell();
      cell.textContent = formatTime(time);
      cell.dataset.dnf = String(time === Infinity);
    }
    return row;
  }));
  const completed = stats.count - stats.dnf;
  $('stat-median').textContent = formatTime(stats.median);
  $('stat-middle').textContent = stats.middleHalf?.map(formatTime).join(' – ') ?? '—';
  $('stat-mean').textContent = formatTime(stats.mean);
  $('stat-deviation').textContent = stats.deviation === null ? '—' : `${(stats.deviation / 100).toFixed(2)}초`;
  $('stat-completion').textContent = stats.count ? `${(completed / stats.count * 100).toFixed(1)}%` : '—';
  if (stats.count) $('stat-completion').append(' ', element('small', 'stats-count', `(${completed}/${stats.count})`));
  $('stat-dnf').textContent = `${stats.dnf}회`;
  renderRecentComparison(stats.times);
  if (!$('training-analysis').hidden) renderTraining(visible);
  paintChart();
}

function selectStatsTab(tab) {
  for (const button of statsTabs) {
    const selected = button === tab;
    button.setAttribute('aria-selected', String(selected));
    button.tabIndex = selected ? 0 : -1;
    $(button.getAttribute('aria-controls')).hidden = !selected;
  }
  if (tab.id === 'stats-tab-chart') paintChart();
  if (tab.id === 'stats-tab-training') renderTraining(filteredRecords(statsMode.value));
}

function renderRecentComparison(times) {
  const windows = compareRecent(times, recentWindowSize);
  const summary = $('recent-summary');
  $('recent-comparison').hidden = !windows;
  if (!windows) {
    summary.textContent = `기록이 ${recentWindowSize * 2}회 쌓이면 두 구간을 비교합니다.`;
    return;
  }

  const [previous, recent] = windows;
  const labels = [`그전 ${recentWindowSize}회`, `최근 ${recentWindowSize}회`];
  $('recent-rows').replaceChildren(...windows.map(({ median, count }, index) => {
    const row = element('tr');
    const title = element('th', '', labels[index]);
    title.scope = 'row';
    row.append(title, element('td', '', formatTime(median)), element('td', '', `${count}/${recentWindowSize}`));
    return row;
  }));
  if (previous.median === null || recent.median === null) {
    summary.textContent = '두 구간에 완주 기록이 있으면 중앙값 차이를 표시합니다.';
    return;
  }
  const delta = Math.round(recent.median) - Math.round(previous.median);
  const direction = delta < 0 ? '빠름' : '느림';
  if (delta) {
    const time = (Math.abs(delta) / 100).toFixed(2);
    summary.replaceChildren(element('span', 'stats-result', `${time}초 ${direction}`), ' ',
      element('span', 'stats-result-caption', '완주 중앙값 기준'));
  } else {
    summary.textContent = '두 구간의 중앙값이 같음';
  }
}

function formatPercentagePoints(difference) {
  const rounded = Math.round(difference * 1000) / 10;
  const sign = rounded < 0 ? '−' : rounded > 0 ? '+' : '';
  return sign + Math.abs(rounded).toFixed(1);
}

function renderTraining(visible) {
  $('training-content').hidden = visible.length === 0;
  $('training-empty').hidden = visible.length > 0;
  const analysis = analyzeTraining(visible, goal, recentWindowSize);
  if (!analysis) return;
  const { periods, interval, superiority, trendDays, weeklyTrend } = analysis;
  const [previous, recent] = periods;
  $('training-periods').replaceChildren(...periods.map(({ start, end, hits, attempts, rate, days }, index) => {
    const period = element('div');
    const label = element('dt', '', index === 0 ? '그전 14일' : '최근 14일');
    const dates = [start, end].map((day) => periodDateFormat.format(day * 86400000));
    const value = element('dd');
    value.append(element('span', 'training-rate', rate === null ? '—' : `${(rate * 100).toFixed(1)}%`));
    const detail = attempts ? `${hits}/${attempts}회 달성` : '시도 기록 없음';
    value.append(element('small', 'training-detail', detail));
    if (attempts) value.append(element('small', 'training-detail', `연습 ${days}일`));
    value.append(element('small', 'training-detail training-dates', dates.join(' ~ ')));
    period.append(label, value);
    return period;
  }));

  const difference = previous.rate === null ? null : recent.rate - previous.rate;
  const goalChange = $('training-goal-change');
  if (difference === null) {
    goalChange.textContent = '두 구간에 기록이 있으면 달성률 변화를 표시합니다.';
  } else {
    goalChange.replaceChildren(element('span', 'stats-result', `${formatPercentagePoints(difference)}%p`), ' ',
      element('span', 'stats-result-caption', '달성률 변화'));
  }
  $('training-interval').textContent = interval
    ? `95% 근사 신뢰구간 ${interval.map(formatPercentagePoints).join(' ~ ')}%p`
    : `구간별 연습 ${minimumBootstrapDays}일 이상과 일별 달성률 차이가 있을 때 신뢰구간을 표시합니다.`;

  $('training-superiority').textContent = superiority === null ? '—' : `${(superiority * 100).toFixed(1)}%`;
  $('training-superiority-note').textContent = superiority === null
    ? `기록 ${recentWindowSize * 2}회부터 두 구간을 비교합니다.`
    : `최근 ${recentWindowSize}회와 그전 ${recentWindowSize}회를 비교합니다. 기준은 50%입니다.`;

  const weekly = weeklyTrend === null ? null : Math.round(weeklyTrend);
  const direction = weekly < 0 ? '단축' : '증가';
  $('training-trend').textContent = weekly === null ? '—' : weekly === 0 ? '주당 0.00초 변화'
    : `주당 ${(Math.abs(weekly) / 100).toFixed(2)}초 ${direction}`;
  $('training-trend-note').textContent = weekly === null
    ? `최근 28일에 완주 기록이 있는 날이 ${minimumTrendDays}일 이상이면 표시합니다.`
    : `최근 28일 중 완주 기록이 있는 ${trendDays}일의 중앙값으로 계산했습니다.`;
}

function paintChart() {
  if (page !== 'stats' || $('stats-chart-panel').hidden || !stats) return;
  const count = chartRange.value ?? stats.count;
  const start = Math.max(0, stats.count - count);
  const series = $('chart-series');
  series.hidden = stats.count === 0;
  const shown = series.querySelector('[aria-pressed="true"]').dataset.series;
  const plot = $('chart-plot');
  const chart = $('chart');
  plot.hidden = false;
  drawChart(chart, $('chart-empty'), stats.times.slice(start), stats.ao5.slice(start), start, shown);
  plot.hidden = chart.hidden;
}

function renderRecords() {
  if (page === 'timer') renderTimerRecords();
  if (page === 'history') renderHistory();
  if (page === 'stats') renderStats();
}

let phase = 'idle';
let press = null;
let inspectionStarted = 0;
let solveStarted = 0;
let inspectionTiming = 'ok';
let warning = 0;
let raf = 0;
let finishedRecordId = null;
let scramble = null;
let queuedScramble = null;
let worker;
let requestingScramble = false;
let scrambleError = false;

function isWcaMode() {
  return timerMode.value === 'wca';
}

function wantsWcaScrambles() {
  return wcaRound && wcaRound.scrambles.length < roundSize;
}

function wcaStage() {
  if (!wcaRound) return 'start';
  if (wantsWcaScrambles()) return 'loading';
  if (wcaRound.index === roundSize) return 'complete';
  if (wcaRound.pending) return 'score';
  return wcaRound.ready ? 'ready' : 'scramble';
}

function useTwoPads() {
  return isWcaMode() && wcaRound?.dualPads;
}

function saveWcaRound() {
  try {
    if (wcaRound) localStorage.setItem(wcaRoundKey, JSON.stringify(wcaRound));
    else localStorage.removeItem(wcaRoundKey);
  } catch { /* The round can still be completed in this tab. */ }
}

function wcaRecords() {
  return records.filter((record) => record.mode === 'wca' && record.round === wcaRound?.id);
}

function paintWcaPanel() {
  const panel = $('wca-panel');
  panel.hidden = !isWcaMode();
  if (panel.hidden || phase !== 'idle') return;
  const stage = wcaStage();
  const setup = stage === 'start' || stage === 'complete';
  const hasCompleteRound = stage === 'complete' && wcaRecords().length === roundSize;
  const action = $('wca-action');
  $('wca-pad-setting').hidden = !setup;
  $('wca-end').hidden = setup || stage === 'score';
  $('wca-round-view').hidden = !hasCompleteRound;
  $('wca-progress').textContent = setup ? '3×3 · Ao5' : `시도 ${wcaRound.index + 1} / ${roundSize}`;
  const [heading, guide, button] = {
    start: ['WCA 실전 라운드', '다섯 번의 시도마다 큐브를 섞고, 판정과 기록 확인을 마칩니다.', '라운드 시작'],
    loading: ['스크램블 준비 중', scrambleError ? '생성을 이어서 다시 시도할 수 있습니다.' : '라운드에 사용할 스크램블 다섯 개를 정하고 있습니다.', '다시 준비'],
    scramble: ['큐브를 섞으세요', '스크램블대로 섞은 뒤 큐브를 내려놓고 시선을 돌려 주세요.', '섞기 완료'],
    ready: ['준비됐나요?', useTwoPads()
      ? '준비를 누른 뒤 8초·12초 음성으로 시간을 가늠하세요. 아래 좌우 패드에 두 손을 댔다가 초록색에 떼고, 다 풀면 두 손을 다시 올리세요.'
      : '준비를 누른 뒤 8초·12초 음성으로 시간을 가늠하세요. 길게 눌러 초록색에 떼고, 다 풀면 화면을 누르세요.', '준비'],
    score: ['판정 대기', '기록을 확인하면 다음 시도로 넘어갑니다.', '기록 확인'],
    complete: ['라운드 완료', hasCompleteRound
      ? '다섯 시도를 마쳤습니다.' : '라운드에서 삭제된 기록이 있습니다.', '새 라운드'],
  }[stage];
  $('wca-heading').textContent = heading;
  $('wca-guide').textContent = guide;
  action.textContent = button;
  action.hidden = stage === 'loading' && !scrambleError;
  if (stage === 'score' && page === 'timer' && !document.querySelector('dialog[open]')) openWcaScore();
}

function syncControls() {
  const active = phase !== 'idle';
  document.body.classList.toggle('is-timing', active);
  document.body.classList.toggle('is-wca', isWcaMode());
  $('wca-pads').hidden = !active || !useTwoPads();
  timerMode.root.hidden = page !== 'timer';
  timerMode.trigger.disabled = active;
  if (active) closePicker();
  nav.forEach((link) => {
    if (link.dataset.page === page) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
    link.setAttribute('aria-disabled', String(active && link.dataset.page !== 'timer'));
  });
  $('next-scramble').disabled = active;
  $('install').disabled = active;
  $('last-record').disabled = active;
  surface.setAttribute('aria-disabled', String(!active && (isWcaMode() || !scramble)));
}

function paintScrambleNet(facelets) {
  const preview = $('scramble-preview');
  if (!facelets) {
    preview.hidden = true;
    return;
  }
  const canvas = $('scramble-net');
  const context = canvas.getContext('2d');
  preview.hidden = !context;
  if (!context) return;

  // Cube.js supplies faces in U, R, F, D, L, B order.
  const positions = [[1, 0], [2, 1], [1, 1], [1, 2], [0, 1], [3, 1]];
  const colors = { U: '#fafaf6', R: '#c33d37', F: '#288555', D: '#efc238', L: '#e57234', B: '#396ac1' };
  const facePitch = canvas.width / 4;
  const stickerPitch = 14;
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.strokeStyle = '#30352f80';
  positions.forEach(([column, row], face) => {
    for (let sticker = 0; sticker < 9; sticker += 1) {
      const x = 3 + column * facePitch + (sticker % 3) * stickerPitch;
      const y = 3 + row * facePitch + Math.floor(sticker / 3) * stickerPitch;
      context.fillStyle = colors[facelets[face * 9 + sticker]];
      context.fillRect(x, y, 13, 13);
      context.strokeRect(x + .5, y + .5, 12, 12);
    }
  });
}

function paintScramble() {
  const value = $('scramble');
  const wca = isWcaMode();
  const shown = wca ? (wcaStage() === 'scramble' ? wcaRound.scrambles[wcaRound.index] : null) : scramble;
  $('scramble-section').hidden = wca && !shown;
  $('next-scramble').hidden = wca;
  value.classList.toggle('is-message', !shown);
  value.textContent = shown?.notation || (scrambleError ? '스크램블 생성 실패. 다시 섞기를 눌러 주세요.' : '스크램블 생성 중');
  paintScrambleNet(shown?.facelets);
  syncControls();
  paintWcaPanel();
  if (phase === 'idle') paintIdle();
}

function requestScramble() {
  if (requestingScramble || (queuedScramble && !wantsWcaScrambles())) return;
  try {
    if (!worker) {
      worker = new Worker(new URL('./scramble-worker.js?v=6', import.meta.url));
      worker.addEventListener('message', ({ data }) => {
        requestingScramble = false;
        if (data.error) {
          failScramble();
          return;
        }
        const next = { notation: data.scramble, facelets: data.facelets };
        if (wantsWcaScrambles()) {
          wcaRound.scrambles.push(next);
          saveWcaRound();
          if (isWcaMode()) paintScramble();
          requestScramble();
        } else if (!scramble) {
          scramble = next;
          paintScramble();
          requestScramble();
        } else {
          queuedScramble = next;
        }
      });
      worker.addEventListener('error', failScramble);
    }
    requestingScramble = true;
    worker.postMessage(null);
  } catch {
    failScramble();
  }
}

function failScramble() {
  worker?.terminate();
  worker = null;
  requestingScramble = false;
  scrambleError = true;
  paintScramble();
}

function nextScramble() {
  scrambleError = false;
  scramble = queuedScramble;
  queuedScramble = null;
  paintScramble();
  requestScramble();
}

function timerText(value) {
  if (timerGlyphs.dataset.value === value) return;
  timeText.textContent = value;
  timerValue.dataset.long = String(value.length > 5);
  renderTimerGlyphs(timerGlyphs, value);
}

function renderTimerGlyphs(glyphs, value) {
  glyphs.dataset.value = value;
  if (value === 'DNF') {
    glyphs.textContent = value;
    return;
  }

  const symbols = [...value];
  if (glyphs.childElementCount !== symbols.length) {
    glyphs.replaceChildren(...symbols.map(() => {
      const glyph = element('span', 'timer-glyph');
      glyph.append(...[...'abcdefg'].map((segment) => element('span', `timer-segment segment-${segment}`)));
      return glyph;
    }));
  }
  symbols.forEach((symbol, index) => {
    const glyph = glyphs.children[index];
    if (glyph.dataset.symbol === symbol) return;
    glyph.dataset.symbol = symbol;
    const mask = segmentMasks[symbol];
    if (mask) glyph.dataset.segments = mask;
    else delete glyph.dataset.segments;
  });
}

function timerState(status, instruction, tone) {
  if ($('timer-status').textContent !== status) $('timer-status').textContent = status;
  if ($('timer-instruction').textContent !== instruction) {
    $('timer-instruction').textContent = instruction;
    surface.setAttribute('aria-label', `타이머. ${instruction}`);
  }
  if (surface.dataset.tone !== tone) surface.dataset.tone = tone;
}

function paintIdle() {
  const record = finishedRecordId ? records.findLast((item) => item.id === finishedRecordId) : null;
  const result = record ? resultOf(record) : 0;
  timerText(formatTime(result));
  timerState('', scramble ? '누르면 15초 인스펙션 시작' : '스크램블 준비 중', result === Infinity ? 'dnf' : '');
}

const automaticReasons = {
  inspection: '인스펙션 17초 경과',
  limit: '10분 제한 도달',
  interrupted: '측정 중 앱이 다시 시작됨',
  aborted: '시도 중단',
};

function paintWcaScore() {
  const record = wcaRound.pending;
  const result = resultOf(record);
  const extra = penaltySeconds(record);
  const locked = Boolean(record.wcaReason);
  $('wca-score-time').textContent = formatTime(result);
  $('wca-score-time').dataset.dnf = String(result === Infinity);
  const raw = formatTime(record.centiseconds);
  const detail = automaticReasons[record.wcaReason] ?? (
    result === Infinity ? `원래 시간 ${raw}${extra ? ` · +${extra}초` : ''}${record.penalty !== 'dnf' ? ' · 10분 제한 도달' : ''}`
      : extra ? `${raw} + ${extra} = ${formatTime(result)}` : '');
  $('wca-score-equation').textContent = detail;
  $('wca-score-equation').hidden = !detail;
  const inspection = record.inspectionMs;
  $('wca-score-inspection').textContent = Number.isFinite(inspection)
    ? `인스펙션 ${(inspection / 1000).toFixed(2)}초${record.inspection === 'plus2' ? ' · 자동 +2' : ''}` : '';
  $('wca-score-inspection').hidden = !Number.isFinite(inspection);
  $('wca-penalties').hidden = locked;
  $('wca-penalties').querySelector('[data-judgement="ok"]').setAttribute('aria-pressed', String(record.penalty === 'ok' && !record.manualSeconds));
  $('wca-penalties').querySelector('[data-judgement="dnf"]').setAttribute('aria-pressed', String(record.penalty === 'dnf'));
  $('wca-penalties').querySelector('[data-judgement="minus"]').disabled = !record.manualSeconds;
}

function openWcaScore() {
  $('wca-score-title').textContent = `기록지 · ${wcaRound.index + 1}번째 시도`;
  $('wca-penalty-note').value = wcaRound.pending.wcaNote ?? '';
  paintWcaScore();
  $('wca-score').showModal();
}

function wcaAction() {
  switch (wcaStage()) {
    case 'start':
    case 'complete': {
      const dualPads = $('wca-use-pads').checked;
      wcaRound = { id: crypto.randomUUID(), index: 0, scrambles: [], ready: false, pending: null, dualPads };
      if (queuedScramble) {
        wcaRound.scrambles.push(queuedScramble);
        queuedScramble = null;
      }
      saveWcaRound();
      unlockAudio();
      scrambleError = false;
      paintScramble();
      requestScramble();
      break;
    }
    case 'loading':
      scrambleError = false;
      paintScramble();
      requestScramble();
      break;
    case 'scramble': {
      wcaRound.ready = true;
      saveWcaRound();
      paintScramble();
      playReadyCall();
      break;
    }
    case 'ready':
      wcaRound.pending = {
        id: `${wcaRound.id}:${wcaRound.index + 1}`,
        mode: 'wca',
        round: wcaRound.id,
        date: new Date().toISOString(),
        scramble: wcaRound.scrambles[wcaRound.index].notation,
        centiseconds: 0,
        inspection: 'ok',
        penalty: 'dnf',
        wcaReason: 'interrupted',
      };
      saveWcaRound();
      startInspection(performance.now());
      break;
    case 'score':
      openWcaScore();
      break;
  }
}

let audio;
let voiceClips = {};
let audioCues = [];
function unlockAudio() {
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  if (!AudioContext) return;
  try {
    if (!audio) {
      audio = new AudioContext();
      voiceClips = Object.fromEntries(['ready', 8, 12].map((cue) => [cue, fetch(`./inspection-${cue}.wav`)
        .then((response) => response.arrayBuffer())
        .then((buffer) => audio.decodeAudioData(buffer))
        .catch(() => null)]));
    }
    audio.resume().catch(() => {});
  } catch {
    audio = null;
  }
}

function startCue(buffer, delay = 0) {
  const source = audio.createBufferSource();
  source.buffer = buffer;
  source.connect(audio.destination);
  source.start(audio.currentTime + delay);
  return source;
}

async function playReadyCall() {
  const round = wcaRound;
  unlockAudio();
  const buffer = await voiceClips.ready;
  if (!buffer || !audio || round !== wcaRound || page !== 'timer' || !isWcaMode() || wcaStage() !== 'ready') return;
  startCue(buffer);
}

function scheduleCues(started) {
  [8, 12].forEach(async (second) => {
    const buffer = await voiceClips[second];
    if (!buffer || phase !== 'inspection' || started !== inspectionStarted || !audio) return;
    const remaining = second * 1000 - (performance.now() - started);
    if (remaining <= 0) return;
    audioCues.push(startCue(buffer, remaining / 1000));
  });
}

function stopCues() {
  audioCues.forEach((source) => source.stop());
  audioCues = [];
}

function inspectionFrame(now) {
  const elapsed = now - inspectionStarted;
  const timing = inspectionPenalty(elapsed);
  if (timing === 'dnf') {
    finishAttempt(0, 'dnf');
    return;
  }
  const call = elapsed >= 12000 ? 12 : elapsed >= 8000 ? 8 : 0;
  if (call > warning) warning = call;
  const wca = isWcaMode();
  const ready = useTwoPads() ? pads.ready(now) : press && now - press.started >= holdMilliseconds;
  const holding = useTwoPads() ? pads.has('left') || pads.has('right') : press;
  timerText(wca ? '0.00' : timing === 'plus2' ? '+2' : String(Math.ceil(15 - elapsed / 1000)));
  const status = !wca && timing === 'plus2' ? '+2초 · 17초에 DNF' : ready ? '시작 준비' : warning ? `${warning}초 경과` : '인스펙션';
  timerState(status, ready ? '떼면 측정 시작' : '길게 눌렀다가 떼어 측정 시작',
    ready ? 'ready' : !wca && timing === 'plus2' ? 'warning' : holding ? 'holding' : '');
  raf = requestAnimationFrame(frame);
}

function frame(now) {
  if (phase === 'inspection') inspectionFrame(now);
  if (phase === 'running') {
    const centiseconds = Math.floor((now - solveStarted) / 10);
    if (centiseconds >= solveLimit) {
      finishAttempt(solveLimit, inspectionTiming);
      return;
    }
    timerText(formatTime(centiseconds));
    raf = requestAnimationFrame(frame);
  }
}

function startInspection(now) {
  phase = 'inspection';
  inspectionStarted = now;
  warning = 0;
  unlockAudio();
  scheduleCues(now);
  syncControls();
  renderRound();
  inspectionFrame(now);
}

function startSolve(now) {
  const timing = inspectionPenalty(now - inspectionStarted);
  if (timing === 'dnf') {
    finishAttempt(0, 'dnf');
    return;
  }
  stopCues();
  cancelAnimationFrame(raf);
  phase = 'running';
  inspectionTiming = timing;
  solveStarted = now;
  if (isWcaMode()) {
    wcaRound.pending.inspectionMs = Math.floor(now - inspectionStarted);
    saveWcaRound();
  }
  const warning = timing === 'plus2' && !isWcaMode();
  timerState(warning ? '측정 중 · +2초' : '측정 중', '눌러서 측정 종료', warning ? 'warning' : '');
  frame(now);
}

function finishAttempt(centiseconds, inspection, penalty = 'ok') {
  if (phase === 'idle') return;
  const endedDuringInspection = phase === 'inspection';
  cancelAnimationFrame(raf);
  stopCues();
  phase = 'idle';
  press = null;
  if (isWcaMode()) {
    pads.reset();
    paintPads();
    const record = wcaRound.pending;
    record.inspectionMs = endedDuringInspection ? Math.floor(performance.now() - inspectionStarted) : record.inspectionMs;
    record.centiseconds = centiseconds;
    record.inspection = inspection;
    record.penalty = penalty;
    record.wcaReason = inspection === 'dnf' ? 'inspection'
      : penalty === 'dnf' ? 'aborted' : centiseconds >= solveLimit ? 'limit' : '';
    saveWcaRound();
    paintScramble();
    return;
  }
  const mode = timerMode.value;
  const record = {
    id: crypto.randomUUID(),
    mode,
    round: null,
    date: new Date().toISOString(),
    scramble: scramble.notation,
    centiseconds,
    inspection,
    penalty,
  };
  const size = modes[mode].size;
  updateRecords((latest) => {
    const group = size > 0 ? currentRound(latest, mode) : [];
    record.round = group.length > 0 && group.length < size ? group[0].round : record.id;
    return [...latest, record];
  });
  finishedRecordId = record.id;
  const result = resultOf(record);
  nextScramble();
  const detail = inspection === 'dnf' ? '인스펙션 17초 경과 · DNF 저장'
    : result === Infinity && penalty !== 'dnf' ? '10분 제한 도달 · DNF 저장'
      : `${formatTime(result)} 기록 저장${inspection === 'plus2' ? ' · 인스펙션 +2초' : ''}`;
  if (hasUnsavedRecords) notifySave(detail);
  else $('solve-announcement').textContent = detail;
  if (size > 1) {
    const group = currentRound(records, record.mode);
    if (group.length === size) showRoundResults(group);
  } else if (record.mode === 'single') {
    showSingleResult(record);
  }
}

function pressDown(input) {
  if (page !== 'timer' || press || openPicker || (isWcaMode() ? phase === 'idle' : !scramble)) return;
  const now = performance.now();
  if (phase === 'running') {
    finishAttempt(Math.floor((now - solveStarted) / 10), inspectionTiming);
    return;
  }
  press = { input, started: now };
}

function pressUp(input) {
  if (!press || press.input !== input) return;
  const { started } = press;
  press = null;
  const now = performance.now();
  if (phase === 'idle') startInspection(now);
  else if (phase === 'inspection' && now - started >= holdMilliseconds) startSolve(now);
}

function paintPads() {
  $('wca-pads').querySelectorAll('[data-pad]').forEach((pad) => {
    pad.dataset.pressed = String(pads.has(pad.dataset.pad));
  });
}

surface.addEventListener('pointerdown', (event) => {
  if (useTwoPads()) {
    const pad = event.target.closest('[data-pad]');
    if (phase === 'idle' || event.pointerType !== 'touch' || !pad) return;
    event.preventDefault();
    surface.setPointerCapture(event.pointerId);
    const now = performance.now();
    const both = pads.down(event.pointerId, pad.dataset.pad, now);
    paintPads();
    if (both && phase === 'running') finishAttempt(Math.floor((now - solveStarted) / 10), inspectionTiming);
    return;
  }
  if (!event.isPrimary || event.button !== 0) return;
  event.preventDefault();
  surface.setPointerCapture(event.pointerId);
  pressDown(event.pointerId);
});
surface.addEventListener('pointerup', (event) => {
  if (!useTwoPads()) {
    pressUp(event.pointerId);
    return;
  }
  const now = performance.now();
  const ready = pads.up(event.pointerId, now);
  paintPads();
  if (ready && phase === 'inspection') startSolve(now);
});
surface.addEventListener('pointercancel', (event) => {
  if (useTwoPads()) {
    pads.reset();
    paintPads();
  }
  if (press?.input === event.pointerId) press = null;
});
surface.addEventListener('contextmenu', (event) => event.preventDefault());
surface.addEventListener('click', (event) => {
  if (event.detail !== 0 || openPicker || (isWcaMode() ? phase === 'idle' || useTwoPads() : !scramble)) return;
  const now = performance.now();
  if (phase === 'idle') startInspection(now);
  else if (phase === 'inspection') startSolve(now);
  else finishAttempt(Math.floor((now - solveStarted) / 10), inspectionTiming);
});

document.addEventListener('keydown', (event) => {
  if (document.querySelector('dialog[open]') || event.altKey || event.ctrlKey || event.metaKey) return;
  if (openPicker) {
    if (event.code === 'Escape') {
      event.preventDefault();
      closePicker(true);
    }
    return;
  }
  if (page !== 'timer') return;
  if (event.code === 'Escape' && phase !== 'idle') {
    event.preventDefault();
    const isRunning = phase === 'running';
    finishAttempt(isRunning ? Math.floor((performance.now() - solveStarted) / 10) : 0,
      isRunning ? inspectionTiming : inspectionPenalty(performance.now() - inspectionStarted), 'dnf');
    return;
  }
  if (event.code !== 'Space' && !(event.code === 'Enter' && event.target === surface)) return;
  const interactive = event.target.closest?.('button, select, input, textarea, a[href], [contenteditable]');
  if (useTwoPads() || interactive?.matches('input, textarea, .picker-trigger, [contenteditable]')
    || interactive?.closest('#wca-panel')) return;
  event.preventDefault();
  if (!event.repeat) pressDown(event.code);
});
document.addEventListener('keyup', (event) => {
  if (press?.input !== event.code) return;
  event.preventDefault();
  pressUp(event.code);
});
window.addEventListener('blur', () => {
  press = null;
  if (useTwoPads()) {
    pads.reset();
    paintPads();
  }
});

function navigate() {
  const requested = location.hash.slice(1);
  const next = ['timer', 'history', 'stats'].includes(requested) ? requested : 'timer';
  if (phase !== 'idle' && next !== 'timer') {
    history.replaceState(null, '', '#timer');
    return;
  }
  closePicker();
  if (next !== 'history') {
    historySelection = null;
    if ($('history-delete-dialog').open) $('history-delete-dialog').close();
  }
  page = next;
  for (const name of ['timer', 'history', 'stats']) $(`view-${name}`).hidden = name !== page;
  renderRecords();
  if (page === 'timer') paintScramble();
  else syncControls();
}

document.addEventListener('click', (event) => {
  if (openPicker && !openPicker.root.contains(event.target)) closePicker();
  const link = event.target.closest('a[href^="#"]');
  if (phase !== 'idle' && link && link.getAttribute('href') !== '#timer') {
    event.preventDefault();
    toast('측정을 마친 뒤 다른 탭으로 이동할 수 있어요.');
  }
  const recordButton = event.target.closest('[data-record]');
  if (recordButton && phase === 'idle') openRecord(recordButton.dataset.record);
});

$('next-scramble').addEventListener('click', () => {
  finishedRecordId = null;
  nextScramble();
});
const savedPadSetting = readStorage(wcaPadKey);
$('wca-use-pads').checked = savedPadSetting === null ? matchMedia('(pointer: coarse)').matches : savedPadSetting === 'true';
$('wca-use-pads').addEventListener('change', (event) => {
  try { localStorage.setItem(wcaPadKey, String(event.target.checked)); } catch { /* The current setting still works. */ }
});
$('wca-action').addEventListener('click', wcaAction);
$('wca-round-view').addEventListener('click', () => {
  const group = wcaRecords();
  if (group.length === roundSize) showRoundResults(group);
});
$('wca-end').addEventListener('click', () => {
  $('wca-end-dialog').returnValue = '';
  $('wca-end-dialog').showModal();
});
$('wca-end-dialog').addEventListener('close', (event) => {
  if (event.target.returnValue !== 'end') return;
  wcaRound = null;
  saveWcaRound();
  paintScramble();
});
$('wca-score').addEventListener('cancel', (event) => event.preventDefault());
$('wca-penalties').addEventListener('click', (event) => {
  const judgement = event.target.closest('[data-judgement]')?.dataset.judgement;
  const record = wcaRound.pending;
  if (!judgement || record.wcaReason) return;
  const extra = record.manualSeconds ?? 0;
  if (judgement === 'plus') record.manualSeconds = extra + 2;
  if (judgement === 'minus') record.manualSeconds = Math.max(0, extra - 2);
  if (judgement === 'ok') {
    record.manualSeconds = 0;
    record.penalty = 'ok';
  }
  if (judgement === 'dnf') record.penalty = record.penalty === 'dnf' ? 'ok' : 'dnf';
  saveWcaRound();
  paintWcaScore();
});
$('wca-penalty-note').addEventListener('input', (event) => {
  if (!wcaRound?.pending) return;
  wcaRound.pending.wcaNote = event.target.value.trim();
  saveWcaRound();
});
$('wca-confirm-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const record = wcaRound?.pending;
  if (!record) return;
  record.wcaNote = $('wca-penalty-note').value.trim();
  updateRecords((latest) => latest.some((item) => item.id === record.id) ? latest : [...latest, record]);
  advanceRound(wcaRound);
  saveWcaRound();
  $('wca-score').close();
  paintScramble();
  if (hasUnsavedRecords) notifySave('기록을 저장했어요.');
  if (wcaRound.index === roundSize && wcaRecords().length === roundSize) showRoundResults(wcaRecords());
});
$('show-more').addEventListener('click', () => {
  historyLimit += historyChunk;
  renderHistory();
});
$('history-select').addEventListener('click', () => {
  historySelection = historySelection ? null : new Set();
  renderHistory();
});
$('history-select-all').addEventListener('click', () => {
  if (!historySelection) return;
  const matching = filteredRecords(historyMode.value);
  historySelection = historySelection.size === matching.length
    ? new Set() : new Set(matching.map((record) => record.id));
  renderHistory();
});
$('history').addEventListener('change', (event) => {
  const checkbox = event.target;
  if (!historySelection || checkbox.type !== 'checkbox') return;
  if (checkbox.checked) historySelection.add(checkbox.value);
  else historySelection.delete(checkbox.value);
  syncHistorySelection();
});
$('history-bulk-delete').addEventListener('click', () => {
  if (!historySelection?.size) return;
  $('history-delete-title').textContent = `기록 ${historySelection.size}개를 삭제할까요?`;
  $('history-delete-dialog').showModal();
});
$('history-delete-form').addEventListener('submit', (event) => {
  if (event.submitter?.value !== 'delete') return;
  event.preventDefault();
  const selection = historySelection;
  historySelection = null;
  $('history-delete-dialog').close();
  if (!selection?.size) return;
  deleteRecords(selection);
  if (!$('history-toolbar').hidden) $('history-select').focus();
});
const goalInput = $('training-goal');
goalInput.value = (goal / 100).toFixed(2);
$('training-goal-form').addEventListener('submit', (event) => {
  event.preventDefault();
  if (!goalInput.checkValidity()) return;
  goal = Math.round(goalInput.valueAsNumber * 100);
  try { localStorage.setItem(goalKey, String(goal)); } catch { /* The current setting still works. */ }
  renderTraining(filteredRecords(statsMode.value));
});
$('stats-tabs').addEventListener('click', (event) => {
  if (statsTabs.includes(event.target)) selectStatsTab(event.target);
});
$('stats-tabs').addEventListener('keydown', (event) => {
  const index = statsTabs.indexOf(event.target);
  if (index < 0) return;
  const destinations = {
    ArrowLeft: (index + statsTabs.length - 1) % statsTabs.length,
    ArrowRight: (index + 1) % statsTabs.length,
    Home: 0,
    End: statsTabs.length - 1,
  };
  if (!Object.hasOwn(destinations, event.key)) return;
  event.preventDefault();
  const tab = statsTabs[destinations[event.key]];
  selectStatsTab(tab);
  tab.focus();
});
$('chart-series').addEventListener('click', (event) => {
  const selected = event.target.closest('button[data-series]');
  if (!selected || selected.getAttribute('aria-pressed') === 'true') return;
  $('chart-series').querySelector('[aria-pressed="true"]').setAttribute('aria-pressed', 'false');
  selected.setAttribute('aria-pressed', 'true');
  paintChart();
});
new ResizeObserver(paintChart).observe($('chart-wrap'));
window.addEventListener('hashchange', navigate);
window.addEventListener('storage', (event) => {
  if (event.key !== storageKey || hasUnsavedRecords) return;
  records = readRecords() ?? [];
  renderRecords();
  if ($('record-dialog').open) renderRecordDetail();
});

function renderRecordDetail() {
  const record = records.find((item) => item.id === detailId);
  if (!record) {
    $('record-dialog').close();
    return;
  }
  const automatic = record.inspection === 'dnf' ? ' · 인스펙션 DNF'
    : record.inspection === 'plus2' ? ' · 인스펙션 +2초' : '';
  const inspection = Number.isFinite(record.inspectionMs) ? ` · 인스펙션 ${(record.inspectionMs / 1000).toFixed(2)}초` : '';
  $('detail-time').textContent = formatTime(resultOf(record));
  $('detail-meta').textContent = `${modes[record.mode].label} · ${dateFormat.format(new Date(record.date))}${automatic}${inspection}`;
  $('detail-scramble').textContent = record.scramble;
  const note = [automaticReasons[record.wcaReason], record.wcaNote].filter(Boolean).join(' · ');
  $('detail-wca-note').textContent = note;
  $('detail-wca-note').hidden = !note;
  const manual = record.manualSeconds ?? 0;
  const confirmed = record.mode === 'wca';
  $('penalty-total').textContent = manual ? `+${manual}초` : '0초';
  $('penalty-minus').disabled = !manual || confirmed || record.inspection === 'dnf';
  $('penalty-plus').disabled = confirmed || record.inspection === 'dnf';
  $('penalty-dnf').disabled = confirmed || record.inspection === 'dnf';
  $('penalty-dnf').setAttribute('aria-pressed', String(record.penalty === 'dnf'));
  $('delete-record').textContent = deleting ? '삭제 확인' : '기록 삭제';
  $('cancel-delete').hidden = !deleting;
}

function openRecord(id) {
  detailId = id;
  deleting = false;
  renderRecordDetail();
  $('record-dialog').showModal();
}

function editJudgement(change) {
  updateRecords((latest) => latest.map((record) => record.id === detailId ? { ...record, ...change(record) } : record));
  deleting = false;
  renderRecordDetail();
  notifySave('기록 판정을 변경했어요.');
}
$('penalty-minus').addEventListener('click', () => editJudgement((record) => ({ manualSeconds: Math.max(0, (record.manualSeconds ?? 0) - 2) })));
$('penalty-plus').addEventListener('click', () => editJudgement((record) => ({ manualSeconds: (record.manualSeconds ?? 0) + 2 })));
$('penalty-dnf').addEventListener('click', () => editJudgement((record) => ({ penalty: record.penalty === 'dnf' ? 'ok' : 'dnf' })));
$('delete-record').addEventListener('click', () => {
  if (!deleting) {
    deleting = true;
    renderRecordDetail();
    return;
  }
  $('record-dialog').close();
  deleteRecords(new Set([detailId]));
});
$('cancel-delete').addEventListener('click', () => {
  deleting = false;
  renderRecordDetail();
});

const standalone = window.matchMedia('(display-mode: standalone)');
if (standalone.matches || navigator.standalone) $('install').hidden = true;
window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  installPrompt = event;
});
window.addEventListener('appinstalled', () => {
  installPrompt = null;
  $('install').hidden = true;
});
$('install').addEventListener('click', async () => {
  if (installPrompt) {
    const prompt = installPrompt;
    installPrompt = null;
    try {
      await prompt.prompt();
      return;
    } catch { /* The browser's manual installation route is still available. */ }
  }
  $('install-dialog').showModal();
});

if (wcaRound && JSON.stringify(wcaRound) !== savedWcaRound) saveWcaRound();
navigate();
nextScramble();
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
