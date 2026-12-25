# Connecting what you already run

`Connect environment` in the portal, or `greenroom connect`, turns a
database, a site, a container or a cluster workload into an environment.
Everything is tested before anything is written, and nothing about the
connected systems changes.

```bash
greenroom connect                                   # what was found on this machine
greenroom connect project:shop                      # a Compose project, every container
greenroom connect 'postgres://app:pw@db.example.com/shop' https://shop.example.com
greenroom connect k8s:demo/shop/deployment/web --to shop    # add to an environment
greenroom connect container:shop-db --dry-run       # test only
```

## What can be connected

| Paste or pick | Becomes |
| --- | --- |
| `postgres://`, `mysql://`, `mariadb://`, a `jdbc:` URL, `host=... dbname=...`, `user:pw@tcp(host)/db` | A database dependency that signs in |
| `http://`, `https://` | A page check; for https also a certificate check. A page that answers 401 or 403 is expected to keep doing so |
| `host:port` | An open port check |
| `user@host`, `ssh://user@host:port`, `ssh -p 2222 -i key user@host` | An ssh target and a check that it answers |
| A container | Its state. A Postgres, MySQL or MariaDB image is also queried with the client inside it, using the image's own variables, so no password is asked for or stored. A published port that answers HTTP becomes a page check |
| A Compose project | Every container. A one-shot job that ended well is left out |
| A Kubernetes workload | Its rollout, and its database when the image is one |
| An EC2 instance | Its state and status checks |
| A connection saved in MySQL Workbench, DBeaver, HeidiSQL or the Postgres password file | A database dependency |

Link-local and cloud metadata addresses are refused.

## Where it looks

- **Docker**: the default engine, every `docker context`, and on Windows
  the engine inside each running WSL distribution. An engine that does not
  answer within 8 seconds is named instead of holding up the rest.
- **Kubernetes** contexts of `kubectl`, and the cluster Greenroom runs in.
- **AWS** profiles of the shared config files.
- **Saved connections, `~/.ssh/config` hosts and listening ports**, only for
  a browser on the machine Greenroom runs on.

Saved connections come without their passwords; Greenroom does not read or
decrypt a password another tool stored. A connection the tool makes through
an SSH tunnel is listed but not connected. pgAdmin and DataGrip keep
theirs in formats Greenroom does not read.

## Watching, or healing and resetting

By default a connected environment is only watched: no heal actions, no
reset strategies, no seed set. It is GREEN when everything is up.

`Let Greenroom heal and reset these` (`--allow-changes`) adds:

- `start` for containers and instances, `rollout-restart` for workloads;
- a restart of containers and a rollout of deployments on reset;
- a snapshot and restore of Postgres databases, by cloning.

and a first seed set, `baseline@v1`, that waits for everything and checks
that each database answers. Add steps to it to load demo data; see
[SEEDS.md](SEEDS.md). Take the first snapshot while the data looks right:

```bash
greenroom snapshot shop db
greenroom reset shop
```

A reset without a snapshot is refused and the database is left alone. MySQL
databases stay watched only, since there is no snapshot to restore, and so
does the server's own `postgres` database.

Worth knowing:

- The snapshot is a template database on the same server, named
  `<db>_<env>_golden`. It takes as much room as the database, and the user
  needs `CREATEDB` and the right to end other sessions on the database.
- A reset also restarts every connected container that is not a database.
  Remove `reset` from a dependency in `environment.json` to leave it running.
- Something that is already in the environment is not added twice.
- A site with a certificate the machine does not trust is down. Set
  `"insecure": true` on the dependency to accept it.
- A URL is stored as pasted, query string included. Keep keys out of it.

## Passwords

A password in a pasted connection string goes to
`environments/<name>/secrets.env`, readable by its owner only and listed in
the `.gitignore` next to it. `environment.json` holds a placeholder:

```json
"dsn": "postgres://app:${SHOP_PASSWORD}@db.example.com:5432/shop"
```

To keep it in the process environment instead, delete the line from
`secrets.env` and set the variable, percent-encoded, where Greenroom runs.

`secrets.env` does not travel with git. On another machine `greenroom
validate` names every placeholder that nothing sets. On Windows the file is
protected by the folder's permissions, not by its own. From the command
line, `--password-env VAR` reads the password for a saved connection, or for
an address without one, from a variable.

## Opening things in desktop tools

`Open in` on a dependency, or `greenroom open <env> <dependency>`, lists the
installed tools that can open it. `greenroom tools` and the portal's Tools
page show what was found.

| Tool | Opens | Gets |
| --- | --- | --- |
| MySQL Workbench | MySQL | user, host, port |
| DBeaver, HeidiSQL | Postgres, MySQL | user, host, port, database |
| TablePlus | Postgres, MySQL | the same on macOS; elsewhere the app only |
| pgAdmin 4, DataGrip, Beekeeper Studio | databases | the app only |
| `psql`, `mysql` | databases | signed in, in a terminal window |
| Docker CLI, or Docker in WSL | containers | SQL prompt, shell, log |
| `kubectl`, k9s, Lens | workloads | shell and logs; k9s in the namespace; Lens the app only |
| AWS CLI | EC2 | a Session Manager shell |
| SSH, PuTTY, WinSCP | ssh targets | user, host, port |
| VS Code, the file manager | the environment's files | the folder |

Tools that open a window ask for the password themselves. Greenroom never
puts one in a command line, where other programs can read it; `psql` and
`mysql` get it through their environment. A container's published port is
used for tools that can not go through `docker exec`.

A tool is started only when the portal listens on loopback and the request
comes from this machine without a proxy in between. The client names a
tool from the catalog; the program and its arguments come from Greenroom
and the environment file. `"desktopTools": false` in `greenroom.json` turns
it off.
