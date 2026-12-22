const mm = (key, label, value) => ({ key, label, value, unit: "mm" });

export const SHAPES = {
  circle: [mm("diameter", "Diameter", 20)],
  airfoil: [mm("chord", "Chord", 60), { key: "naca", label: "NACA profile", value: "2412", text: true }],
  rectangle: [mm("length", "Length", 20), mm("height", "Height", 20)],
  ellipse: [mm("length", "Length", 40), mm("height", "Height", 20)],
  triangle: [mm("length", "Length", 20), mm("height", "Height", 20)],
  teardrop: [mm("length", "Length", 50), mm("height", "Height", 20)],
  regular: [mm("diameter", "Diameter", 20), { key: "sides", label: "Sides", value: 6 }],
  plate: [mm("length", "Length", 40), mm("thickness", "Thickness", 5)],
  polygon: [],
};

export function sceneSize(state) {
  const size = state.sizes[state.shape];
  switch (state.shape) {
    case "polygon": return state.drawnScale;
    case "circle": case "regular": return { scene: size.diameter, cell: size.diameter };
    case "airfoil": return { scene: size.chord * 0.5, cell: size.chord * 0.5 };
    case "plate": return { scene: size.length * 0.6, cell: size.length * 0.6 };
    default: return { scene: Math.max(size.height, size.length * 0.5), cell: Math.min(size.height, size.length) };
  }
}

const exact = (value) => String(Number(value.toPrecision(6)));

export function buildScript(state) {
  const { scene, cell } = sceneSize(state);
  const settings = SHAPES[state.shape].map((it) => `${it.key}=${state.sizes[state.shape][it.key]}${it.unit ?? ""}`);
  if (state.shape === "polygon") settings.push(`points=[${state.points.map(([x, y]) => `(${exact(x)},${exact(y)})`).join(",")}]`);
  if (state.angle) settings.push(`angle=${state.angle}`);
  if (state.at) settings.push(`at=(${exact(state.at[0])},${exact(state.at[1])})`);
  return [
    `fluid ${state.fluid} density=${exact(state.density)} viscosity=${exact(state.viscosity)}mPa.s`,
    `flow speed=${exact(state.speed)}`,
    `scene tunnel length=${exact(scene * 18)}mm height=${exact(scene * 8)}mm upstream=${exact(scene * 5)}mm`,
    `shape ${state.shape} ${settings.join(" ")}`,
    `material ${state.material} strength=${exact(state.strength)} roughness=${exact(state.roughness)}mm span=${exact(state.span)}`,
    `grid size=${exact(cell / state.cells)}mm`,
  ].join("\n");
}
