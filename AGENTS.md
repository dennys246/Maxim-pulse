# AGENTS.md — maxim-pulse

The one instruction file for every coding agent and contributor, whatever the provider. Paths are
relative to the repo root. CI keeps this file small because some tools cut long files without saying
so. Its last line is an end marker: if you cannot see one, read the rest from disk before you start.

`maxim-pulse` is the **face of Maxim**: a React + TypeScript monorepo (Vite) that builds two targets
over one shared UI kit.

- **Maxim Console**: a localhost dashboard, served by pymaxim's `maxim serve`, to configure, run and
  observe Maxim.
- **Reachy app**: the same kit packaged as a Pollen
  [`ReachyMiniApp`](https://huggingface.co/docs/reachy_mini/SDK/apps), running on-device on a Reachy
  Mini. Flagship experience: **Adventure** (the voice DM).

**Product thesis:** Maxim learns you across sessions without fine-tuning, persisted in `~/.maxim/`.
The Console makes that legible; the Reachy app makes it embodied.

## The cardinal rule: this repo is presentation-only

All logic (cognition loop, LLM routing, mesh, persistence, memory) lives in pymaxim, behind `api.py`
and `maxim serve`.

> **When something is hard here, fix it in pymaxim behind a facade or seam, not with a workaround in
> the UI.** If this repo grows business logic, a pymaxim API has a gap. Say so, and fix it there.

No reimplemented agent logic, no direct bio-stack access, no hand-written config.

## Safety and workflow

- **Commit or push only when asked.** Branch first if you are on the default branch. Commits carry a
  `Co-Authored-By` trailer naming the agent that wrote them; PR bodies carry your tool's footer, if
  it has one.
- **This repo is public.** Never commit credentials, hostnames, IPs, usernames, machine paths,
  unreleased plans or security handling.
- **Parallel sessions, from any provider, use worktrees:** each in its own `git worktree`, with
  absolute paths. `~/.maxim/` is shared by all of them, so never run two live agents at once. A fresh
  worktree needs its own `pnpm install`.
- **Stop only what you started,** by PID or by a path unique to it. Never `pkill -f` a shared pattern:
  other sessions' runs match it.
- **Never run a mesh leader and a live agent on the same machine** (pymaxim's Exp 37 cascade).
- **Read the Reachy traps below before touching motion or sensors.**

## Required checks

Run these before calling a task done. They are offline, and CI runs them on every PR.

```bash
pnpm --filter @maxim/kit gen:facade:check   # generated client matches packages/kit/openapi.json
pnpm lint
pnpm format:check       # `pnpm format` REWRITES files; use it to fix, not to check
pnpm typecheck
pnpm test               # vitest: kit, console and Reachy UI
pnpm build              # both targets
pnpm size:reachy        # needs a build; no heavy viz and under the gzip budget
python3 scripts/check_agent_docs.py         # this file and the guidance links

pnpm dist:pack         # needs a build; both bundles carry a complete stamp

# CI always runs these. Run them if any Python changed (needs a venv with ruff, pytest, setuptools):
ruff check apps/reachy scripts e2e
ruff format --check apps/reachy scripts e2e
python -m pytest apps/reachy scripts/tests -q
```

These run a real pymaxim in a throwaway venv and HOME, so they need network access:

| When                                                      | Run                                                      |
| --------------------------------------------------------- | -------------------------------------------------------- |
| The robot extra's pymaxim pin moved, or the bootstrap did | `scripts/smoke-reachy-release.sh [version]`              |
| A UI flow, the contract mirror or the shell changed       | `pnpm e2e [version]`                                     |
| You want to see it running, or are reviewing a PR         | `pnpm live [--pymaxim <version or wheel>] [--with <PR>]` |
| A pulse or pymaxim release                                | [release checklist](docs/release-checklist.md)           |

- A pin bump does not merge on a red smoke. CI runs the smoke when the pin line moves, not for a
  bootstrap-only change: run that one yourself or dispatch the workflow. GitHub does not enforce this.
- CI runs the browser suite only when a PR changes `packages/kit/openapi.json`.
- `PYMAXIM_SPEC=<wheel>` before the smoke or `pnpm e2e` tests a pymaxim candidate.
- **Ask the owner before each `pnpm live --agent` run.** It copies their real LLM routing and keys into
  the throwaway HOME, and its turns can cost money.
- Never fire `POST /api/run` from a smoke test: against a normal backend it starts a real agent on the
  shared `~/.maxim/`.

**Tests stay offline.** Outside the scripts in the table above, no test may use a real robot, a real
LLM or a live `maxim serve`: mock the facade client, and use a fake Reachy SDK (the real
`ReachyMini()` blocks without hardware).

**Fakes prove wiring; only real releases prove compatibility.** Every fake passed while pymaxim
1.3.2 could not speak a pairing code. Verify a claim about a pymaxim release with the smoke or a run
against that release. Never patch around a defect these find (installing a missing dependency,
skipping a check): the failure is the finding, so report it to pymaxim.

## Read first, by area

| Touching                                                   | Read                                           |
| ---------------------------------------------------------- | ---------------------------------------------- |
| Sign-in, pairing, setup, the Reachy bootstrap, session end | [verification](docs/verification.md)           |
| Releases, tags, pins                                       | [release checklist](docs/release-checklist.md) |
| Running anything on a real robot                           | [robot scripts](scripts/robot/README.md)       |
| Logs, run history, health                                  | [log explorer](docs/plans/log_explorer.md)     |
| Bundles, stamps, vendoring                                 | [README](README.md)                            |
| A coded name (`CC3`, `NAc`, `Exp 42`)                      | [glossary](docs/plans/glossary.md)             |

## Architecture

**Three layers.** Know which one you are in.

1. **pymaxim facades and seams** (`api.py`, `maxim serve`; `SETUP`, `PROBE`, `RECALL`, `HANDLE`).
   Not in this repo; called over HTTP and WebSocket.
2. **The shared kit**, `packages/kit`: the shell (`ConsoleApp`, `bootConsole`: auth, providers, top
   bar, chat, rails, drawers), panels, setup, logs, and the typed facade client.
3. **The two shells**: `apps/console`, and `apps/reachy` (`ui/` plus the thin Python bootstrap in
   `maxim_reachy_app/`).

**The load-bearing rule:** every kit component takes its data through a Layer 1 facade or seam, never
a shell-specific prop or back-channel. That is what lets both shells share components.

**One console, many devices.** A device is a `DeviceProfile` in its app
(`apps/console/src/profile.tsx`, `apps/reachy/ui/src/profile.tsx`): panels, stream filter, rails,
actions, links, drawers. Fix shell behaviour once in the kit, never per app. A surface that needs a
newer backend declares `requires: [seam]` and shows its `missing` text when the seam is absent
(strict `hasSeam`), never a blank panel. A new device is a new profile, build config and size budget.

**Two renderers, one event model.** The kit consumes the same `sim_log` / `observe` / `api.on()`
stream as pymaxim's terminal `MaximDisplay`. Port that display's information architecture and its
`DisplayExtension` panel pattern, not its Rich code. Key panels off the stream's own `kind`, `tier`
and channel; never invent event kinds in the UI. An event may open a panel, but never one the user
closed.

**Stack:** React 19, Vite 6, Tailwind 4 and the kit's own primitives (`packages/kit/src/design`).
Graphs use `@xyflow/react`, behind `@maxim/kit/viz`.

### Code-split

Heavy visualization never enters the Reachy on-device bundle, so a one-click install does not time
out or fill the SD card. The Reachy UI imports only the root `@maxim/kit` entry, never
`@maxim/kit/viz`. ESLint and `pnpm size:reachy` enforce it.

### The contract

- `packages/kit/openapi.json` mirrors pymaxim's file byte for byte. After a re-sync, regenerate with
  `pnpm --filter @maxim/kit gen:facade`. Never hand-write wire shapes. Re-sync promptly even for an
  additive bump: the version check is an exact match, so an older bundle shows the mismatch banner.
- **Untyped `data` dicts are a contract the openapi diff cannot see.** Health samples and stall
  records are free-form. Read each kind through one named accessor (`summarize`, `stallLine` in
  `packages/kit/src/components/logs/HealthViews.tsx`), tested against a record in the producer's real
  shape. When an openapi diff touches such a record's description, read the producer's code before
  re-syncing: pymaxim #1279 renamed `idle_s` behind a description-only diff.
- Every app's `build` stamps `dist/maxim-ui.json`, which pymaxim checks. Do not bypass it.

### Auth and network

- **Bearer auth is always on:** `/api/*`, `/docs`, `/openapi.json` and `/ws` refuse without the
  console token (HTTP with 401, `/ws` by closing). The tokenless exceptions are `GET /api/hello` and
  the spoken-code `/api/pair/request` and `/api/pair/claim`, which only a device deployment arms.
  `auth: "none"` means sandbox: no login screen.
- The kit's `AuthSession` and `AuthGate` own the flow. A stored token can be refused at any time
  (rotation). That is auth state (`AuthError`), not a generic error.
- **Loopback bind.** Desktop `maxim serve` binds `127.0.0.1`, never `0.0.0.0`; remote reach is only a
  TLS proxy plus a paired, scoped device. A **device console** (the Reachy app) binds its LAN under
  A9, behind Host/Origin allowlists and bearer auth; its trust boundary is Pollen's dashboard. A
  hosted console is a non-goal.
  ([A9](https://github.com/dennys246/Maxim/blob/main/docs/plans/deferred/console_tunnel_hardening.md),
  [PD2](https://github.com/dennys246/Maxim/blob/main/docs/plans/deferred/phone_device.md))

### The pymaxim model behind the UI

- **Mesh:** a node is a `leader` (hosts the big LLM), a `peer` (routes heavy work to a leader) or
  `solo`. An on-device Reachy is a peer.
- **Lanes:** tiers (`large`, `medium`, `small`) say what the work needs; placement says where it runs.
  The destinations are a leader on the LAN, a leader over a tunnel, or a cloud provider.
- **Config** is `~/.config/maxim/config.json`, written only through the `SETUP` seam. Keys are file or
  keyring refs, never inline. Mesh setup writes `role`, `lanes.large.remote_url` and a key ref; cloud
  setup writes `lanes.large.placement` and `cloud.*`. Never read `lanes.large.placement` through
  `resolve_setting()`: it raises, and that took the app down on a real robot. pymaxim's
  `placement_resolvable()` answers "is an LLM configured?". An explicit
  `placement` outranks `remote_url`, so [check after a switch](docs/verification.md#setup-writes-real-config).
- **Memory** is the bio-stack in `~/.maxim/`; the `RECALL` seam reads it.
- **`HANDLE`** is the agent loop, embodied or headless, behind one interface.

## Execution flows

**Console:** `maxim serve` serves the bundle plus a JSON and WebSocket API over `api.py`. `mode="sim"`
runs still return 501.

**Reachy app:** the dashboard starts `ReachyMiniApp.run(stop_event)`, which serves the bundle and,
once an LLM is configured, builds the embodied agent (`HANDLE`). Without one it serves setup only.
Talk reaches the console's own body-less agent (`console_agent` by default), not that handle.

**The stop path is load-bearing.** A dashboard stop is a session boundary: it asks for **full**
consolidation, or "remembers you" silently stops being true. Pollen kills the app 20 s after the stop,
so both agents share one budget (`STOP_BUDGET_S` in `apps/reachy/maxim_reachy_app/app.py`). pymaxim
saves its stores before it consolidates, but the last steps, including `save_cerebellum()`, run after
the session ends and are dropped if a running loop outlasts the deadline. A stop is not proof of a
save: [verify it](docs/verification.md#session-end-persists-reachy).

## Reachy traps

Authority: `docs/embodiment/reachy_mini/` in pymaxim, plus Pollen's docs.

- **Transport is WebSocket** (`ws://<host>:8000/ws/sdk`) since SDK 1.5.0. Never bring back zenoh.
  Client and daemon versions must match, so re-check after any reflash.
- **Head pose is WORLD-frame and sits above `body_yaw`.** `goto_target(body_yaw=X, head=None)`
  counter-rotates the head, so its microphones and camera do not turn with the body. Route motion
  through pymaxim's `ReachyMiniController`; never call `goto_target` yourself. This faked a "slow
  sensor" through six wrong hypotheses.
- **Motors boot disabled:** motion silently does nothing, while reads still work, until
  `enable_motors()`. The controller's `wake_up()` handles it.
- **The SDK turns the body to follow the head by default.** The bootstrap passes
  `automatic_body_yaw=False`; keep it.

## Development standards

- **No band-aid fixes.** Fix the root cause, not the symptom (a swallowed exception, a special case, a
  flag around broken behaviour). If the fix belongs in pymaxim, say so and do it there.
- **A readiness flag proves the capability, not a step towards it.** Pairing once reported ready when
  the voice had loaded but could not speak.
- **Before building a mechanism here, ask:** is it presentation, or logic that belongs in pymaxim?
- **Two-lens review before merge, on the diff as it merges.** Use a different reader, not a more
  careful one. Review again if the branch keeps growing.
- **Verify actuation before theorizing about a sensor**, and read the vendor's docs before
  reverse-engineering kinematics.
- **Prefer config over new env vars:** pymaxim tunables go in `config.json`, not new `MAXIM_*` names.
- **Dormancy over deletion.** Mark a mechanism that does not earn its keep dormant.
- **Never rename pymaxim's bio-system classes** (Hippocampus, NAc, ATL, EC, SCN).
- **Privacy is a shipped feature.** `apps/reachy/PRIVACY.md` is a promise to owners. Maxim
  does not use the microphone or camera yet, but Pollen's SDK opens the camera when the app starts.
  Change that page before that changes. The store listing must say what leaves the robot and what
  `~/.maxim/` keeps.

## Versioning

- The **Reachy target** follows Pollen's SDK cadence; the **kit and Console** follow pymaxim.
- `apps/reachy/pyproject.toml` pins `pymaxim` explicitly; bump it deliberately. pymaxim's `reachy`
  extra owns the `reachy-mini` range, so never pin it here too.
- Bump the app or target version on any change to runtime behaviour, setup or SDK compatibility.
- After every pymaxim release, run `python3 scripts/check_pymaxim_vendor.py <version>`. The release
  order is in the [release checklist](docs/release-checklist.md).

## Private notes

The owner's agents share notes in `~/.agents/memory/maxim-pulse/`; start with its `MEMORY.md`. The
folder is optional: if it is missing or your sandbox blocks it, carry on. Notes are background, not
rules, and may be stale, so check them against the code. Anything every contributor needs belongs in
this repo instead. Never copy a note into the repo without the owner's approval, and never write
credentials there.

End of AGENTS.md
