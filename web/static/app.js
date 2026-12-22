import { drawChart } from "/static/chart.js";
import { FlowView } from "/static/flow.js";
import { SHAPES, buildScript, sceneSize } from "/static/script.js";

const $ = (id) => document.getElementById(id);
const state = {
  fluid: "water", density: 998.2, viscosity: 1.002, speed: 0.0075,
  shape: "circle", sizes: {}, angle: 0, at: null, points: null, drawnScale: null,
  material: "steel", strength: 250, roughness: 0.045, span: 1, cells: 32,
};
for (const [name, fields] of Object.entries(SHAPES)) {
  state.sizes[name] = Object.fromEntries(fields.map((it) => [it.key, it.value]));
}
let catalog = { fluids: [], materials: [] };
let socket = null;
let paused = false;
let custom = null;
let last = null;
let history = [];
let tag = null;
let timer = 0;
let saveThen = null;

const flow = new FlowView($("flow"), $("over"), $("probe"), {
  moved(at) { state.at = at; custom = null; push(80); },
  drawn(points, centre) {
    state.points = points;
    state.drawnScale = sceneSize(state);
    state.shape = "polygon";
    state.angle = 0;
    state.at = centre;
    drawingText(false);
    fill();
    change();
  },
  movable: () => !custom && Boolean(last?.outlines.length),
});

const brief = (value, digits = 3) => {
  if (value === null || value === undefined || !Number.isFinite(value)) return "–";
  const size = Math.abs(value);
  if (size !== 0 && (size < 0.001 || size >= 1e6)) return value.toExponential(digits - 1).replace("e-", "e−");
  return Number(value.toPrecision(digits)).toLocaleString("en-US", { maximumFractionDigits: 6 });
};
const force = (value) => {
  const size = Math.abs(value);
  if (size < 1e-9) return "0 N/m";
  if (size < 1e-3) return `${brief(value * 1e6)} µN/m`;
  if (size < 1) return `${brief(value * 1e3)} mN/m`;
  return `${brief(value)} N/m`;
};

function send(message) {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

function push(wait = 250, restart = false) {
  clearTimeout(timer);
  timer = setTimeout(() => {
    const script = custom ?? buildScript(state);
    if (document.activeElement !== $("script")) $("script").value = script;
    send({ type: restart ? "restart" : "load", script });
    problem(null);
  }, wait);
}

function change() {
  custom = null;
  push();
}

const sentence = (text) => text[0].toUpperCase() + text.slice(1).replace(/`grid cells=(\d+)`/g, "$1 cells").replaceAll("`", "");

function problem(text) {
  const box = $("problem");
  box.hidden = !text;
  if (!text) return;
  box.querySelector("p").textContent = sentence(text);
  const button = box.querySelector("button");
  const cells = text.match(/`grid cells=(\d+)`/);
  const speed = text.match(/speed of ([\d.e+-]+) m\/s or less/);
  button.hidden = Boolean(custom) || !(cells || speed);
  if (cells && Number(cells[1]) <= 80) {
    button.textContent = `Use ${cells[1]} cells`;
    button.onclick = () => { state.cells = Number(cells[1]); fill(); change(); };
  } else if (speed) {
    const value = Number(Number(speed[1]).toPrecision(2)) * 0.95;
    button.textContent = `Use ${brief(value)} m/s`;
    button.onclick = () => { state.speed = Number(value.toPrecision(3)); fill(); change(); };
  }
}

function fill() {
  for (const key of ["fluid", "density", "viscosity", "speed", "shape", "angle", "material", "strength", "roughness", "span", "cells"]) {
    if (document.activeElement !== $(key) || $(key).tagName === "SELECT") $(key).value = state[key];
  }
  $("speed-slide").value = Math.log10(state.speed);
  $("angle-slide").value = state.angle;
  for (const button of $("quality").children) button.setAttribute("aria-pressed", String(Number(button.dataset.cells) === state.cells));
  const box = $("sizes");
  if (box.dataset.shape !== state.shape) {
    box.dataset.shape = state.shape;
    box.replaceChildren(...SHAPES[state.shape].map((field) => {
      const label = document.createElement("label");
      const unit = document.createElement("span");
      const input = document.createElement("input");
      unit.className = "unit";
      unit.textContent = field.unit ?? "";
      Object.assign(input, { type: field.text ? "text" : "number", value: state.sizes[state.shape][field.key] });
      if (!field.text) input.step = "any";
      input.addEventListener("input", () => {
        const value = field.text ? input.value.trim() : Number(input.value);
        if (field.text ? !/^\d{4}$/.test(value) : !(value > 0)) return;
        state.sizes[state.shape][field.key] = value;
        state.at = null;
        change();
      });
      label.append(`${field.label} `, unit, input);
      return label;
    }));
  }
  $("angle").disabled = $("angle-slide").disabled = state.shape === "circle";
}

function choices(select, items) {
  select.replaceChildren(...items.map((it) => {
    const option = document.createElement("option");
    option.value = it.name;
    option.textContent = it.name[0].toUpperCase() + it.name.slice(1).replace("-", " ");
    option.title = it.note ?? "";
    return option;
  }), Object.assign(document.createElement("option"), { value: "custom", textContent: "Custom" }));
}

function numeric(id, key, after) {
  $(id).addEventListener("input", () => {
    const value = Number($(id).value);
    const zero = key === "angle" || key === "roughness";
    if ($(id).value === "" || !Number.isFinite(value) || (zero ? key === "roughness" && value < 0 : value <= 0)) return;
    state[key] = value;
    after?.();
    fill();
    change();
  });
}

function wire() {
  $("fluid").addEventListener("change", () => {
    state.fluid = $("fluid").value;
    const known = catalog.fluids.find((it) => it.name === state.fluid);
    if (known) Object.assign(state, { density: known.density, viscosity: Number((known.viscosity * 1000).toPrecision(6)) });
    fill();
    change();
  });
  $("material").addEventListener("change", () => {
    state.material = $("material").value;
    const known = catalog.materials.find((it) => it.name === state.material);
    if (known) Object.assign(state, { strength: known.strength_mpa, roughness: known.roughness_mm });
    fill();
    change();
  });
  for (const key of ["density", "viscosity", "speed", "strength", "roughness", "span", "cells", "angle"]) numeric(key, key);
  $("speed-slide").addEventListener("input", () => {
    state.speed = Number((10 ** Number($("speed-slide").value)).toPrecision(3));
    fill();
    change();
  });
  $("angle-slide").addEventListener("input", () => { state.angle = Number($("angle-slide").value); fill(); change(); });
  $("shape").addEventListener("change", () => {
    if ($("shape").value === "polygon" && !state.points) {
      $("shape").value = state.shape;
      startDrawing();
      return;
    }
    state.shape = $("shape").value;
    state.at = null;
    if (state.shape === "circle") state.angle = 0;
    fill();
    change();
  });
  $("quality").addEventListener("click", (event) => {
    if (!event.target.dataset.cells) return;
    state.cells = Number(event.target.dataset.cells);
    fill();
    change();
  });
  $("draw").addEventListener("click", startDrawing);
  $("centre").addEventListener("click", () => { state.at = null; change(); });
  $("pause").addEventListener("click", () => {
    paused = !paused;
    $("pause").textContent = paused ? "Resume" : "Pause";
    flow.paused = paused;
    send({ type: paused ? "pause" : "resume" });
    status();
  });
  $("restart").addEventListener("click", () => push(0, true));
  $("save").addEventListener("click", () => save(null));
  $("views").addEventListener("click", (event) => {
    if (!event.target.dataset.view) return;
    for (const button of $("views").children) button.setAttribute("aria-pressed", String(button === event.target));
    flow.view = event.target.dataset.view;
    flow.paint();
    legend();
  });
  $("tracers").addEventListener("change", () => { flow.tracers = $("tracers").checked; });
  $("run-script").addEventListener("click", () => { custom = $("script").value; push(0); });
  for (const name of ["controls", "script"]) {
    $(`tab-${name}`).addEventListener("click", () => {
      for (const other of ["controls", "script"]) {
        $(`tab-${other}`).setAttribute("aria-selected", String(other === name));
        $(`pane-${other}`).hidden = other !== name;
      }
    });
  }
  $("export-all").addEventListener("click", () => download(null));
  const note = () => {
    const [format, content] = [$("format").value, $("content").value];
    $("content").disabled = format !== "csv";
    $("export-note").textContent = {
      csv: `One CSV table with the ${{ results: "results", forces: "forces over time", field: "velocity and pressure at each point" }[content]}. Files go to your browser's downloads folder.`,
      xlsx: "One Excel workbook with a sheet per kind of data. Files go to your browser's downloads folder.",
      sql: "A script that recreates the tables in SQLite. Files go to your browser's downloads folder.",
    }[format];
  };
  $("format").addEventListener("change", note);
  $("content").addEventListener("change", note);
  note();
}

function startDrawing() {
  drawingText(flow.toggleDrawing());
}

function drawingText(on) {
  $("draw").textContent = on ? "Cancel drawing" : "Draw a shape";
  $("tip").textContent = on ? "Draw the outline in one stroke; it closes when you let go." : "Drag the object to move it. The flow keeps running and adapts.";
}

function save(then) {
  saveThen = then;
  send({ type: "save", name: "" });
}

function download(id) {
  const query = new URLSearchParams({ format: $("format").value });
  if ($("format").value === "csv") query.set("content", $("content").value);
  if (id !== null) query.set("experiment", id);
  const link = Object.assign(document.createElement("a"), { href: `/api/export?${query}`, download: "" });
  document.body.append(link);
  link.click();
  link.remove();
}

function status() {
  if (!last) return;
  const words = {
    developing: "Flow still developing, forces are provisional",
    steady: "Steady: the flow has settled",
    periodic: "Periodic: vortices are shedding at a steady rate",
  };
  const grid = `${last.grid[0]} × ${last.grid[1]} cells`;
  $("status").textContent = `${paused ? "Paused" : words[last.state]} · ${brief(last.seconds)} s simulated · ${grid} · ${brief(last.steps_per_second)} steps/s`;
}

function regime(it) {
  if (it.reynolds < 1) return "Viscosity dominates";
  if (it.reynolds < 47) return "Smooth, attached wake";
  if (it.reynolds < 190) return "Vortices likely";
  return "Real wake would be 3D";
}

function readings() {
  const body = last.bodies[0];
  const now = last.state === "developing";
  $("reynolds").textContent = brief(last.reynolds);
  $("regime").textContent = last.bodies.length ? regime(last) : "";
  $("frequency").textContent = last.frequency_hz ? `${brief(last.frequency_hz)} Hz` : "–";
  $("strouhal").textContent = last.strouhal ? `Strouhal number ${brief(last.strouhal)}` : now ? "Waiting for the flow" : "No regular shedding";
  if (body) {
    $("drag").textContent = force(body.drag_n_per_m);
    $("drag-coefficient").textContent = `Coefficient ${brief(body.drag_coefficient)}, per metre of depth`;
    $("lift").textContent = force(body.lift_n_per_m);
    $("lift-coefficient").textContent = `Coefficient ${brief(body.lift_coefficient)}`;
    $("verdict").textContent = { holds: "Yes", marginal: "Barely", fails: "No" }[body.strength_verdict];
    $("stress").textContent = `${brief(body.stress_mpa)} of ${brief(last.strength_mpa)} MPa, if held at one end`;
    const cells = last.roughness_in_cells;
    $("roughness-note").textContent = last.roughness === 0 ? "Perfectly smooth surface."
      : cells < 0.1 ? "This roughness is too fine to change the result here." : `This roughness spans ${brief(cells, 2)} cells and is part of the simulated outline.`;
  } else {
    for (const id of ["drag", "lift", "verdict"]) $(id).textContent = "–";
    for (const id of ["drag-coefficient", "lift-coefficient", "stress"]) $(id).textContent = "";
  }
  $("warnings").replaceChildren(...last.warnings.map((text) => {
    const item = document.createElement("li");
    item.textContent = sentence(text);
    return item;
  }));
}

function legend() {
  const range = flow.legend($("ramp"));
  if (!range) return;
  $("low").textContent = brief(range.low);
  $("high").textContent = `${brief(range.high)} ${range.unit}`;
}

let chartAt = 0;
function receive(buffer) {
  const size = new DataView(buffer).getUint32(0, true);
  last = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, size)));
  if (last.tag !== tag) {
    tag = last.tag;
    history = [];
  }
  flow.show(last, new Int16Array(buffer, 4 + size));
  if (last.drag_now !== undefined) history.push([last.seconds, last.drag_now, last.lift_now]);
  if (history.length > 1500) history.splice(0, 300);
  status();
  legend();
  const now = performance.now();
  if (now - chartAt > 150 || last.state !== "developing") {
    chartAt = now;
    readings();
    drawChart($("chart-drag"), history, 1);
    drawChart($("chart-lift"), history, 2);
  }
}

function connect() {
  socket = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`);
  socket.binaryType = "arraybuffer";
  socket.onopen = () => { push(0); if (paused) send({ type: "pause" }); };
  socket.onclose = () => {
    $("status").textContent = "Lost the engine, reconnecting";
    setTimeout(connect, 2000);
  };
  socket.onmessage = async (event) => {
    if (typeof event.data !== "string") return receive(event.data);
    const message = JSON.parse(event.data);
    if (message.type === "error") problem(message.message);
    if (message.type === "saved") {
      await archive();
      $("save").textContent = "Saved";
      setTimeout(() => { $("save").textContent = "Save experiment"; }, 1500);
      saveThen?.(message.id);
      saveThen = null;
    }
  };
}

async function archive() {
  const rows = await (await fetch("/api/experiments")).json();
  $("export-all").disabled = rows.length === 0;
  $("rows").replaceChildren(...(rows.length ? rows.map(line) : [empty()]));
}

function empty() {
  const row = document.createElement("tr");
  const cell = Object.assign(document.createElement("td"), { colSpan: 10, textContent: "Nothing saved yet. Save an experiment to compare it and download its data." });
  cell.style.textAlign = "left";
  row.append(cell);
  return row;
}

function line(it) {
  const row = document.createElement("tr");
  const cells = [
    [it.name], [it.shape ?? "none"], [it.fluid], [brief(it.speed_m_s), "n"], [brief(it.reynolds), "n"],
    [brief(it.drag_coefficient), "n"], [brief(it.lift_coefficient), "n"], [it.state], [it.strength_verdict ?? "–"],
  ];
  for (const [text, kind] of cells) row.append(Object.assign(document.createElement("td"), { textContent: text, className: kind ?? "" }));
  const actions = document.createElement("td");
  const button = (text, act) => {
    const made = Object.assign(document.createElement("button"), { type: "button", textContent: text });
    made.addEventListener("click", act);
    actions.append(made);
  };
  button("Download", () => download(it.id));
  button("Open", () => { custom = it.script; $("script").value = it.script; push(0, true); $("tab-script").click(); scrollTo({ top: 0, behavior: "smooth" }); });
  button("Delete", async (event) => {
    if (event.target.textContent !== "Delete?") {
      event.target.textContent = "Delete?";
      setTimeout(() => { event.target.textContent = "Delete"; }, 3000);
      return;
    }
    await fetch(`/api/experiments/${it.id}`, { method: "DELETE" });
    archive();
  });
  row.append(actions);
  return row;
}

async function start() {
  catalog = await (await fetch("/api/catalog")).json();
  choices($("fluid"), catalog.fluids);
  choices($("material"), catalog.materials);
  fetch("/api/spec").then((it) => it.text()).then((text) => { $("spec").textContent = text; });
  wire();
  fill();
  archive();
  connect();
}

start().catch((error) => { $("status").textContent = `The page could not start: ${error.message}`; });
