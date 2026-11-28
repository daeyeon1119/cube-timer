export function drawChart(canvas, empty, times, averages, startIndex) {
  const context = canvas.getContext('2d');
  if (!context) return;
  const { width, height } = canvas.getBoundingClientRect();
  if (!width || !height) return;
  const scale = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  context.scale(scale, scale);
  const valid = [...times, ...averages].filter(Number.isFinite);
  empty.hidden = valid.length > 0;
  if (!valid.length) {
    empty.textContent = times.length ? '이 범위에 완주 기록이 없습니다.' : '완주 기록이 없습니다.';
    canvas.setAttribute('aria-label', empty.textContent);
    return;
  }

  const min = valid.reduce((bound, time) => Math.min(bound, time), Infinity) / 100;
  const max = valid.reduce((bound, time) => Math.max(bound, time), -Infinity) / 100;
  const padding = Math.max((max - min) * .12, .55);
  const low = Math.max(0, min - padding);
  const high = max + padding;
  const left = high > 999 ? 58 : 45;
  const right = width - 17;
  const top = 13;
  const bottom = height - 30;
  const x = (index) => times.length === 1 ? (left + right) / 2 : left + index / (times.length - 1) * (right - left);
  const y = (seconds) => bottom - (seconds - low) / (high - low) * (bottom - top);
  const gridRows = 4;
  const palette = getComputedStyle(canvas);
  const gridColor = palette.getPropertyValue('--line').trim();
  const labelColor = palette.getPropertyValue('--muted').trim();
  context.font = '11px monospace';
  context.textAlign = 'right';
  context.textBaseline = 'middle';
  for (let row = 0; row <= gridRows; row += 1) {
    const value = low + (high - low) * row / gridRows;
    const lineY = y(value);
    context.strokeStyle = gridColor;
    context.beginPath();
    context.moveTo(left, lineY);
    context.lineTo(right, lineY);
    context.stroke();
    context.fillStyle = labelColor;
    context.fillText(`${value.toFixed(high > 100 ? 0 : 1)}s`, left - 7, lineY);
  }

  context.textAlign = 'center';
  const labelCount = Math.min(width < 420 ? 4 : 6, times.length);
  for (let label = 0; label < labelCount; label += 1) {
    const index = labelCount === 1 ? 0 : Math.round(label * (times.length - 1) / (labelCount - 1));
    context.fillText(String(startIndex + index + 1), x(index), bottom + 17);
  }
  plot(times, palette.getPropertyValue('--accent').trim(), 2);
  plot(averages, palette.getPropertyValue('--chart-average').trim(), 2);
  canvas.setAttribute('aria-label', `${startIndex + 1}~${startIndex + times.length}번째 연습 기록 그래프. 싱글과 이동 Ao5, 단위 초.`);

  function plot(values, color, lineWidth) {
    context.strokeStyle = color;
    context.fillStyle = color;
    context.lineWidth = lineWidth;
    context.beginPath();
    let connected = false;
    values.forEach((time, index) => {
      if (!Number.isFinite(time)) {
        connected = false;
        return;
      }
      if (connected) context.lineTo(x(index), y(time / 100));
      else context.moveTo(x(index), y(time / 100));
      connected = true;
    });
    context.stroke();
    const pointSize = 2.8;
    values.forEach((time, index) => {
      if (!Number.isFinite(time)) return;
      const isolated = !Number.isFinite(values[index - 1]) && !Number.isFinite(values[index + 1]);
      if (values.length > 50 && !isolated) return;
      context.beginPath();
      context.arc(x(index), y(time / 100), pointSize, 0, Math.PI * 2);
      context.fill();
    });
  }
}
