export function drawChart(canvas, empty, times, averages, startIndex) {
  const valid = [...times, ...averages].filter(Number.isFinite);
  empty.hidden = valid.length > 0;
  canvas.hidden = !valid.length;
  if (!valid.length) {
    empty.textContent = times.length ? '이 범위에 완주 기록이 없습니다.' : '완주 기록이 없습니다.';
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
  const min = valid.reduce((bound, time) => Math.min(bound, time), Infinity) / 100;
  const max = valid.reduce((bound, time) => Math.max(bound, time), -Infinity) / 100;
  const padding = Math.max((max - min) * .12, .55);
  const low = Math.max(0, min - padding);
  const high = max + padding;
  const gridRows = 4;
  const gridValues = Array.from({ length: gridRows + 1 }, (_, row) => low + (high - low) * row / gridRows);
  const gridLabels = gridValues.map((value) => `${value.toFixed(high > 100 ? 0 : 1)}초`);
  context.font = '600 13px system-ui, sans-serif';
  const left = Math.ceil(Math.max(...gridLabels.map((label) => context.measureText(label).width))) + 12;
  const lastRecordLabel = String(startIndex + times.length);
  const right = width - Math.max(16, Math.ceil(context.measureText(lastRecordLabel).width / 2) + 6);
  const top = 19;
  const bottom = height - 36;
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
  plot(times, palette.getPropertyValue('--stats-chart-record').trim(), 2.4);
  plot(averages, palette.getPropertyValue('--stats-chart-average').trim(), 2.8);
  canvas.setAttribute('aria-label', `${startIndex + 1}~${startIndex + times.length}번째 연습 기록 그래프. 개별 기록과 이동 Ao5, 단위 초.`);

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
