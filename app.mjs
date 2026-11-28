import { currentRound, formatTime, inspectionPenalty, modes, penaltySeconds, resultOf, solveLimit, summarize, trimmedAverage } from './model.mjs';
import { drawChart } from './chart.mjs';

const $ = (id) => document.getElementById(id);
const modeButtons = [...document.querySelectorAll('[data-mode]')];
const nav = [...document.querySelectorAll('[data-page]')];
const storageKey = 'cube-timer.records.v1';
const modeKey = 'cube-timer.mode.v1';
const holdMilliseconds = 350;
const dateFormat = new Intl.DateTimeFormat('ko-KR', {
  month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
});
const historyChunk = 30;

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
let hasUnsavedRecords = false;
const savedMode = readStorage(modeKey);
let mode = Object.hasOwn(modes, savedMode) ? savedMode : 'practice';
let page = 'timer';
let historyLimit = historyChunk;
let detailId = null;
let deleting = false;
let stats;
let toastTimeout;
let installPrompt;

const surface = $('timer-surface');
const displayWhole = document.createTextNode('0');
const displayDecimal = $('time').querySelector('.decimal');
$('time').firstChild.replaceWith(displayWhole);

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

for (const id of ['history-mode', 'stats-mode']) {
  $(id).append(new Option('전체 모드', 'all'));
  Object.entries(modes).forEach(([key, config]) => $(id).append(new Option(config.label, key)));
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

function emptyState(title, message, symbol = '◴') {
  const node = element('div', 'empty');
  const mark = element('span', 'empty-symbol', symbol);
  mark.setAttribute('aria-hidden', 'true');
  node.append(mark, element('strong', '', title), element('p', '', message));
  return node;
}

function timeNode(record) {
  const value = resultOf(record);
  const extra = penaltySeconds(record);
  const text = formatTime(value) + (Number.isFinite(value) && extra > 0 ? '+' : '');
  const node = element('span', 'record-time', text);
  node.dataset.penalized = String(extra > 0);
  node.dataset.dnf = String(value === Infinity);
  return node;
}

function metrics(container, values) {
  const cards = values.map(([label, value]) => {
    const card = element('div', 'card metric');
    card.append(element('p', 'metric-label', label), element('p', 'metric-value', value));
    return card;
  });
  container.replaceChildren(...cards);
}

function renderTimerRecords() {
  const recent = $('recent');
  if (!records.length) {
    recent.replaceChildren(emptyState('아직 기록이 없어요', '첫 연습을 마치면 여기에 기록이 표시돼요.'));
  } else {
    const list = element('ol', 'recent-list');
    records.slice(-6).reverse().forEach((record, index) => {
      const item = element('li');
      const button = element('button', 'record-button');
      button.type = 'button';
      button.dataset.record = record.id;
      button.append(element('span', 'record-title', `#${records.length - index} · ${modes[record.mode].label}`), timeNode(record));
      item.append(button);
      list.append(item);
    });
    recent.replaceChildren(list);
  }
  const data = summarize(records);
  metrics($('overview'), [
    ['최고 싱글', formatTime(data.best)],
    ['최근 Ao5', formatTime(data.latest5)],
    ['최근 Ao12', formatTime(data.latest12)],
    ['전체 시도', `${data.count}회`],
  ]);
  renderRound();
}

function renderRound() {
  const { label, size } = modes[mode];
  const group = size > 0 ? currentRound(records, mode) : [];
  const nextGroup = phase !== 'idle' && group.length >= size;
  const shown = nextGroup ? [] : group;
  $('round-label').textContent = size > 0 ? `${label} · ${shown.length}/${size}` : label;
  $('round-dots').replaceChildren(...Array.from({ length: size }, (_, index) => {
    const value = shown[index] && resultOf(shown[index]);
    return element('i', value === Infinity ? 'failed' : index < shown.length ? 'done' : '');
  }));
  if (!size) {
    $('round-result').textContent = '횟수 제한 없음';
  } else if (shown.length === size) {
    const values = shown.map(resultOf);
    $('round-result').textContent = `세트 완료 · ${formatTime(size === 1 ? values[0] : trimmedAverage(values))}`;
  } else {
    $('round-result').textContent = `${size - shown.length}회 남음`;
  }
}

function renderHistory() {
  const visible = filteredRecords($('history-mode').value);
  const history = $('history');
  $('history-count').textContent = `전체 ${visible.length}회`;
  $('show-more').hidden = historyLimit >= visible.length;
  if (!visible.length) {
    history.replaceChildren(emptyState('표시할 기록이 없어요', '타이머에서 연습을 마치면 기록이 자동으로 저장돼요.'));
    return;
  }
  const table = element('table', 'history-table');
  table.setAttribute('aria-label', '저장된 연습 기록');
  const head = table.createTHead().insertRow();
  ['#', '시간', '모드', '연습 일시', '상세'].forEach((title) => {
    const column = element('th', '', title);
    column.scope = 'col';
    head.append(column);
  });
  const body = table.createTBody();
  visible.slice(-historyLimit).reverse().forEach((record, index) => {
    const row = body.insertRow();
    row.insertCell().textContent = visible.length - index;
    row.insertCell().append(timeNode(record));
    row.insertCell().textContent = modes[record.mode].label;
    row.insertCell().textContent = dateFormat.format(new Date(record.date));
    const button = element('button', 'button button-quiet table-detail', '보기');
    button.type = 'button';
    button.dataset.record = record.id;
    button.setAttribute('aria-label', `${visible.length - index}번째 기록 보기`);
    row.insertCell().append(button);
  });
  history.replaceChildren(table);
}

function renderStats() {
  stats = summarize(filteredRecords($('stats-mode').value));
  metrics($('stats-metrics'), [
    ['최고 싱글', formatTime(stats.best)],
    ['완주 평균', formatTime(stats.mean)],
    ['최고 Ao5', formatTime(stats.best5)],
    ['최고 Ao12', formatTime(stats.best12)],
  ]);
  const values = [
    ['중앙값', formatTime(stats.median)],
    ['표준편차', stats.deviation === null ? '—' : `${(stats.deviation / 100).toFixed(2)}초`],
    ['최근 Ao5', formatTime(stats.latest5)],
    ['최근 Ao12', formatTime(stats.latest12)],
    ['완주', `${stats.count - stats.dnf}회`],
    ['DNF', `${stats.dnf}회`],
    ['완주율', stats.count ? `${((1 - stats.dnf / stats.count) * 100).toFixed(1)}%` : '—'],
    ['전체 시도', `${stats.count}회`],
  ];
  $('analysis').replaceChildren(...values.map(([label, value]) => {
    const item = element('div');
    item.append(element('dt', '', label), element('dd', '', value));
    return item;
  }));
  paintChart();
}

function paintChart() {
  if (page !== 'stats' || !stats) return;
  const count = Number($('chart-range').value) || stats.count;
  const start = Math.max(0, stats.count - count);
  drawChart($('chart'), $('chart-empty'), stats.times.slice(start), stats.ao5.slice(start), start);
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
let finishedResult = null;
let scramble = '';
let queuedScramble = '';
let worker;
let requestingScramble = false;
let scrambleError = false;

function syncControls() {
  const active = phase !== 'idle';
  modeButtons.forEach((button) => {
    button.disabled = active;
    button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
  });
  nav.forEach((link) => {
    if (link.dataset.page === page) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
    link.setAttribute('aria-disabled', String(active && link.dataset.page !== 'timer'));
  });
  $('next-scramble').disabled = active;
  $('install').disabled = active;
  surface.setAttribute('aria-disabled', String(!scramble && !active));
}

function paintScramble() {
  const value = $('scramble');
  value.classList.toggle('is-message', !scramble);
  value.textContent = scramble || (scrambleError ? '스크램블 생성에 실패했어요. 새 스크램블을 눌러 다시 시도하세요.' : '스크램블 생성 중…');
  syncControls();
  if (phase === 'idle') paintIdle();
}

function requestScramble() {
  if (requestingScramble || queuedScramble) return;
  try {
    if (!worker) {
      worker = new Worker(new URL('./scramble-worker.js', import.meta.url));
      worker.addEventListener('message', ({ data }) => {
        requestingScramble = false;
        if (data.error) {
          failScramble();
        } else if (!scramble) {
          scramble = data.scramble;
          paintScramble();
          requestScramble();
        } else {
          queuedScramble = data.scramble;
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
  queuedScramble = '';
  paintScramble();
  requestScramble();
}

function timerText(value, unit) {
  const [whole, fraction] = value.split('.');
  if (displayWhole.data !== whole) displayWhole.data = whole;
  const decimal = fraction === undefined ? '' : `.${fraction}`;
  if (displayDecimal.textContent !== decimal) displayDecimal.textContent = decimal;
  $('time').dataset.long = String(value.length > 5);
  if ($('timer-unit').textContent !== unit) $('timer-unit').textContent = unit;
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
  timerText(formatTime(finishedResult ?? 0), 'SECONDS');
  const status = finishedResult === Infinity ? 'DNF' : finishedResult === null ? '대기 중' : '측정 완료';
  timerState(status, scramble ? '눌러서 15초 인스펙션 시작' : '스크램블을 기다리는 중', finishedResult === Infinity ? 'dnf' : '');
}

let audio;
let inspectionClips = [];
let audioCues = [];
function unlockAudio() {
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  if (!AudioContext) return;
  try {
    if (!audio) {
      audio = new AudioContext();
      inspectionClips = [8, 12].map((second) => fetch(`./inspection-${second}.wav`)
        .then((response) => response.arrayBuffer())
        .then((buffer) => audio.decodeAudioData(buffer))
        .catch(() => null));
    }
    audio.resume().catch(() => {});
  } catch {
    audio = null;
  }
}

function scheduleCues(started) {
  inspectionClips.forEach(async (clip, index) => {
    const buffer = await clip;
    if (!buffer || phase !== 'inspection' || started !== inspectionStarted || !audio) return;
    const remaining = (index ? 12000 : 8000) - (performance.now() - started);
    if (remaining <= 0) return;
    const source = audio.createBufferSource();
    source.buffer = buffer;
    source.connect(audio.destination);
    source.start(audio.currentTime + remaining / 1000);
    audioCues.push(source);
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
  const ready = press && now - press.started >= holdMilliseconds;
  timerText(timing === 'plus2' ? '+2' : String(Math.ceil(15 - elapsed / 1000)), 'INSPECTION');
  const status = timing === 'plus2' ? '+2초 · 17초에 DNF' : ready ? '시작 준비' : warning ? `${warning}초 경과` : '인스펙션';
  timerState(status, ready ? '떼면 측정 시작' : '길게 눌렀다가 떼어 측정 시작',
    ready ? 'ready' : timing === 'plus2' ? 'warning' : press ? 'holding' : '');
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
    timerText(formatTime(centiseconds), 'SECONDS');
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
  timerState(timing === 'plus2' ? '측정 중 · +2초' : '측정 중', '눌러서 측정 종료', timing === 'plus2' ? 'warning' : '');
  frame(now);
}

function finishAttempt(centiseconds, inspection, penalty = 'ok') {
  if (phase === 'idle') return;
  cancelAnimationFrame(raf);
  stopCues();
  phase = 'idle';
  press = null;
  const record = {
    id: crypto.randomUUID(),
    mode,
    round: null,
    date: new Date().toISOString(),
    scramble,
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
  finishedResult = resultOf(record);
  nextScramble();
  const detail = inspection === 'dnf' ? '인스펙션 17초 경과 · DNF 저장'
    : finishedResult === Infinity && penalty !== 'dnf' ? '10분 제한 도달 · DNF 저장'
      : `${formatTime(finishedResult)} 기록 저장${inspection === 'plus2' ? ' · 인스펙션 +2초' : ''}`;
  notifySave(detail);
}

function pressDown(input) {
  if (page !== 'timer' || !scramble || press) return;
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

surface.addEventListener('pointerdown', (event) => {
  if (!event.isPrimary || event.button !== 0) return;
  event.preventDefault();
  surface.setPointerCapture(event.pointerId);
  pressDown(event.pointerId);
});
surface.addEventListener('pointerup', (event) => pressUp(event.pointerId));
surface.addEventListener('pointercancel', (event) => {
  if (press?.input === event.pointerId) press = null;
});
surface.addEventListener('contextmenu', (event) => event.preventDefault());
surface.addEventListener('click', (event) => {
  if (event.detail !== 0 || !scramble) return;
  const now = performance.now();
  if (phase === 'idle') startInspection(now);
  else if (phase === 'inspection') startSolve(now);
  else finishAttempt(Math.floor((now - solveStarted) / 10), inspectionTiming);
});

document.addEventListener('keydown', (event) => {
  if (page !== 'timer' || document.querySelector('dialog[open]') || event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.code === 'Escape' && phase !== 'idle') {
    const isRunning = phase === 'running';
    finishAttempt(isRunning ? Math.floor((performance.now() - solveStarted) / 10) : 0,
      isRunning ? inspectionTiming : inspectionPenalty(performance.now() - inspectionStarted), 'dnf');
    return;
  }
  if (event.code !== 'Space' && !(event.code === 'Enter' && event.target === surface)) return;
  const interactive = event.target.closest?.('button, select, input, textarea, a[href], [contenteditable]');
  if (interactive?.matches('input, textarea, select, [contenteditable]')) return;
  event.preventDefault();
  if (!event.repeat) pressDown(event.code);
});
document.addEventListener('keyup', (event) => {
  if (press?.input !== event.code) return;
  event.preventDefault();
  pressUp(event.code);
});
window.addEventListener('blur', () => { press = null; });

function navigate() {
  const requested = location.hash.slice(1);
  const next = ['timer', 'history', 'stats'].includes(requested) ? requested : 'timer';
  if (phase !== 'idle' && next !== 'timer') {
    history.replaceState(null, '', '#timer');
    return;
  }
  page = next;
  for (const name of ['timer', 'history', 'stats']) $(`view-${name}`).hidden = name !== page;
  renderRecords();
  syncControls();
}

document.addEventListener('click', (event) => {
  const link = event.target.closest('a[href^="#"]');
  if (phase !== 'idle' && link && link.getAttribute('href') !== '#timer') {
    event.preventDefault();
    toast('측정을 마친 뒤 다른 탭으로 이동할 수 있어요.');
  }
  const recordButton = event.target.closest('[data-record]');
  if (recordButton && phase === 'idle') openRecord(recordButton.dataset.record);
});

modeButtons.forEach((button) => button.addEventListener('click', () => {
  mode = button.dataset.mode;
  try { localStorage.setItem(modeKey, mode); } catch { /* The current selection still works. */ }
  syncControls();
  renderRound();
}));
$('next-scramble').addEventListener('click', () => {
  finishedResult = null;
  nextScramble();
});
$('history-mode').addEventListener('change', () => {
  historyLimit = historyChunk;
  renderHistory();
});
$('show-more').addEventListener('click', () => {
  historyLimit += historyChunk;
  renderHistory();
});
$('stats-mode').addEventListener('change', renderStats);
$('chart-range').addEventListener('change', paintChart);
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
  $('detail-time').textContent = formatTime(resultOf(record));
  $('detail-meta').textContent = `${modes[record.mode].label} · ${dateFormat.format(new Date(record.date))}${automatic}`;
  $('detail-scramble').textContent = record.scramble;
  const manual = record.manualSeconds ?? 0;
  $('penalty-total').textContent = manual ? `+${manual}초` : '0초';
  $('penalty-minus').disabled = !manual || record.inspection === 'dnf';
  $('penalty-plus').disabled = record.inspection === 'dnf';
  $('penalty-dnf').disabled = record.inspection === 'dnf';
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
  updateRecords((latest) => latest.filter((record) => record.id !== detailId));
  $('record-dialog').close();
  notifySave('기록을 삭제했어요.');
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

navigate();
nextScramble();
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
