export function drawChart(canvas, empty, times, averages, startIndex, shown = 'both') {
  const series = [
    { key: 'records', label: '개별 기록', values: times, color: '--stats-chart-record', width: shown === 'both' ? 1.45 : 2.5 },
    { key: 'average', label: '이동 Ao5', values: averages, color: '--stats-chart-average', width: 2.9 },
  ].filter(({ key }) => shown === 'both' || shown === key);
  const hasData = series.some(({ values }) => values.some(Number.isFinite));
  empty.hidden = hasData;
  canvas.hidden = !hasData;
  if (!hasData) {
    empty.textContent = !times.length ? '완주 기록이 없습니다.'
      : shown === 'average' ? '이 범위에 계산된 이동 Ao5가 없습니다.' : '이 범위에 완주 기록이 없습니다.';
    return;
  }

  const context = canvas.getContext('2d');
  if (!context) return;
  const { width, height } = canvas.getBoundingClientRect();
  if (!width || !height) return;
  const scale = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  context.scale(scale, scale);
  const valid = [...times, ...averages].filter(Number.isFinite);
  const min = valid.reduce((bound, time) => Math.min(bound, time), Infinity) / 100;
  const max = valid.reduce((bound, time) => Math.max(bound, time), -Infinity) / 100;
  const padding = Math.max((max - min) * .12, .55);
  const paddedLow = Math.max(0, min - padding);
  const paddedHigh = max + padding;
  const rawStep = (paddedHigh - paddedLow) / 4;
  const exponent = Math.floor(Math.log10(rawStep));
  const magnitude = 10 ** exponent;
  const multiple = [1, 2, 2.5, 5, 10].find((unit) => unit * magnitude >= rawStep);
  const step = multiple * magnitude;
  const firstTick = Math.floor(paddedLow / step);
  const lastTick = Math.ceil(paddedHigh / step);
  const low = firstTick * step;
  const high = lastTick * step;
  const decimals = Math.max(0, (multiple === 2.5 ? 1 : 0) - exponent);
  const gridValues = Array.from({ length: lastTick - firstTick + 1 }, (_, row) => (firstTick + row) * step);
  const gridLabels = gridValues.map((value) => value.toFixed(decimals));
  context.font = '400 14px system-ui, sans-serif';
  const left = Math.ceil(Math.max(...gridLabels.map((label) => context.measureText(label).width))) + 21;
  const lastRecordLabel = String(startIndex + times.length);
  const right = width - Math.max(19, Math.ceil(context.measureText(lastRecordLabel).width / 2) + 9);
  const top = 14;
  const bottom = height - 34;
  const x = (index) => times.length === 1 ? (left + right) / 2 : left + index / (times.length - 1) * (right - left);
  const y = (seconds) => bottom - (seconds - low) / (high - low) * (bottom - top);
  const isolatedHalfWidth = Math.min(4, (right - left) / Math.max(1, times.length - 1) / 3);
  const palette = getComputedStyle(canvas);
  const gridColor = palette.getPropertyValue('--stats-grid').trim();
  const labelColor = palette.getPropertyValue('--stats-label').trim();
  context.textAlign = 'right';
  context.textBaseline = 'middle';
  gridValues.forEach((value, index) => {
    const lineY = y(value);
    context.strokeStyle = gridColor;
    context.beginPath();
    context.moveTo(left, lineY);
    context.lineTo(right, lineY);
    context.stroke();
    context.fillStyle = labelColor;
    context.fillText(gridLabels[index], left - 8, lineY);
  });

  context.textAlign = 'center';
  const labelCount = Math.min(width < 420 ? 4 : 6, times.length);
  for (let label = 0; label < labelCount; label += 1) {
    const index = labelCount === 1 ? 0 : Math.round(label * (times.length - 1) / (labelCount - 1));
    context.fillText(String(startIndex + index + 1), x(index), bottom + 19);
  }
  context.lineJoin = 'round';
  series.forEach(({ values, color, width }) => plot(values, palette.getPropertyValue(color).trim(), width));
  const labels = series.map(({ label }) => label).join('과 ');
  canvas.setAttribute('aria-label', `${startIndex + 1}~${startIndex + times.length}번째 연습 기록 그래프. ${labels}, 단위 초.`);

  function plot(values, color, lineWidth) {
    context.strokeStyle = color;
    context.lineWidth = lineWidth;
    context.beginPath();
    let connected = false;
    values.forEach((time, index) => {
      if (!Number.isFinite(time)) {
        connected = false;
        return;
      }
      const plotX = x(index);
      const plotY = y(time / 100);
      if (connected) {
        context.lineTo(plotX, plotY);
      } else if (Number.isFinite(values[index + 1])) {
        context.moveTo(plotX, plotY);
      } else {
        const dashStart = Math.max(left, Math.min(plotX - isolatedHalfWidth, right - 2 * isolatedHalfWidth));
        context.moveTo(dashStart, plotY);
        context.lineTo(dashStart + 2 * isolatedHalfWidth, plotY);
      }
      connected = true;
    });
    context.stroke();
  }
}
