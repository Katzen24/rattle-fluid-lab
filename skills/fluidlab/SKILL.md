---
name: fluidlab
description: Turn a described shape, fluid and speed into a 2D flow simulation with the fluidlab engine, and report drag, lift, vortex frequency, structural margin and numerical error. Use when someone asks how a fluid moves around or pushes on an object.
---

# Simulating a flow with fluidlab

1. Run `fluidlab spec` once. It is the whole language, about 60 lines.
2. Write the script. Pick the closest `shape`; for anything else use `polygon` with points in metres. Say which sizes, fluid and speed you assumed when the person did not give them.
3. Run `fluidlab check FILE`. It costs nothing and shows the Reynolds number, the grid and the warnings. If it refuses the script, apply the hint in the message. Never swap in another fluid or speed without telling the person.
4. Run `fluidlab run FILE --image flow.png`. Add `--gif flow.gif --view vorticity` when the wake moves.
5. Read `state` in the JSON before you quote a number:
   - `steady`: the forces are final.
   - `periodic`: quote the mean, and the `_min` and `_max` values. `strouhal` and `frequency_hz` describe the vortices.
   - `developing`: do not quote forces. Raise `run passes=` and run again.
6. When the number matters, run `fluidlab converge FILE` and give `drag_error_percent` with it. If it is above 5, raise `grid cells=`.

## What to tell the person

- Forces are per metre of depth, because the engine is two-dimensional.
- Repeat every entry of `warnings` in plain words. Above a Reynolds number of about 190 a real wake is three-dimensional.
- `strength_verdict` treats the object as a beam of length `span=` held at one end under an even load. It is an estimate and not a design check.
- Changing density or viscosity changes the fluid, not the accuracy. Accuracy comes from `grid cells=` and `grid step=`.

## Example

"A wing tilted 10 degrees in oil at 20 cm/s"

```
fluid oil
flow speed=0.2
shape airfoil naca=2412 chord=10cm angle=10
material aluminium span=0.5
grid cells=40
```

If the engine runs in Docker, replace `fluidlab` with `docker compose run --rm -T app fluidlab`, and pass the script on standard input with `-`.
