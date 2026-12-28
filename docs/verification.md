# Verification runbooks

How to check the flows that unit tests cannot prove. [AGENTS.md](../AGENTS.md) says when to read this;
the release tiers are in [release-checklist.md](release-checklist.md).

## Running it by hand

```bash
maxim serve                          # pymaxim, on 127.0.0.1: the Console's backend
pnpm --filter @maxim/console dev     # the Vite dev server, against maxim serve or a mock facade
pnpm --filter @maxim/reachy-ui dev   # the Reachy UI
pnpm --filter @maxim/reachy-ui build # builds the Reachy UI only; it does not run the bootstrap
```

`pnpm live` does all of it in a throwaway tree, with both consoles signed in. The bootstrap's own
tests, against a fake SDK, are `python -m pytest apps/reachy -q`.

## Vitest and `localStorage`

Node's own `localStorage` global shadows jsdom's. A test that needs storage stubs `window.localStorage`,
as `packages/kit/src/facade/auth.test.ts` does.

## The token flow (contract 0.4.0)

`pnpm e2e` covers this in a real browser. The reference semantics are pymaxim's
`tests/unit/test_console_auth.py`.

- `maxim serve` prints `http://127.0.0.1:<port>/#token=<t>`.
- A cold load with no token shows the paste screen, which names `maxim serve --show-token`, and
  touches only `/api/hello`.
- Opening the printed URL signs the browser in: the fragment is stripped, the token is in
  localStorage, every call carries `Authorization: Bearer`, and `/ws` is offered with
  `["maxim-console-v1", "maxim.bearer.<t>"]`.
- `maxim serve --rotate-token` mid-session lands the next action on the paste screen with the rotation
  hint, never in a silent retry loop.
- A MockFacade (`auth: "none"`, the website demo) never renders a login screen.
- The token is never in a URL query and never logged.

## Setup writes real config

- After a mesh or cloud choice, pymaxim's `placement_resolvable()` returns true **and names that kind**.
- **Switch both ways,** cloud to mesh and mesh to cloud, and check the kind again. An explicit
  `placement` outranks `remote_url`, so a choice counts only once `placement_resolvable()` names it.
- Mesh writes `role`, `lanes.large.remote_url` and `lanes.large.remote_api_key_ref`. Cloud writes
  `lanes.large.placement`, `cloud.enabled` and `cloud.max_lanes`.
- The key landed as a **ref** (a file or keyring), never inline in `~/.config/maxim/config.json`.
- "Test connection" calls the `PROBE` seam. Never hand-roll it.

## Spoken-code pairing (contract 0.5.0, A9.1)

Only device deployments offer it: `/api/hello` reports `pairing: "available"` when `build_app` was
given a `pairing_announcer`, and the sign-in screen then shows the by-ear path beside the paste path.
Drive it against a real backend with a stub announcer that writes the code to a file
(`e2e/device_server.py`).

- The code never reaches the page.
- A wrong code keeps the box claimable, and the right code typed straight after it still signs in. The
  server paces claims about 1.5 s apart; the client retries a 429 exactly once, because a paced claim
  burns no attempt.
- A plain `maxim serve` reports `"none"` and shows no pairing UI at all.

## The Reachy handoff (`apps/reachy`)

- The bootstrap calls `device_console_handoff` **before** `build_app(extra_trusted_origins=…)`. Every
  host the page is reached by (the robot's own `<hostname>.local`, which is `reachy-mini.local` by
  default and not `reachy.local`, plus its detected IPs) must be admitted, or the console refuses with
  a 400.
- Pollen's daemon (reachy_mini 1.8.x) reads `custom_app_url` by regex from
  `apps/reachy/maxim_reachy_app/main.py` at **listing** time: a literal, first match wins, never a
  runtime value. So the ⚙️ link lands on the sign-in screen. `apps/reachy/tests/test_app.py` pins that
  regex against the file.
- Sign-in on the device is the spoken code. The bootstrap only wires pymaxim's pieces: it starts
  `VoiceProvisioner` (downloads, verifies and loads the Piper voice in the background, retrying) and
  passes `make_pairing_announcer(voice.engine, make_device_speak_sink(reachy_mini))` and
  `pairing_ready=voice.is_ready` to `build_app`. The sink owns the int16 to float32 conversion; raw
  int16 into `push_audio_sample` is noise.
- Until the voice has spoken once, `/api/hello` reports `pairing: "none"` and only the paste path
  shows. The by-ear path appears later without a restart.
- The robot extra must pull pymaxim's `tts` extra (piper-tts).
- The bootstrap passes `health_monitor=True` (contract 0.6.0). `build_app` does not sample by default,
  so without it the robot's health strip stays empty.
- **On the real robot,** check that the code is audible and intelligible. No offline test can.

## Session end persists (Reachy)

On `stop_event`, confirm on the robot that:

- the app log shows full session-end consolidation, and `~/.maxim/` grows;
- the app stops within Pollen's 20 s, with no "forcing termination" in the daemon's journal;
- the log has no `cerebellum save failed`, `session_end_not_reached` or `session_after_steps_dropped`
  line. The last two mean `save_cerebellum()` was skipped or left to a loop that may not have finished;
- after a restart it remembers something from the last session.

Two agents stop here, inside one budget: the bootstrap's embodied handle, which exists only once an LLM
is configured, and the console's own agent, which Talk uses. Check with setup complete and after a
typed conversation. A silent no-op here breaks the cross-session claim (AGENTS.md § Execution flows).

## The live stream renders

`observe` and `api.on()` events show in the activity and thinking panels while a real run is in
progress. Nothing automates this; it is part of Tier B in the release checklist.
