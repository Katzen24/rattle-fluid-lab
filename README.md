# rattle-fluid-lab

A two-dimensional wind and water tunnel. The engine is written in [Rattle](https://github.com/anthropics/rattle), a Rust-like language, and has no dependencies. You describe a shape, a fluid and a speed, either in a live web page or in a script of about five lines that an AI agent can write for you. The engine answers with the forces on the object, its wake, whether the material would hold, and how large the numerical error is.

Every result is checked against published reference cases. When a flow is outside what a 2D engine can solve, the script is refused with a suggestion.

![Vortices behind a cylinder in water, in the web page](docs/img/01-live-tunnel.png)

## Reference data

The project needs no dataset. Fluids and materials come from a small built-in catalog, and the engine is compared with numbers that other people have published:

| Case | Reference |
|---|---|
| Flow between two plates | Exact solution (Poiseuille) |
| Box with a moving lid, Re 100, 400 and 1000 | Ghia, Ghia and Shin, 1982 |
| Cylinder in a channel, Re 20, steady | Schäfer and Turek, 1996, case 2D-1 |
| Cylinder in a channel, Re 100, shedding vortices | Schäfer and Turek, 1996, case 2D-2 |

The two papers were not consulted directly. The Ghia values come from public transcriptions ([u](https://gist.github.com/ivan-pi/3e9326d18a366ffe6a8e5bfda6353219), [v](https://gist.github.com/ivan-pi/caa6c6737d36a9140fbcf2ea59c78b3c)) and the cylinder ranges from a [summary of the benchmark](https://www2.karlin.mff.cuni.cz/~hron/NMMO403/dfg_benchmark_results.pdf), compared with the [FeatFlow pages](https://wwwold.mathematik.tu-dortmund.de/~featflow/en/benchmarks/cfdbenchmarking/flow/dfg_benchmark1_re20.html). One Ghia value (v at x = 0.9063, Re 400) is left out: it breaks the smooth curve formed by its neighbours, so it looks like a misprint.

## Why this project

General fluid packages are powerful and hard to start with: a mesh, boundary conditions and a solver have to be chosen before the first number appears, and a wrong choice still produces a picture. Here the input is short enough for a language model to write without mistakes, the engine picks the grid and the time step, and each answer states how far it can be trusted.

It is also an experiment with a new language: a real numerical program, with threads, binary formats and a command line, written in Rattle.

## Results

All of these come from the engine in `bin/fluidlab`, compiled with Rattle.

| Case | Quantity | Engine | Reference |
|---|---|---|---|
| Two plates | Pressure drop / exact | 1.0026 | 1 |
| Two plates | Observed order of accuracy | 2.13 | 2 |
| Moving lid, Re 100 | RMS velocity difference | 0.28 % of the lid speed | Ghia |
| Moving lid, Re 400 | RMS velocity difference | 0.41 % | Ghia |
| Moving lid, Re 1000 | RMS velocity difference | 0.59 % | Ghia |
| Cylinder, Re 20 | Drag coefficient | 5.583 | 5.57 to 5.59 |
| Cylinder, Re 20 | Lift coefficient | 0.01064 | 0.0104 to 0.0110 |
| Cylinder, Re 100 | Largest drag coefficient | 3.229 | 3.22 to 3.24 |
| Cylinder, Re 100 | Largest lift coefficient | 1.003 | 0.99 to 1.01 |
| Cylinder, Re 100 | Strouhal number (vortex frequency) | 0.3004 | 0.295 to 0.305 |

`fluidlab converge` estimates the error of any script. For a 5 cm cylinder in oil at 5 cm/s, the drag coefficient is 2.308, 2.301 and 2.300 with 18, 27 and 40 cells, which gives an estimated error of 0.05 %.

**Speed.** On a virtual machine with 4 cores the engine updates about 90 million cells per second, or 30 million with one thread. The grid of the first screenshot has 147,000 cells. The same source also compiles with the Rust compiler, and that build ran about twice as fast in the same test. The cause has not been investigated.

### What the numbers do not say

- The upper limit for the shedding cylinder is tight. With 40 cells across the cylinder, an earlier version of the engine gave a maximum drag of 3.241, just outside 3.22 to 3.24. The test therefore uses 50 cells. The range was not widened.
- Roughness hardly matters in slow flow, and the results show it: on a 5 cm cylinder at Re 22, 0.5 mm of roughness changes the drag by 0.15 %, and 2 mm by 1.2 %. The engine says so instead of hiding it.
- The validation cases did not reveal everything. Thin wings on coarse grids made an earlier version unstable while all four cases passed. That is now covered by its own tests and by a stricter limit on how coarse a grid may be.

## Screenshots

![Wing at an angle, with pressure](docs/img/02-wing-pressure.png)

A wing section in the page, coloured by pressure. The object can be dragged while the flow runs.

![A shape drawn by hand](docs/img/03-drawn-shape.png)

A shape drawn with the mouse, coloured by swirl, and the saved experiments with their downloads.

![Animation written by the engine](docs/img/04-cylinder.gif)

An animation written by the engine itself, with no browser and no image library.

<details>
<summary>Script tab, command line, validation and tests</summary>

![Script tab](docs/img/05-script.png)

![Command line](docs/img/06-command-line.png)

![Validation](docs/img/07-validation.png)

![Tests](docs/img/08-tests.png)

![Exported data](docs/img/09-export.png)

</details>

## Architecture

```mermaid
flowchart LR
  person([Person]) --> page[Web page]
  agent([AI agent]) --> cli[fluidlab command]
  page <-->|WebSocket| server[Python server]
  server <-->|scripts and frames| engine[Rattle engine]
  cli --> engine
  server --> db[(SQLite)]
  db --> files[CSV, Excel, SQL]
  engine --> media[PNG, GIF, CSV, JSON]
```

| Part | Language | Role |
|---|---|---|
| `engine/` | Rattle | Script language, geometry, flow solver, forces, strength, validation, PNG and GIF writers |
| `web/` | Python | Serves the page, runs one engine per open page, stores and exports experiments. It computes no physics |
| `web/static/` | JavaScript | Controls, live picture and charts, with no framework and no CDN |
| `skills/fluidlab/` | Markdown | Instructions for an AI agent |

```
engine/src/        Rattle sources
engine/build.sh    builds bin/fluidlab from them
bin/fluidlab       prebuilt engine, Linux x86-64
web/               server, storage, exports, page and tests
examples/          scripts to start from
skills/fluidlab/   guide for agents
```

### How the solver works

The engine uses the lattice Boltzmann method on a D2Q9 grid with two relaxation rates. Curved walls are placed between cells by linear interpolation (Bouzidi), forces come from the momentum that the fluid hands to the wall, and the outlet absorbs sound waves so that they do not disturb the drag. The grid is split into bands, one per thread.

## Quick start

With Docker, on Windows (PowerShell), macOS or Linux:

```
docker compose up --build
```

Open http://localhost:8080. Nothing else has to be installed.

To run it without Docker you need Linux, or WSL on Windows, because the engine is a Linux binary:

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn --factory web.app:create_app --port 8080
```

### From the command line

bash:

```bash
docker compose run --rm -T app fluidlab run - < examples/wing-in-oil.flow
```

PowerShell:

```powershell
Get-Content examples/wing-in-oil.flow | docker compose run --rm -T app fluidlab run -
```

A script looks like this:

```
fluid oil
flow speed=0.2
shape airfoil naca=2412 chord=10cm angle=10
material aluminium span=0.5
grid cells=40
```

### With an AI agent

Give the agent `skills/fluidlab/SKILL.md`. It tells the agent to read the script language with `fluidlab spec`, check the script before solving it, and quote a force only when the flow has settled.

## Useful commands

| Task | Command |
|---|---|
| Start | `docker compose up --build` |
| Stop, keeping the experiments | `docker compose down` |
| Erase the experiments | `docker compose down --volumes` |
| Solve an example | `docker compose run --rm -T app fluidlab run examples/wing-in-oil.flow` |
| Check a script without solving it | `docker compose run --rm -T app fluidlab check examples/two-rods.flow` |
| Estimate the numerical error | `docker compose run --rm -T app fluidlab converge examples/wing-in-oil.flow` |
| Compare with the references | `docker compose run --rm -T app fluidlab validate` |
| Script language | `docker compose run --rm -T app fluidlab spec` |
| Tests | `docker compose run --rm -T app pytest -p no:cacheprovider` |

The commands are the same in bash and PowerShell.

## Stages

1. The script becomes a plan: units, shape outline, grid size and time step. Anything outside the range is refused here with a hint.
2. The solver advances the flow and records the drag and lift.
3. A monitor decides whether the flow is steady, periodic or still developing. Averages of a periodic flow cover whole vortex cycles.
4. The forces are converted to physical units and to the stress in the chosen material.
5. The page shows each frame. Saving stores the script, the results, the force history and the velocity field in SQLite.
6. An export goes to the downloads folder of your browser as CSV, Excel or SQL.

## Design decisions and trade-offs

- **The engine is a separate process.** Python only passes messages, so the engine works without it, and a crash cannot take the page down. The price is a small binary protocol between them.
- **Changing a setting keeps the flow running.** The page feels like a tunnel and not like a form. After a change the forces need time to settle, and the page labels them as provisional.
- **Refusing instead of guessing.** Water at 1 m/s around a 5 cm object is turbulent (Re 50,000). A 2D engine would draw something convincing and wrong, so the script is refused with the speed that would work.
- **Extra damping of sound waves.** It keeps coarse grids stable. It gives up a wall position that does not depend on viscosity, a second-order effect that the validation shows to be small.
- **The compiled engine is in the repository.** Building the Rattle compiler takes hours, and there are no official binaries.

### How the engine was built

`bin/fluidlab` was compiled from `engine/src` with `engine/build.sh` and a Rattle compiler built from the official source, commit `3237c14`. No third-party compiler was used. The official bootstrap has five stages; this compiler is the result of the second, the first one that optimizes. Stages 3 to 5 make the compiler itself faster and check that it reproduces itself, and they were not run.

Rattle can prove that a program meets its contracts. **This engine is not proved.** It is built with `--unproved` and has no contracts, and Rattle gives no guarantees for such builds. The evidence that it works is the validation and the tests above.

To build it yourself on x86-64 Linux, follow [Rattle's instructions](https://github.com/anthropics/rattle) (four to six hours on 12 cores) and then run:

```bash
engine/build.sh PATH/TO/rattle/rattle
```

That last step takes under a minute.

## Limitations

- Two dimensions. Above a Reynolds number of about 190 the real wake of a cylinder is three-dimensional, and the 2D result overstates the swings of drag and lift. The engine warns about it.
- Laminar flow only, up to a Reynolds number of 10,000, with no turbulence model. Everyday air and water speeds around large objects are outside that range.
- Incompressible flow, constant temperature, no free surface, and objects that do not move or bend.
- The strength check treats the object as a beam held at one end under an even load. It ignores fatigue, buckling and stress concentration, and is not a design tool.
- The engine needs an x86-64 processor with AVX2 (most PCs since about 2013). ARM machines, including Apple silicon, have not been tried.
- Docker was tested on Linux. Docker Desktop on Windows runs the same Linux image, but it has not been tried there yet.
- Roughness changes the outline. Below a tenth of a cell it has no effect, and the page says so.

## Environment variables

Copy `.env.example` to `.env` to change them.

| Variable | Default | Meaning |
|---|---|---|
| `FLUIDLAB_PORT` | `8080` | Port of the page, with Docker |
| `FLUIDLAB_THREADS` | `0` | Threads per simulation; 0 uses every core, up to 16 |
| `FLUIDLAB_MAX_SESSIONS` | `4` | Pages that can run a simulation at the same time |
| `FLUIDLAB_ENGINE` | `bin/fluidlab` | Engine binary, without Docker |
| `FLUIDLAB_DATABASE` | `data/experiments.db` | SQLite file, without Docker |

## Troubleshooting

| Problem | Solution |
|---|---|
| Port 8080 is in use | Set `FLUIDLAB_PORT=8081` in `.env` and start again |
| "Reynolds number ... is outside this engine's range" | Press the suggested speed, or use a smaller object or a thicker fluid |
| "The calculation became unstable" | Raise the cells across the object, or lower the speed |
| The picture moves slowly | Choose Draft precision, or give Docker Desktop more cores |
| "Too many open pages" | Close another tab, or raise `FLUIDLAB_MAX_SESSIONS` |
| The engine stops with an illegal instruction | The processor lacks AVX2, or an emulator does not provide it. See the limitations |
