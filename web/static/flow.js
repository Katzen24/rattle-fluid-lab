const RISING = [[13, 22, 48], [22, 48, 98], [24, 86, 140], [25, 125, 158], [45, 163, 157], [104, 197, 143], [176, 222, 130], [238, 234, 137], [255, 250, 214]];
const SPLIT = [[16, 60, 120], [38, 108, 176], [103, 160, 208], [180, 208, 230], [246, 246, 244], [246, 200, 176], [228, 138, 108], [192, 70, 62], [122, 22, 40]];
const TRACERS = 900;
const CROSSING = 7;

const table = (anchors) => {
  const out = new Uint32Array(256);
  for (let shade = 0; shade < 256; shade++) {
    const place = (shade / 255) * 8;
    const index = Math.min(7, Math.floor(place));
    const [r, g, b] = anchors[index].map((it, at) => Math.round(it + (place - index) * (anchors[index + 1][at] - it)));
    out[shade] = (255 << 24) | (b << 16) | (g << 8) | r;
  }
  return out;
};
const TABLES = { speed: table(RISING), vorticity: table(SPLIT), pressure: table(SPLIT) };
const UNITS = { speed: "m/s", vorticity: "1/s", pressure: "Pa" };

export class FlowView {
  constructor(canvas, over, probe, events) {
    Object.assign(this, { canvas, over, probe, events, view: "speed", paused: false, head: null });
    this.tracers = !matchMedia("(prefers-reduced-motion: reduce)").matches;
    document.getElementById("tracers").checked = this.tracers;
    this.small = document.createElement("canvas");
    this.particles = Array.from({ length: TRACERS }, () => ({ x: Math.random(), y: Math.random(), age: Math.random() * 6, trail: [] }));
    this.stroke = null;
    this.grab = null;
    this.before = performance.now();
    over.addEventListener("pointerdown", (event) => this.press(event));
    over.addEventListener("pointermove", (event) => this.move(event));
    over.addEventListener("pointerup", () => this.release());
    over.addEventListener("pointercancel", () => this.release());
    over.addEventListener("pointerleave", () => { this.probe.hidden = true; });
    requestAnimationFrame((now) => this.tick(now));
  }

  show(head, data) {
    const count = head.columns * head.rows;
    this.head = head;
    this.u = data.subarray(0, count);
    this.v = data.subarray(count, 2 * count);
    this.p = data.subarray(2 * count, 3 * count);
    this.over.parentElement.style.aspectRatio = `${head.columns} / ${head.rows}`;
    this.paint();
  }

  value(cell) {
    const { u_scale: us, v_scale: vs, p_scale: ps, columns, rows, spacing } = this.head;
    if (this.view === "speed") return Math.hypot(this.u[cell] * us, this.v[cell] * vs);
    if (this.view === "pressure") return this.p[cell] * ps;
    const column = cell % columns;
    if (column === 0 || column === columns - 1 || cell < columns || cell >= columns * (rows - 1)) return 0;
    return ((this.v[cell + 1] - this.v[cell - 1]) * vs - (this.u[cell + columns] - this.u[cell - columns]) * us) / (2 * spacing);
  }

  paint() {
    if (!this.head) return;
    const { columns, rows, speed, reference_length: reference } = this.head;
    const values = new Float32Array(columns * rows);
    for (let cell = 0; cell < values.length; cell++) values[cell] = this.value(cell);
    let [low, high] = [0, 0];
    if (this.view === "speed") {
      for (const it of values) high = Math.max(high, it);
      high = Math.max(high, speed * 0.05);
    } else if (this.view === "vorticity") {
      high = (4 * speed) / reference;
      low = -high;
    } else {
      const sizes = values.filter((_, index) => index % 7 === 0).map(Math.abs).sort();
      high = sizes[Math.floor((sizes.length - 1) * 0.995)] || 1e-12;
      low = -high;
    }
    this.range = { low, high, unit: UNITS[this.view] };
    if (this.small.width !== columns || this.small.height !== rows) {
      this.small.width = columns;
      this.small.height = rows;
    }
    const pen = this.small.getContext("2d");
    const image = pen.createImageData(columns, rows);
    const pixels = new Uint32Array(image.data.buffer);
    const colours = TABLES[this.view];
    for (let row = 0; row < rows; row++) {
      const target = (rows - 1 - row) * columns;
      for (let column = 0; column < columns; column++) {
        const place = (values[row * columns + column] - low) / (high - low);
        pixels[target + column] = colours[Math.max(0, Math.min(255, Math.round(place * 255)))];
      }
    }
    pen.putImageData(image, 0, 0);
    this.fit(this.canvas);
    const wide = this.canvas.getContext("2d");
    wide.imageSmoothingQuality = "high";
    wide.drawImage(this.small, 0, 0, this.canvas.width, this.canvas.height);
  }

  legend(canvas) {
    const pen = canvas.getContext("2d");
    const image = pen.createImageData(canvas.width, canvas.height);
    const pixels = new Uint32Array(image.data.buffer);
    pixels.forEach((_, index) => { pixels[index] = TABLES[this.view][Math.floor(((index % canvas.width) / canvas.width) * 256)]; });
    pen.putImageData(image, 0, 0);
    return this.range;
  }

  fit(canvas) {
    const [width, height] = [Math.round(canvas.clientWidth * devicePixelRatio), Math.round(canvas.clientHeight * devicePixelRatio)];
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
  }

  size() {
    return [this.head.columns * this.head.spacing, this.head.rows * this.head.spacing];
  }

  speedAt(x, y) {
    const { columns, rows, u_scale: us, v_scale: vs } = this.head;
    const column = Math.max(0, Math.min(columns - 1.001, x * columns - 0.5));
    const row = Math.max(0, Math.min(rows - 1.001, y * rows - 0.5));
    const cell = Math.floor(row) * columns + Math.floor(column);
    const [a, b] = [column % 1, row % 1];
    const mix = (data) => (1 - b) * ((1 - a) * data[cell] + a * data[cell + 1]) + b * ((1 - a) * data[cell + columns] + a * data[cell + columns + 1]);
    return [mix(this.u) * us, mix(this.v) * vs];
  }

  tick(now) {
    const step = Math.min(0.05, (now - this.before) / 1000);
    this.before = now;
    if (this.head) {
      this.fit(this.over);
      const pen = this.over.getContext("2d");
      pen.clearRect(0, 0, this.over.width, this.over.height);
      if (this.tracers) this.trace(pen, this.paused ? 0 : step);
      this.bodies(pen);
      if (this.stroke) this.sketch(pen);
    }
    requestAnimationFrame((next) => this.tick(next));
  }

  trace(pen, step) {
    const [width, height] = [this.over.width, this.over.height];
    const [long, tall] = this.size();
    const pace = long / CROSSING / this.head.speed;
    pen.strokeStyle = this.view === "speed" ? "rgb(255 255 255 / 0.5)" : "rgb(20 30 44 / 0.42)";
    pen.lineWidth = 1.1 * devicePixelRatio;
    pen.beginPath();
    for (const it of this.particles) {
      if (step > 0) {
        const [u, v] = this.speedAt(it.x, it.y);
        it.age += step;
        const stuck = Math.hypot(u, v) < 0.002 * this.head.speed;
        if (it.x > 1 || it.x < 0 || it.y > 1 || it.y < 0 || it.age > 6 || stuck) {
          Object.assign(it, { x: Math.random(), y: Math.random(), age: Math.random() * 3, trail: [] });
        } else {
          it.trail.push(it.x, it.y);
          if (it.trail.length > 24) it.trail.splice(0, 2);
          it.x += (u * pace * step) / long;
          it.y += (v * pace * step) / tall;
        }
      }
      for (let index = 0; index < it.trail.length; index += 2) {
        const [x, y] = [it.trail[index] * width, (1 - it.trail[index + 1]) * height];
        if (index === 0) pen.moveTo(x, y); else pen.lineTo(x, y);
      }
    }
    pen.stroke();
  }

  bodies(pen) {
    const [long, tall] = this.size();
    const [width, height] = [this.over.width, this.over.height];
    const [dx, dy] = this.grab ? [this.grab.dx, this.grab.dy] : [0, 0];
    for (const [number, outline] of this.head.outlines.entries()) {
      pen.beginPath();
      outline.forEach(([x, y], index) => {
        const move = number === 0 ? [dx, dy] : [0, 0];
        const at = [((x + move[0]) / long) * width, (1 - (y + move[1]) / tall) * height];
        if (index) pen.lineTo(...at); else pen.moveTo(...at);
      });
      pen.closePath();
      pen.fillStyle = "#3a404a";
      pen.fill();
      pen.strokeStyle = "#f4f7f9";
      pen.lineWidth = 1.5 * devicePixelRatio;
      pen.stroke();
    }
  }

  sketch(pen) {
    const [long, tall] = this.size();
    pen.beginPath();
    this.stroke.forEach(([x, y], index) => {
      const at = [(x / long) * this.over.width, (1 - y / tall) * this.over.height];
      if (index) pen.lineTo(...at); else pen.moveTo(...at);
    });
    pen.strokeStyle = "#ffffff";
    pen.lineWidth = 3 * devicePixelRatio;
    pen.stroke();
  }

  place(event) {
    const [long, tall] = this.size();
    return [(event.offsetX / this.over.clientWidth) * long, (1 - event.offsetY / this.over.clientHeight) * tall];
  }

  middle(outline) {
    const xs = outline.map((it) => it[0]);
    const ys = outline.map((it) => it[1]);
    return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  }

  toggleDrawing() {
    this.drawing = !this.drawing;
    this.over.classList.toggle("drawing", this.drawing);
    return this.drawing;
  }

  press(event) {
    if (!this.head) return;
    this.over.setPointerCapture(event.pointerId);
    const at = this.place(event);
    if (this.drawing) {
      this.stroke = [at];
      return;
    }
    if (!this.events.movable()) return;
    const [left, right, bottom, top] = this.middle(this.head.outlines[0]);
    const near = 6 * this.head.spacing;
    if (at[0] > left - near && at[0] < right + near && at[1] > bottom - near && at[1] < top + near) {
      this.grab = { from: at, box: [left, right, bottom, top], dx: 0, dy: 0 };
    }
  }

  move(event) {
    if (!this.head) return;
    const at = this.place(event);
    if (this.stroke) {
      const last = this.stroke[this.stroke.length - 1];
      if (Math.hypot(at[0] - last[0], at[1] - last[1]) > 0.5 * this.head.spacing) this.stroke.push(at);
      return;
    }
    if (this.grab) {
      const [left, right, bottom, top] = this.grab.box;
      const [long, tall] = this.size();
      const edge = 6 * this.head.spacing;
      this.grab.dx = Math.max(edge - left, Math.min(long - edge - right, at[0] - this.grab.from[0]));
      this.grab.dy = Math.max(edge - bottom, Math.min(tall - edge - top, at[1] - this.grab.from[1]));
      return;
    }
    const [x, y] = [event.offsetX / this.over.clientWidth, 1 - event.offsetY / this.over.clientHeight];
    const [u, v] = this.speedAt(x, y);
    const cell = Math.floor(Math.min(0.9999, Math.max(0, y)) * this.head.rows) * this.head.columns + Math.floor(Math.min(0.9999, Math.max(0, x)) * this.head.columns);
    this.probe.textContent = `${Number(Math.hypot(u, v).toPrecision(3))} m/s\n${Number((this.p[cell] * this.head.p_scale).toPrecision(3))} Pa`;
    this.probe.hidden = false;
    this.probe.style.left = `${Math.min(event.offsetX + 14, this.over.clientWidth - 110)}px`;
    this.probe.style.top = `${Math.min(event.offsetY + 14, this.over.clientHeight - 44)}px`;
  }

  release() {
    if (this.grab) {
      const { box: [left, right, bottom, top], dx, dy } = this.grab;
      this.head.outlines[0] = this.head.outlines[0].map(([x, y]) => [x + dx, y + dy]);
      this.grab = null;
      if (dx || dy) this.events.moved([(left + right) / 2 + dx, (bottom + top) / 2 + dy]);
    }
    if (this.stroke) {
      const points = this.stroke;
      this.stroke = null;
      const [left, right, bottom, top] = points.length > 5 ? this.middle(points) : [0, 0, 0, 0];
      if (Math.min(right - left, top - bottom) < 5 * this.head.spacing) return;
      this.toggleDrawing();
      const skip = Math.max(1, Math.ceil(points.length / 150));
      this.events.drawn(points.filter((_, index) => index % skip === 0), [(left + right) / 2, (bottom + top) / 2]);
    }
  }
}
