# Architecture

```
cmd/greenroom            CLI and "serve"
internal/config          workspace and environment schema, loading, validation, ${VAR} expansion
internal/seeds           seed set discovery, manifest validation, content hashing
internal/templates       built-in and workspace templates, module resolution, rendering
internal/connect         pasted addresses, discovery, and turning both into dependencies and targets
internal/desktop         installed desktop tools, how each is started, saved connections
internal/brand           brand kits: page extraction, image typing and SVG checks, placeholder rendering
internal/webfetch        the guarded HTTP client for links people paste (public addresses only)
internal/demos           demo records, their journal and debrief (files), text cleaning, the iCalendar export
internal/gaps            gap registry (files), scores from mentions, title suggestions, Markdown and CSV export
internal/state           applied record, uptime samples, runs, snapshots, heal events (files)
internal/targets         Executor / Copier / Pinger contracts and helpers
  docker/                Docker Engine API over unix, npipe, tcp, ssh or WSL, exec with hijacked stream
  kube/                  Kubernetes API, kubeconfig JSON + exec plugins, pod exec over WebSocket
  ws/                    minimal RFC 6455 client used by kube
  aws/                   credential chain, SigV4, EC2 query API, SSM Run Command
  ssh/                   system ssh binary
  local/                 os/exec
internal/registry        turns target blocks into clients, once per environment
internal/sqlrun          SQL runner: pgx / mysql driver, or psql / mysql CLI through an executor
internal/probe           one probe per dependency kind, returns Result with fingerprint
internal/engine          check, stale, reset, snapshot, heal, scheduler, demo booking, debriefs and gaps, run recording, views
internal/server          JSON API, SSE, auth, embedded UI
internal/ui              index.html, boot.js, app.js, style.css (no build step)
internal/example         embedded acme-demo used by "greenroom init"
```

## Data flow

**Probe.** `probe.Prober.ProbeAll` runs every dependency in parallel with
its own timeout and returns a `Result` per dependency: ok, warn, latency,
message, structured detail and, when the platform exposes one, a
fingerprint (container id and image, workload generation and images,
instance launch time, certificate serial, HTTP version header). Results
become `state.Sample` rows in `samples.jsonl` and the engine's in-memory
"latest" map.

**Connect.** `connect.Build` resolves each item into dependencies and targets
on top of an empty or existing environment and keeps passwords apart.
`engine.Connect` renders the file, loads that text with the code a reload
uses, probes it, and only then writes: a new environment through a hidden
directory and a rename, an existing one by editing its text so comments
survive.

**Open.** `engine.Conns` describes how a dependency is reached, and
`desktop.Plan` builds an argument list from a fixed catalog. There is no
shell. Terminal programs run under the greenroom binary in a new window,
which stays open when they fail.

**Check.** `engine.Check` probes, records samples, computes the stale
report and folds both into a readiness of green, amber or red. With
`Record` it is also stored as a run so the portal shows history.

**Stale.** `engine.StaleReport` compares the pin with the applied record
(set id, hash and file digests, age), live fingerprints with the ones
captured after the reset, and optionally evaluates drift checks against
absolute expectations or the baselines recorded at reset. What the drift
checks last found stays in the report until they run again or the
environment is reset. An environment without seed sets has nothing to be
stale against.

**Reset.** `engine.runReset` is a recorded run: preflight (probe, heal,
abort unless forced), reset strategies per dependency, steps, verify, then a
post-reset probe that captures fingerprints and baselines into
`applied.json`. Every command's output streams through a `LineSink` into
the run log and to SSE subscribers.

**Scheduler.** `engine.RunScheduler` probes every environment on the
workspace interval, appends samples, triggers auto-heals (respecting the
cooldown and never while a run holds the environment), compacts samples
hourly and prunes old run files.

**Demos.** `engine.BookDemo` checks the slot, the environment, the seed
set and the brand kit and writes `state/_demos/<id>.json`; the overlap test
and the write share the demo store's lock. `RunScheduler` starts a second
loop that calls `engine.DemoTick` every `min(probeInterval, 30s)`: it reads
every demo file fresh and moves each booked demo one transition at a time
(`scheduled`, `preparing`, `ready` or `prep-failed`, `live`, `done`, or
`missed`), starting the prep reset, the recorded pre-call check and the
cleanup reset with the actor `demo:<id>` and persisting each step. A busy
environment is retried on the next pass. `StartReset`, `Reset`,
`StartSnapshot` and `Snapshot` consult the demo files first and return an
error wrapping `engine.ErrBooked` while a booked demo is on stage, unless
the caller overrides; the override is written to the demo's journal.

**Debriefs and gaps.** `engine.SaveDebrief` validates the whole debrief,
checks every linked gap id against `state/_gaps`, creates the new gaps,
then writes the debrief into the demo file under the demo store's lock
(removing the new gaps again if that write fails). Mentions are never
stored: `GapBoard`, `GapDetail`, `Debriefs` and `ExportGaps` read every
demo file, follow `mergedInto` on each reference, and hand the mentions to
`gaps.Rows`, which scores each gap by the highest severity per distinct
prospect. `MergeGap` marks the source merged first and then rewrites the
references in each debrief, so a half-done merge still reads correctly.

## Executors

Everything that runs somewhere goes through `targets.Executor`:

```go
Run(ctx, RunSpec{Argv or Script, Stdin, Env, Container/Pod/InstanceID, Timeout}, sink) (Result, error)
```

The same seed step therefore runs unchanged in a container (docker exec),
in a pod (Kubernetes exec over WebSocket with the v5 channel protocol so
stdin can be closed after a large seed file), on an instance (SSM Run
Command, staging large scripts in base64 chunks), over ssh, or locally.

SQL is a runner on top of that: `sqlrun.Open` picks the driver route when
the dependency has a DSN, or the CLI route (`psql -f -`, `mysql --batch`)
through an executor when it has a `via` block. That is how a database that
only listens behind a bastion is seeded and checked.

## State on disk

```
state/<env>/
  applied.json        last successful reset: set id, hash, files, fingerprints, baselines
  samples.jsonl       one probe observation per line, compacted to sampleRetention
  runs/<id>.json      full run with steps and log
  snapshots.json      one record per dependency snapshot
  snapshots/<dep>/    container.json and mount-N.tar for docker snapshots
  heals.json          last 200 heal attempts
state/_brands/<slug>/
  brand.json          brand kit: name, tagline, colors, asset list
  <asset>.<ext>       logo, icon and other images, typed by content
state/_demos/
  <id>.json           one demo: slot, seed set, brand, status, run ids, journal, debrief
state/_gaps/
  <id>.json           one gap: title, kind, status, owner, notes, environment and module, merge
```

Writes are atomic (temp file plus rename). The CLI and the portal can share
a state directory; a reset holds a per-environment lock inside one process,
and the applied record is only written on success. `_brands`, `_demos`
and `_gaps` can not collide with an environment, whose names start with a
letter or digit.

## Why no external dependencies beyond two SQL drivers

The Docker, Kubernetes, AWS and WebSocket clients are small on purpose:
each implements the handful of calls Greenroom makes, with no SDK. The
binary is 13 MB, builds with `CGO_ENABLED=0`, and cross-compiles to every
platform Go supports. The two exceptions are `pgx` and `go-sql-driver/mysql`,
because talking to Postgres and MySQL directly is what makes drift checks
cheap enough to run on every check.
