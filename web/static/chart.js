const PAD = { left: 46, right: 8, top: 8, bottom: 20 };
const hovered = new WeakMap();

function nice(low, high) {
  const step = 10 ** Math.floor(Math.log10((high - low) / 2));
  const size = [1, 2, 5, 10].map((it) => it * step).find((it) => (high - low) / it <= 3);
  const ticks = [];
  for (let at = Math.ceil(low / size) * size; at <= high + size * 1e-6; at += size) ticks.push(Math.abs(at) < size * 1e-6 ? 0 : at);
  return ticks;
}

const text = (value) => String(Number(value.toPrecision(3)));

export function drawChart(canvas, rows, column) {
  if (!hovered.has(canvas)) {
    hovered.set(canvas, null);
    canvas.addEventListener("pointermove", (event) => { hovered.set(canvas, event.offsetX); drawChart(canvas, canvas.rows, column); });
    canvas.addEventListener("pointerleave", () => { hovered.set(canvas, null); drawChart(canvas, canvas.rows, column); });
  }
  canvas.rows = rows;
  const [width, height, ratio] = [canvas.clientWidth, canvas.clientHeight, devicePixelRatio];
  if (canvas.width !== Math.round(width * ratio)) canvas.width = Math.round(width * ratio);
  if (canvas.height !== Math.round(height * ratio)) canvas.height = Math.round(height * ratio);
  const pen = canvas.getContext("2d");
  pen.setTransform(ratio, 0, 0, ratio, 0, 0);
  pen.clearRect(0, 0, width, height);
  if (rows.length < 3) return;
  const style = getComputedStyle(document.documentElement);
  const shown = rows.slice(Math.floor(rows.length * 0.15));
  const values = shown.map((it) => it[column]);
  let [low, high] = [Math.min(...values), Math.max(...values)];
  const room = Math.max((high - low) * 0.1, Math.abs(high) * 0.02, 1e-3);
  [low, high] = [low - room, high + room];
  const [from, to] = [shown[0][0], shown[shown.length - 1][0]];
  const x = (at) => PAD.left + ((at - from) / (to - from || 1)) * (width - PAD.left - PAD.right);
  const y = (at) => height - PAD.bottom - ((at - low) / (high - low)) * (height - PAD.top - PAD.bottom);
  pen.font = "11px 'Segoe UI', system-ui, sans-serif";
  pen.fillStyle = style.getPropertyValue("--soft");
  pen.strokeStyle = style.getPropertyValue("--line");
  pen.lineWidth = 1;
  pen.textAlign = "right";
  pen.textBaseline = "middle";
  for (const tick of nice(low, high)) {
    pen.beginPath();
    pen.moveTo(PAD.left, y(tick));
    pen.lineTo(width - PAD.right, y(tick));
    pen.stroke();
    pen.fillText(text(tick), PAD.left - 6, y(tick));
  }
  pen.textBaseline = "bottom";
  pen.fillText(`${text(to)} s`, width - PAD.right, height);
  pen.textAlign = "left";
  pen.fillText(`${text(from)} s`, PAD.left, height);
  pen.strokeStyle = style.getPropertyValue("--series");
  pen.lineWidth = 2;
  pen.lineJoin = "round";
  pen.beginPath();
  shown.forEach((it, index) => (index ? pen.lineTo(x(it[0]), y(it[column])) : pen.moveTo(x(it[0]), y(it[column]))));
  pen.stroke();
  const at = hovered.get(canvas);
  if (at === null || at < PAD.left) return;
  const near = shown.reduce((best, it) => (Math.abs(x(it[0]) - at) < Math.abs(x(best[0]) - at) ? it : best));
  pen.strokeStyle = style.getPropertyValue("--soft");
  pen.lineWidth = 1;
  pen.beginPath();
  pen.moveTo(x(near[0]), PAD.top);
  pen.lineTo(x(near[0]), height - PAD.bottom);
  pen.stroke();
  const label = `${text(near[column])} at ${text(near[0])} s`;
  const size = pen.measureText(label).width + 10;
  const left = Math.min(Math.max(x(near[0]) - size / 2, PAD.left), width - size);
  pen.fillStyle = style.getPropertyValue("--ink");
  pen.fillRect(left, 0, size, 18);
  pen.fillStyle = "#fff";
  pen.textBaseline = "middle";
  pen.fillText(label, left + 5, 9);
}
