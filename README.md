<p align="center">
  <img src="docs/logo.svg" width="110" alt="Greenroom logo">
</p>

<h1 align="center">Greenroom</h1>

<p align="center">
  <b>Every demo starts from a known-good state.</b><br>
  Versioned seed sets, one-command resets, pre-call health checks and a stale report,<br>
  for demo environments on Docker, Kubernetes, EKS and EC2.
</p>

<p align="center">
  <a href="https://github.com/dboudreau00/greenroom/actions/workflows/ci.yml"><img src="https://github.com/dboudreau00/greenroom/actions/workflows/ci.yml/badge.svg" alt="ci"></a>
  <a href="https://github.com/dboudreau00/greenroom/releases"><img src="https://img.shields.io/github/v/release/dboudreau00/greenroom?include_prereleases&color=22c55e" alt="release"></a>
  <img src="https://img.shields.io/github/go-mod/go-version/dboudreau00/greenroom" alt="go version">
  <a href="LICENSE"><img src="https://img.shields.io/github/license/dboudreau00/greenroom" alt="license"></a>
</p>

<p align="center">
  <img src="docs/screenshots/environment.png" width="900" alt="An environment in the Greenroom portal: readiness, pinned and applied seed set, uptime, and the dependency table with sparklines">
</p>

## Tour

Connecting what you run, templates, personalization, demo bookings, debriefs and seed versioning, on seeded sample data.

<p align="center">
  <a href="docs/screenshots"><img src="docs/screenshots/tour.webp" width="900" alt="Greenroom tour: overview, connecting an environment, the first snapshot, opening a database in a desktop tool, templates, a personalized environment, brand kits, the demo tracker, a demo journal, a debrief, the gaps board, insights and a seed set comparison"></a>
</p>

<details>
<summary>All screenshots</summary>

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/tour-overview.png" width="430" alt="Overview"><br>Overview: readiness, upcoming demos and debriefs waiting</td>
    <td width="50%"><img src="docs/screenshots/tour-new-environment.png" width="430" alt="New environment dialog"><br>Templates: pick the product and the modules the demo shows</td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/tour-connect.png" width="430" alt="Connect dialog"><br>Connect: paste an address or pick what was found, tested before it is saved</td>
    <td><img src="docs/screenshots/tour-first-snapshot.png" width="430" alt="A connected environment"><br>A connected environment, waiting for its first snapshot</td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/tour-open-in.png" width="430" alt="Open in menu"><br>Open a database in the tools on your desktop</td>
    <td><img src="docs/screenshots/tour-tools.png" width="430" alt="Tools page"><br>Tools: what was found on this machine</td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/tour-environment.png" width="430" alt="Environment page"><br>An environment built from a template, personalized for a prospect</td>
    <td><img src="docs/screenshots/tour-brands.png" width="430" alt="Brand kits"><br>Brand kits fetched from a prospect's link</td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/tour-personalized-app.png" width="430" alt="Personalized demo app"><br>The demo app after a reset for Larkspur</td>
    <td><img src="docs/screenshots/tour-demos.png" width="430" alt="Demo tracker"><br>Demo tracker: booked and past demos</td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/tour-demo.png" width="430" alt="Demo page"><br>A demo with its journal</td>
    <td><img src="docs/screenshots/tour-debrief.png" width="430" alt="Debrief form"><br>Debrief: what landed, what broke, the gaps raised</td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/tour-gaps.png" width="430" alt="Gaps board"><br>Gaps board ranked by severity across prospects</td>
    <td><img src="docs/screenshots/tour-insights.png" width="430" alt="Debrief insights"><br>Debrief insights</td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/tour-seed-diff.png" width="430" alt="Seed set comparison"><br>Compare seed set versions</td>
    <td><img src="docs/screenshots/tour-setup.png" width="430" alt="First-run setup"><br>First run: pick the Docker engine, then the first environment</td>
  </tr>
</table>

</details>

## Install

Windows, in PowerShell:

```powershell
irm https://raw.githubusercontent.com/dboudreau00/greenroom/main/install.ps1 | iex
```

Linux and macOS:

```bash
curl -fsSL https://raw.githubusercontent.com/dboudreau00/greenroom/main/install.sh | sh
```

Both install for the current user without administrator rights, and check
the download against the release's checksums. On Windows you get a Start
menu entry and the `greenroom` command; start Greenroom and the portal opens
with a setup panel: pick the Docker engine it found (Docker Desktop, a
context, or Docker inside WSL), then connect what you run, start the bundled
example, or begin from a template. Elsewhere, run
`greenroom -C ~/greenroom serve --open`.

Download `install.ps1` to pass options: `-Autostart` to start the portal when
you sign in, `-Version v0.8.1`, `-Dir`, `-Workspace`, `-Uninstall`.

## The problem

A demo environment is a shared stage. Between calls, someone runs a
walkthrough and leaves orders behind. A container gets recreated and the
data goes with it. The SQL bastion gets stopped overnight to save money.
The seed script in the repo moves on to version 3 while the environment is
still running version 2. A certificate quietly expires. You find out on the
call, in front of the prospect.

Greenroom makes the state of a demo environment a versioned, checkable,
resettable thing.

## What it does

**Seed sets are code.** `environments/<env>/seeds/<persona>/v<N>/` holds a
manifest and its files: SQL, fixtures, scripts, HTTP calls. Personas are
whatever your motion needs (`cfo`, `retail-ops`, `healthcare`). Every file
is content hashed and the hash is recorded when the set is applied, so an
edit after the fact shows up as stale.

**One command resets to known good.** `greenroom reset <env>` probes and
heals, runs each dependency's reset strategy (Postgres template clone,
schema drop, Docker snapshot restore or recreate, Kubernetes rollout
restart, EC2 reboot, or your own script), applies the seed steps, verifies,
and records fingerprints. `greenroom snapshot` makes the restore fast by
cloning a Postgres database into a template, or committing a container with
its volumes archived.

**Pre-call check in seconds.** `greenroom check <env>` probes every
dependency in parallel: TCP ports, TLS expiry, HTTP endpoints, Postgres and
MySQL, Docker containers and their healthchecks, Kubernetes workloads, EC2
instances and their status checks, arbitrary commands. GREEN, AMBER or RED,
with exit codes to match, so it slots into a calendar hook or CI.

**It tells you what is stale, and why.** Never reset. Pinned v3 but v2
applied. Seed files changed since the reset (with the file list). Reset
older than the limit. Container or instance replaced underneath. A drift
check like `SELECT count(*) FROM orders` that no longer matches what the
reset left behind.

**Uptime and self-healing.** The portal's scheduler runs the same probes on
an interval. Every dependency gets 24 hour and 7 day uptime, an incident
list, and, when marked `autoHeal`, gets started, restarted or scaled back
without anyone watching.

## Connect what you already run

Paste a connection string, a URL, `host:port` or `user@host`, or pick from
what Greenroom finds: Docker engines and Compose projects (Docker Desktop,
contexts, and Docker inside WSL), Kubernetes contexts, AWS profiles, SSH
hosts, and the connections saved in MySQL Workbench, DBeaver and HeidiSQL.
Everything is tested first, then written as a normal environment.

```bash
greenroom connect                     # what is there to connect
greenroom connect project:shop https://shop.example.com --title "Shop demo"
greenroom open shop-demo db           # DBeaver, MySQL Workbench, psql, a shell, ...
```

A connected environment is only watched until you allow more; then
Postgres can be snapshotted and restored, containers restarted and
deployments rolled out. Passwords go to a git-ignored `secrets.env`, not to
`environment.json`. See [docs/CONNECT.md](docs/CONNECT.md).

## Start from a template

Pick the product type and the modules the call is going to show; Greenroom
writes the environment, a seed set per persona, the drift checks and the
verify queries for exactly those modules.

```bash
greenroom templates
greenroom new acme-crm --template saas-web --modules billing,support --persona cfo
docker compose -f environments/acme-crm/docker-compose.yml up -d
greenroom reset acme-crm
```

| Template | Product | Modules |
| --- | --- | --- |
| `saas-web` | SaaS web app on Docker Compose | accounts, billing, analytics, support, inventory |
| `warehouse-bastion` | Analytics warehouse behind an EC2 bastion | sales, marketing and finance marts |
| `k8s-microservices` | Commerce platform on Kubernetes or EKS | catalog, orders, payments, search |

Add your own under `templates/`; see [docs/TEMPLATES.md](docs/TEMPLATES.md).

## Personalize for the prospect

Fetch a brand kit from the prospect's website and reset the demo in their
name, colors and logo. Seed steps that set `personalize` get
`{{brand.name}}`, `{{brand.primary}}` and the rest, escaped for SQL, JSON,
HTML, CSS or a URL by where they land; an `asset` step drops the logo into
the app. Without a kit, the environment's house brand fills the same slots.

```bash
greenroom brand fetch https://larkspur.example
greenroom reset acme-crm --brand larkspur
```

The link fetcher only reaches public addresses on ports 80 and 443, checks
every address it dials, and refuses SVG that could run script. An edited
or deleted kit shows up in the stale report. See
[docs/PERSONALIZE.md](docs/PERSONALIZE.md).

## Book the demo, not just the environment

A booked demo ties a prospect, an environment, a seed set and a brand kit
to a time slot. Before the call the portal resets the environment for the
prospect and runs the pre-call check; while the demo is live it refuses
other resets unless someone overrides; afterwards it can reset back to the
pin. Every demo keeps a journal, and the tracker and an `.ics` feed show
what is coming.

```bash
greenroom book acme-crm --at "2026-11-20 15:00" --for 45m --title "Larkspur discovery" \
  --prospect Larkspur --persona cfo@v2 --brand larkspur --reset-after
greenroom demos
greenroom demo note 20261120-1500-3f9a --kind issue "Export took 40s on the orders page"
```

See [docs/DEMOS.md](docs/DEMOS.md).

## Debrief, then spec the gaps

After the call, a debrief records the rating, what landed, what fell flat,
what broke in the environment, competitors, next steps, and every gap the
prospect asked about, linked to a workspace gap registry. The gaps board
scores each gap by the highest severity each distinct prospect gave, so the
most requested gaps rise to the top, and exports them as a Markdown spec or
a CSV. Typing a gap title suggests similar ones to link instead of
duplicating; duplicates that slip through can be merged.

```bash
greenroom debriefs
greenroom debrief 20261120-1500-3f9a --rating 4 --highlights "Billing flow landed" \
  --gap "feature:high:Scheduled exports" --gap "environment:medium:Orders seed has no EMEA customers"
greenroom gaps export --format md --out gaps.md
```

See [docs/DEBRIEFS.md](docs/DEBRIEFS.md).

## Five minutes to green

```bash
greenroom init                                   # scaffold a workspace with the bundled example
docker compose -f environments/acme-demo/docker-compose.yml up -d
greenroom check acme-demo                        # GREEN / AMBER / RED, exit 0 / 1 / 2
greenroom snapshot acme-demo postgres            # capture the known-good template
greenroom reset acme-demo                        # restore it and apply the pinned seed set
greenroom stale acme-demo                        # what drifted since
greenroom serve --open                           # portal on http://127.0.0.1:8470
```

`greenroom serve --open` in an empty directory does the same from the
portal: its setup panel picks the Docker engine and starts the example. The
engine is saved as `dockerHost` in `greenroom.json`; with Docker inside WSL
and Greenroom on Windows that is `wsl://<distribution>`.

```
$ greenroom check acme-demo
GREEN  acme-demo  all 6 dependencies up, seed fresh (13ms)
  up  postgres       5ms  connected: PostgreSQL 16.15 (critical)
  up  db-container   1ms  running, healthy (critical)
  up  cache          1ms  running, healthy
  up  web            1ms  HTTP 200 (critical)
  up  web-container  1ms  running
  up  db-port        0s   port open
  seed fresh: cfo@v2

$ greenroom stale acme-demo
acme-demo: pinned cfo@v2, applied cfo@v2 at 2026-09-16 23:37
  [stale] postgres: orders is 14, expected 12 (value after the reset)
          fix: run: greenroom reset acme-demo
```

Binaries for Linux, macOS and Windows are on the
[releases page](https://github.com/dboudreau00/greenroom/releases), and a
container image at `ghcr.io/dboudreau00/greenroom`.

## Attach it to what you run

| Platform | Target kind | Probes | Reset and heal | Seed steps run |
| --- | --- | --- | --- | --- |
| Docker | `docker` (socket, npipe, tcp, tls, `ssh://`, `wsl://`) | container running and healthy | restart, recreate, snapshot restore; start, restart | docker exec |
| Kubernetes, EKS | `kubernetes` (kubeconfig with exec plugins, in-cluster, explicit token) | deployment, statefulset, daemonset, pod ready | rollout restart; scale | pod exec over WebSocket |
| EC2 | `aws` (env, profile with assume role, IRSA, task role, instance profile) | instance running and status checks | reboot; start | SSM Run Command |
| SSH host | `ssh` | command probes | command | ssh with stdin |
| Postgres, MySQL | direct DSN, or `via` any target above | connect and version | template, schema, script | driver, or psql / mysql on the far side |
| Anything with a port or URL | none needed | tcp, tls, http | command | local |

The Docker, Kubernetes, AWS and WebSocket clients are written in the repo
against the raw APIs. The binary has two dependencies, the Postgres and
MySQL drivers, builds without cgo, and cross-compiles everywhere Go does.

## The SQL bastion case

A warehouse behind a bastion that must stay up, seeded and checked without
the database ever being reachable from where Greenroom runs:

```json
{
  "name": "warehouse-demo",
  "pin": { "persona": "analyst", "version": 3 },
  "staleAfter": "72h",
  "targets": { "aws": { "kind": "aws", "region": "us-east-1" } },
  "dependencies": [
    { "name": "sql-bastion", "kind": "ec2", "target": "aws", "instanceId": "i-0123456789abcdef0",
      "critical": true, "heal": { "action": "start" }, "autoHeal": true },
    { "name": "warehouse", "kind": "postgres", "critical": true,
      "via": { "target": "aws", "instanceId": "i-0123456789abcdef0", "tool": "psql", "dsn": "postgres://demo@warehouse.internal/demo" },
      "reset": { "strategy": "schema" },
      "drift": [ { "name": "orders", "query": "SELECT count(*) FROM orders" } ] },
    { "name": "app", "kind": "http", "url": "https://demo.example.com/healthz", "critical": true },
    { "name": "cert", "kind": "tls", "address": "demo.example.com:443", "warnDays": 21 }
  ]
}
```

The bastion is probed every minute and charted. A stopped instance is
started automatically. Seed SQL and drift queries run through `psql` on the
bastion via SSM Run Command, streamed on stdin, nothing written to disk.
The same `via` block works with a Docker container, a Kubernetes pod or an
ssh host.

## The portal

`greenroom serve` hosts a token-protected UI over the same engine. Connect
an environment, open its dependencies in desktop tools, one-click pre-call
check, a reset dialog with persona and version, heal and snapshot
buttons per dependency, a seed set browser that compares versions and
creates the next one, live run logs over server-sent
events, and a JSON API for automation.

It ships inside the binary: no build step, no bundler, no CDN for anything
but the two fonts. Dark and light themes follow the system setting and can
be toggled, every colour and motion value is a CSS custom property, and the
decorative animation turns itself off under `prefers-reduced-motion`.

<p align="center">
  <img src="docs/screenshots/check.png" width="880" alt="Pre-call check result: every dependency up, nothing stale">
</p>

<p align="center">
  <img src="docs/screenshots/stale.png" width="880" alt="Stale report: orders is 14, expected 12, with the applied record, fingerprints and baselines">
</p>

<p align="center">
  <img src="docs/screenshots/run.png" width="880" alt="A reset run: steps with timings on the left, the streamed log on the right">
</p>

## CLI

| Command | What it does | Exit codes |
| --- | --- | --- |
| `greenroom check <env>` | Probe every dependency, record samples, report readiness and staleness | 0 green, 1 amber, 2 red |
| `greenroom stale <env>` | Compare pin, applied record, fingerprints and drift checks | 0 fresh, 1 stale |
| `greenroom reset <env> [persona@vN] [--brand slug] [--override]` | Reset strategies, seed steps, verify, record; personalized for a brand kit | 0 ok, 1 failed |
| `greenroom snapshot <env> <dep>` | Capture a Postgres template or a Docker commit with volumes | |
| `greenroom heal <env> <dep>` | Run a dependency's heal action and re-probe | |
| `greenroom connect [what...] [--name n] [--to env] [--allow-changes] [--dry-run]` | Attach what already runs, or list what was found | 0 all up, 1 something down |
| `greenroom open <env> [dependency] [--with tool]` | Open a dependency, or the environment's folder, in a desktop tool | |
| `greenroom tools` | Desktop tools found on this machine | |
| `greenroom new <env> --template t [--modules a,b]` | Create an environment from a template | |
| `greenroom templates [name]` | Templates, their modules, personas and params | |
| `greenroom brand fetch <url> [--slug s] [--name n] [--replace]` | Build a brand kit from a prospect's site | |
| `greenroom brands`, `brand show`, `brand set`, `brand asset`, `brand rm` | List, inspect, edit, extend and delete brand kits | |
| `greenroom book <env> --at time --for 45m --title t` | Book a demo; the portal prepares it before the start | |
| `greenroom demos [--past\|--all]`, `demo show`, `demo note`, `demo set`, `demo cancel`, `demo log` | Demo tracker and journal from the shell | |
| `greenroom debrief <id> --rating 4 [--gap "kind:severity:title"]`, `debriefs [--since 30d]` | Write a demo's debrief; the queue and insights | |
| `greenroom gaps`, `gaps show`, `gaps set`, `gaps merge`, `gaps export [--format md\|csv]` | The gaps board, edits, merges, spec export | |
| `greenroom seeds diff <env> <from> <to> [--stat] [--json]` | Compare two seed sets: files, line diffs, steps and verify checks | 0 identical, 1 different |
| `greenroom seeds bump <env> <persona> [--from vN] [--title t] [--pin]` | Copy a seed set to the next version, comments kept; optionally pin it | |
| `greenroom seeds <env>`, `envs`, `targets`, `validate` | Listings and config checks | |
| `greenroom serve [--open]` | Portal, API and the background prober | |
| `greenroom init` | Scaffold a workspace with the bundled example | |

Every command takes `--json`. `-C dir` points at the workspace.

## Deploy

| Where | Files |
| --- | --- |
| Docker Compose next to the demo stack | [deploy/compose](deploy/compose/docker-compose.yml) |
| Kubernetes, with a least-privilege Role | [deploy/kubernetes](deploy/kubernetes/README.md) |
| EKS with IRSA | [deploy/eks](deploy/eks/README.md) |
| EC2 with systemd, instance profile and a scoped IAM policy | [deploy/ec2](deploy/ec2/README.md) |

Set `GREENROOM_TOKEN`. Without a token the portal only binds to loopback and
refuses requests from other sites.
DSN passwords and authorization headers never appear in API responses or
run logs.

## Documentation

- [docs/CONNECT.md](docs/CONNECT.md): connecting what you run, saved connections, desktop tools
- [docs/CONFIG.md](docs/CONFIG.md): every field of the workspace, environment, target and dependency files
- [docs/SEEDS.md](docs/SEEDS.md): the seed set format, step kinds, what a reset does, the stale rules
- [docs/TEMPLATES.md](docs/TEMPLATES.md): environment templates, product modules, writing your own
- [docs/PERSONALIZE.md](docs/PERSONALIZE.md): brand kits, the link fetcher, brand placeholders and their escaping
- [docs/DEMOS.md](docs/DEMOS.md): booked demos, the scheduler timeline, live protection, the journal, tracker and calendar
- [docs/DEBRIEFS.md](docs/DEBRIEFS.md): debriefs, the gap registry, scores, merging, insights, Markdown and CSV export
- [docs/DEPLOY.md](docs/DEPLOY.md): hosting, security model, upgrades
- [docs/API.md](docs/API.md): the HTTP API and server-sent events
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): how the packages fit together

## Build

Go 1.26 or newer, no cgo.

```bash
make            # vet, test, build/greenroom
make linux      # cross compile
make docker     # container image
```

On Windows: `.\build.ps1` (add `-All` to cross compile).

## License

MIT.
