# Monitoring stack

Self-hosted monitoring for the apps that Dokploy runs, first POII (WB-DevWorld/POII, ADR-0015 §8). One repository,
two Dokploy services of type **Docker Compose**:

| Part | Runs on | Compose path | Job |
|---|---|---|---|
| `monitoring/` | the monitoring server (OVHcloud d2-4, a remote server in Dokploy) | `./monitoring/compose.yaml` | Stores the metrics for 30 days, evaluates the alert rules, sends alert email and the heartbeat, shows the dashboards, and checks the public addresses from outside. |
| `agent/` | each app server (first: the shared Hetzner server) | `./agent/compose.yaml` | Reads the server, its containers and the apps, and sends everything to the monitoring server. It accepts no connections. |

No server address, password or token is in this repository. Every setting is an environment variable, explained in
`monitoring/.env.example` and `agent/.env.example`, and set in the service's **Environment** tab in Dokploy.

## What runs where

```
 App server (Hetzner), Dokploy service from agent/            Monitoring server (OVH), Dokploy service from monitoring/
 nothing published, outbound only                             only Traefik (80/443) is reachable

  node-exporter ---------+                                     Traefik  https://GRAFANA_HOST/
  cadvisor --------------+                                       |-- /api/v1/write (POST, basic auth) --> write-gateway --+
  poii-staging-relay ----+--> agent ======= HTTPS POST =========>                                                        |
    (joins POII staging's   (Prometheus     remote write           '-- everything else --> grafana --+                   |
     private network;        --agent)       basic auth                                               v                   v
     reads /metrics with                                                                         prometheus <------------+
     the bearer token)                                                                            |   |  ^
  poii-staging-postgres -+  (optional)                                     alertmanager <---------+   |  +-- blackbox: HTTPS checks of
                                                                             |    |                   |      /health/ready and Grafana
                                                                    SMTP email    healthchecks.io     +-- node-exporter
                                                                                  (Watchdog heartbeat)
```

### Monitoring server (`monitoring/compose.yaml`)

| Service | Image (pinned by version and digest) | What it does |
|---|---|---|
| `prometheus` | `prom/prometheus:v3.16.0` + config | Receives the agents' data (`--web.enable-remote-write-receiver`), reads blackbox, node-exporter and Alertmanager, keeps 30 days and at most 12 GB, evaluates the rules in `monitoring/prometheus/rules/`. Internal network only. |
| `alertmanager` | `prom/alertmanager:v0.35.1` + config | Sends plain-text alert email over SMTP; sends the always-firing `Watchdog` alert to `HEARTBEAT_URL` (healthchecks.io). |
| `grafana` | `grafana/grafana:13.3.2` + provisioning | Dashboards at `https://${GRAFANA_HOST}/`. Data sources and the four dashboards are provisioned from this repository and read-only. No anonymous access, no sign-up, admin password from the environment, no calls home. |
| `blackbox` | `prom/blackbox-exporter:v0.29.1` + config | Checks each address in `PROBE_URLS` and Grafana's own `https://${GRAFANA_HOST}/api/health` from outside: answer 200, valid certificate, days until it expires. Also reads the alarm pages in `ALARM_URLS`. |
| `node-exporter` | `prom/node-exporter:v1.13.1` | CPU, memory and disks of the monitoring server. |
| `write-gateway` | `nginx:1.30.8-alpine` + config | The only way from the internet to Prometheus: `POST https://${GRAFANA_HOST}/api/v1/write` with basic auth. Anything else gets 401, 403 or 404. |
| `backup-watcher` | `python:3.13-alpine` + script | Optional (profile `backups`): reads the age and size of the newest backup in each watched Backblaze folder, see "Missing backups". |
| `glitchtip` | `glitchtip/glitchtip:6.2.6` | Optional (profile `errors`): error tracking at `https://${ERRORS_HOST}/`, see "Error tracking". |
| `glitchtip-db` | `postgres:18.7-alpine` | Optional (profile `errors`): GlitchTip's own database, on a private network with GlitchTip only. |
| `umami` | `umamisoftware/umami:3.5.1` + start script | Optional (profile `visits`): visit statistics at `https://${VISITS_HOST}/` for every shop and app, see "Visit statistics". |
| `umami-db` | `postgres:18.7-alpine` | Optional (profile `visits`): Umami's own database, on a private network with Umami and its clean-up only. |
| `umami-cleanup` | `postgres:18.7-alpine` + script | Optional (profile `visits`): deletes visit records past `UMAMI_RETENTION_MONTHS` once a day. |

### App server (`agent/compose.yaml`)

| Service | Image | Profile | What it does |
|---|---|---|---|
| `agent` | `prom/prometheus:v3.16.0` + config, run with `--agent` | always | Scrapes everything below every 30 s and sends it with `remote_write` (basic auth). Keeps up to 6 hours while the monitoring server cannot be reached. Listens on 127.0.0.1 inside its own container only. |
| `node-exporter` | `prom/node-exporter:v1.13.1` | always | CPU, memory and disks of the server. |
| `cadvisor` | `ghcr.io/google/cadvisor:v0.61.1` | always | CPU, memory, network, restarts and out-of-memory kills of every container on the server. Read-only mounts, not privileged. |
| `poii-staging-relay` | `nginx:1.30.8-alpine` + config | `poii-staging` | Joins POII staging's private network and passes `GET /metrics` to `poii-api-internal:3001`. |
| `poii-production-relay` | same | `poii-production` | The same for production. |
| `poii-staging-postgres` | `prometheuscommunity/postgres-exporter:v0.21.1` | `poii-staging-db` | Optional: PostgreSQL statistics of staging, through a read-only role. |
| `poii-production-postgres` | same | `poii-production-db` | The same for production. |
| `matlao-production-relay` | `nginx:1.30.8-alpine` + config | `matlao-production` | On Matlao production's app server: joins its private network and passes `GET /api/metrics` to `api:3001`. |
| `matlao-production-postgres` | `prometheuscommunity/postgres-exporter:v0.21.1` | `matlao-production-db` | On its database server: PostgreSQL statistics, through a read-only role. |

The optional services are Compose profiles, switched on with `COMPOSE_PROFILES` in the agent's Environment (for
example `COMPOSE_PROFILES=poii-staging`). The agent reads the same list and scrapes exactly what runs.

Every series carries a `server` label (`AGENT_SERVER_NAME` on an app server, `monitoring` on the monitoring
server). POII's and Matlao's series also carry `environment` (POII's alert rules group by it) and `env` with the same value.

## Memory

ADR-0015 §8 asks for the memory of each tool before it is added. Every service has a hard `mem_limit` and a `cpus`
limit; each can be changed in the Environment tab (names in the `.env.example` files). A container that reaches its
limit is stopped by the kernel and restarted, and `ContainerOutOfMemory` emails about it.

"Measured" is `docker stats` during the local end-to-end test on 2026-12-02 (Docker Desktop, small test load, about
25 containers). After a day of real use, the "Memory of the monitoring programs" and "Memory against the container's
limit" panels of the *Host and containers* dashboard show the real figures.

**Monitoring server** (OVH d2-4, about 3.7 GiB):

| Service | Limit | CPUs | Measured |
|---|---:|---:|---:|
| prometheus | 640 MB | 1.0 | 49–59 MiB (grows with the number of series; Prometheus 3 sets its Go memory limit from the container limit) |
| grafana | 448 MB | 0.5 | 229–261 MiB |
| alertmanager | 64 MB | 0.25 | 14–15 MiB |
| blackbox | 48 MB | 0.25 | 6–9 MiB |
| node-exporter | 48 MB | 0.25 | about 8 MiB |
| write-gateway | 32 MB | 0.25 | 2.4–2.6 MiB |
| **Total** | **1280 MB** | | **about 310–355 MiB** |
| glitchtip (profile `errors`) | 512 MB | 0.5 | about 178 MiB idle (measured locally on 2026-12-02, right after its first start) |
| glitchtip-db (profile `errors`) | 192 MB | 0.5 | about 60 MiB idle |
| **Total with error tracking** | **1984 MB** | | **about 550–600 MiB** |
| umami (profile `visits`) | 512 MB | 0.5 | about 150–180 MiB (measured locally on 2026-12-24, right after its first start, a handful of page views) |
| umami-db (profile `visits`) | 192 MB | 0.5 | about 26–42 MiB |
| umami-cleanup (profile `visits`) | 32 MB | 0.25 | about 1 MiB between runs |
| **Total with error tracking and visits** | **2720 MB** | | **about 730–820 MiB** |
| backup-watcher (profile `backups`, on top of any total) | 64 MB | 0.25 | about 15 MiB (measured locally on 2026-12-28) |

Dokploy's Traefik and the operating system come on top. With error tracking that leaves well over 1.5 GB free. With
visit statistics as well, the limits together leave about 1 GB of the 3.7 GiB for them, if every service were at its
limit at once; look at *Host and containers* a day after switching visits on. Disk: Prometheus keeps
at most 12 GB (`PROMETHEUS_RETENTION_SIZE`); the images take about 2.8 GB (Grafana's alone is about 2 GB).

**App server** (agent):

| Service | Limit | CPUs | Measured |
|---|---:|---:|---:|
| agent | 96 MB | 0.25 | 42–47 MiB |
| cadvisor | 64 MB | 0.3 | 18–22 MiB (grows with the number of containers on the server) |
| node-exporter | 24 MB | 0.2 | 8–9 MiB |
| poii-staging-relay | 12 MB | 0.1 | 2.3–2.7 MiB |
| poii-production-relay | 12 MB | 0.1 | 2.3–2.7 MiB |
| poii-staging-postgres | 24 MB | 0.1 | 7–7.5 MiB |
| poii-production-postgres | 24 MB | 0.1 | 7–7.5 MiB |
| **Total, staging only** | **196 MB** | | **about 70–81 MiB** |
| **Total, all four POII profiles** | **256 MB** | | **about 90–102 MiB** |
| matlao-production-relay | 12 MB | 0.1 | 2–3 MiB |
| matlao-production-postgres | 24 MB | 0.1 | 7–8 MiB |
| **Total on Matlao's app, database and workers server** | **196, 208 and 184 MB** | | not measured as a whole |

## Choices and why

- **Prometheus in agent mode, not Grafana Alloy.** The agent is the same program, image and configuration language
  as the server, and `promtool check config --agent` checks it. It measured 42–47 MiB. Alloy would add a second
  tool with its own configuration language; its extra strengths (logs, traces) are not used here.
- **Push, not pull.** The app server only makes outbound HTTPS requests; nothing on it accepts connections. If the
  monitoring server is away, the agent keeps up to 6 hours and sends it later; the server accepts samples up to 6
  hours late (`out_of_order_time_window`).
- **A small nginx gateway in front of the remote-write receiver.** Prometheus has no login of its own. The gateway
  accepts only `POST /api/v1/write` with the right basic-auth header (built at start from the Environment), so the
  password never has to be written into a Traefik label as an htpasswd hash. Prometheus itself stays on an internal
  network. The route is in `compose.yaml` (labels on `write-gateway`), on the same host as Grafana, with a higher
  priority than Grafana's route.
- **One relay per POII environment.** Staging and production both call their API `poii-api-internal`; a container
  on both private networks could reach either one. Each relay joins exactly one environment's network, so the agent
  never confuses them and itself joins neither.
- **How the agent joins POII's network without changing POII.** Docker lets any container join an existing
  network by name. POII's Compose service creates `<Dokploy app name>_backend`; `agent/compose.yaml` declares it as
  an `external` network whose name comes from `POII_STAGING_NETWORK`, and only the relay (and the optional
  postgres_exporter) use it. POII's Compose file is untouched. If POII's service is ever deleted and created again,
  its network gets a new name: update `POII_STAGING_NETWORK` and redeploy the agent.
- **Configuration built into small images, not mounted.** Dokploy deletes and re-clones the checkout on every
  deploy, which would empty a folder mounted into a running container. Each service has a Dockerfile that copies
  its configuration onto the pinned upstream image (build context: the repository root).
- **Start scripts render the configuration.** Prometheus, Alertmanager and nginx cannot read environment variables
  in their configuration. Each start script (`shared/config-lib.sh`) checks the settings, writes the final file to
  `/tmp/rendered` (memory only) and puts passwords and tokens into separate files there that the programs read
  (`password_file`, `credentials_file`), so they never appear on a command line.
- **node_exporter without host networking.** It runs in its own network namespace and publishes nothing. Its
  network collectors would describe the container, not the host, so they are off; the network panel shows the sum
  of all containers' traffic from cAdvisor instead.
- **cAdvisor reads the kernel log** (`/dev/kmsg`, capability `SYSLOG`) to know which container ran out of memory.
  It runs with read-only mounts and without `privileged`. Its expensive per-container disk usage is off.
- **Heartbeat.** The `Watchdog` rule always fires and Alertmanager forwards it to healthchecks.io about every two
  minutes. If the monitoring server, Prometheus or Alertmanager stops, healthchecks.io notices the silence and
  emails. This is the one external uptime service, and it calls nothing on the servers.
- **Dashboards written for this stack.** They use its labels (`server`, `environment`) and POII's metric names
  (`docs/api.md` and `infra/monitoring/README.md` in POII). Community dashboards are not copied in. One can be
  imported in Grafana (Dashboards, New, Import), for example "Node Exporter Full", ID 1860 on grafana.com; it then
  lives in Grafana's database, not here. Check its licence before ever committing a copy to this repository.

## Setting it up (the owner's steps)

Do these in order. Until step 6 is done, some alerts about missing data are expected (see the end of this
section); they resolve themselves.

### 1. Prepare the OVH server in Dokploy

1. In Dokploy, **Settings, Remote Servers**: open the OVH server and click **Setup Server**. It installs Docker,
   creates `dokploy-network` and starts Traefik on that server.
2. Allow only ports 22, 80 and 443 in from the internet (OVH's network firewall, or `ufw` on the server). This
   stack publishes no port of its own.
3. Optional: remove HTTP/3 from Traefik on this server as was done on the app server (the `http3` lines in
   `/etc/dokploy/traefik/traefik.yml`, then restart Traefik), to avoid the same browser stall.

### 2. Create the monitoring service

1. In a Dokploy project (for example "Monitoring"): **Create Service, Compose**.
   - Server: the OVH server.
   - Compose type: **Docker Compose** (not Stack: Swarm ignores the memory limits).
   - Provider: GitHub, repository `WB-DevWorld/Monitoring-Stack`, branch `main`.
   - Compose path: `./monitoring/compose.yaml`.
2. In **Advanced**, leave **Isolated Deployment** off (Grafana and the gateway must be on `dokploy-network`) and
   add no **File Mounts** (they change how Dokploy starts Compose; the configuration is in the images).
3. **Environment**: paste `monitoring/.env.example` and fill it in:
   - `GRAFANA_ADMIN_PASSWORD`, `GRAFANA_SECRET_KEY`, `REMOTE_WRITE_PASSWORD`: each the output of
     `openssl rand -hex 32`. Keep `REMOTE_WRITE_PASSWORD` at hand for step 5.
   - `SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `ALERT_EMAIL_FROM`, `ALERT_EMAIL_TO`.
   - Leave `HEARTBEAT_URL` empty until step 7.
4. **Deploy**. The first deploy pulls and builds images that take about 2.8 GB on disk; it takes a few minutes.

### 3. Add the domain

In the monitoring service, **Domains, Add Domain**: host `ops.cetechbpa.com`, path `/`, container port `3000`,
service `grafana`, HTTPS on, certificate **Let's Encrypt**. Save and **Deploy** again (Dokploy writes the routing at
deploy time). The remote-write path needs no entry here; its route is in `compose.yaml`.

### 4. DNS record in Cloudflare

In Cloudflare, zone `cetechbpa.com`, **DNS, Add record**: type `A`, name `ops`, the OVH server's public IPv4
address, proxy status **DNS only** (grey cloud). Doing this before step 3 is just as good.

Traefik asks Let's Encrypt for the certificate once the name points at the server. If it tried earlier, deploy the
monitoring service once more. Check: `https://ops.cetechbpa.com/` shows Grafana's login page with a valid
certificate; sign in with `GRAFANA_ADMIN_USER` and `GRAFANA_ADMIN_PASSWORD`. **Dashboards, Monitoring** has the
four dashboards; *Probes and certificates* shows Grafana and POII staging answering.

### 5. The agent on the Hetzner server

1. Find POII staging's private network: in Dokploy, POII staging's Compose service, **General**, note the **App
   Name**; the network is `<App Name>_backend`. On the server, `docker network ls --filter name=_backend` lists it.
2. Make the staging metrics token now (it is needed in step 6 too): `openssl rand -hex 32`.
3. **Create Service, Compose**: server the Hetzner server, type **Docker Compose**, same repository and branch,
   compose path `./agent/compose.yaml`. Isolated Deployment off, no File Mounts, no domain.
4. **Environment**: paste `agent/.env.example` and fill in:
   - `AGENT_SERVER_NAME=hetzner-app` (or another name for this server).
   - `REMOTE_WRITE_URL=https://ops.cetechbpa.com/api/v1/write`.
   - `REMOTE_WRITE_USERNAME` and `REMOTE_WRITE_PASSWORD`: the same values as in the monitoring service.
   - `COMPOSE_PROFILES=poii-staging`, `POII_STAGING_NETWORK=<App Name>_backend`,
     `POII_STAGING_METRICS_TOKEN=<the token>`.
5. **Deploy**. Within a minute *Host and containers* shows the server `hetzner-app`.

Until step 6, POII answers the agent with 404 (no token set) and `PoiiApiDown` emails after 2 minutes. To avoid
that, do step 6 right away, or deploy the agent first with `COMPOSE_PROFILES=` empty and set it to `poii-staging`
after step 6. POII needs a version with `GET /metrics` (POII PR #154).

### 6. The token in POII

In Dokploy, POII staging's Compose service, **Environment**: add `POII_METRICS_TOKEN=<the same token>` and save,
then **Deploy** POII staging (POII's `docs/runbooks/monitoring.md`). The token must be at least 32 characters,
or POII's API refuses to start. Check: the *POII overview* dashboard, environment `staging`, shows requests and
the running version.

If `PoiiApiDown` keeps firing, run this on the app server (Dokploy, server terminal). It prints the token's
length and an HTTP status, never the token. Replace the two app names with yours:

```sh
A=poii-monitoring-agent-t0hoo2; P=poii-staging-r1nyqs
docker exec $P-api-1 sh -c 'echo "token length: ${#POII_METRICS_TOKEN}"'
R=$(docker inspect $A-poii-staging-relay-1 --format '{{range $k,$v := .NetworkSettings.Networks}}{{if eq $k "'$A'_exporters"}}{{$v.IPAddress}}{{end}}{{end}}')
docker exec $A-agent-1 sh -c "wget -S -O /dev/null --header \"Authorization: Bearer \$(cat /tmp/rendered/tokens/POII_STAGING_METRICS_TOKEN)\" http://$R:3001/metrics 2>&1 | head -2"
```

- `token length: 0`: POII's API has no token. Fix the Environment line's name, save, and **Deploy** POII.
- `404`: the same cause.
- `401`: the two tokens differ.
- `200 OK`: the alert clears within a few minutes.

The relay is addressed by its IP because busybox `wget` in the agent image may not resolve its name. Prometheus
itself resolves it.

### 7. The heartbeat check (healthchecks.io)

1. In healthchecks.io, create a check, for example "ops monitoring heartbeat": schedule **Simple**, period
   **5 minutes**, grace **5 minutes**, notification by email.
2. Copy its ping URL (`https://hc-ping.com/<uuid>`) into `HEARTBEAT_URL` in the monitoring service's Environment
   and **Deploy**. Within two minutes the check shows its first ping. Treat the URL like a password.

### 8. Send a test alert

Open a shell in the Alertmanager container (Dokploy's terminal for the monitoring service's `alertmanager`
container, or over SSH `docker exec -it $(docker ps -q --filter name=alertmanager) sh`) and run the command
below. These images have no `bash`: in Dokploy's terminal choose **sh**, or it fails with `exec: "bash":
executable file not found`. The same holds for every container in this repository.

```sh
amtool alert add --alertmanager.url=http://localhost:9093 alertname=TestAlert severity=warning \
  --annotation='summary="Test alert: email works"' \
  --annotation='description="Sent by hand to check the email settings."'
```

Within a minute an email "[ALERT] Test alert: email works" arrives at `ALERT_EMAIL_TO`; about 5 minutes later a
"[RESOLVED]" one follows. If nothing comes, the alertmanager container's log (Dokploy, **Logs**) shows the SMTP
error.

### Expected alerts while setting up

- `NoAgentData` (critical): from about 5 minutes after step 2 until step 5.
- `PoiiMetricsMissing`: until the agent reads POII (steps 5 and 6).
- `PoiiApiDown`: between steps 5 and 6, as described there.
- Alertmanager's log warns that `HEARTBEAT_URL` is empty until step 7.

## PostgreSQL monitoring role (optional)

postgres_exporter reads PostgreSQL's statistics views (connections, transactions, locks, database size), never the
contents of POII's tables: the role below has `pg_monitor` and no right to read any table. Run this once per
environment, in a `psql` session as the database owner (Dokploy, POII staging, the `db` container's terminal:
`psql -U poii -d poii`), with a new password from `openssl rand -hex 32` (letters and digits only, so the connection
string needs no escaping):

```sql
CREATE ROLE poii_monitor WITH LOGIN PASSWORD '<password>' CONNECTION LIMIT 3;
GRANT pg_monitor TO poii_monitor;
GRANT CONNECT ON DATABASE poii TO poii_monitor;
ALTER ROLE poii_monitor SET default_transaction_read_only = on;
ALTER ROLE poii_monitor SET statement_timeout = '10s';
```

Then, in the agent's Environment:

```
COMPOSE_PROFILES=poii-staging,poii-staging-db
POII_STAGING_POSTGRES_DSN=postgresql://poii_monitor:<password>@poii-db-internal:5432/poii?sslmode=disable
```

and **Deploy** the agent. `PostgresDown` and `PostgresConnectionsHigh` then apply. The role belongs to the database
server, not to POII's migrations or its `pg_dump` backups: after restoring into a new database server, create it
again. To remove it: `DROP ROLE poii_monitor;`.

## POII production, later

When POII production exists:

1. Agent Environment: add `poii-production` to `COMPOSE_PROFILES`; set `POII_PRODUCTION_NETWORK` (its App Name plus
   `_backend`) and `POII_PRODUCTION_METRICS_TOKEN` (a new token, not staging's). Optionally `poii-production-db` and
   `POII_PRODUCTION_POSTGRES_DSN` with a role made in production's database.
2. POII production's Environment: `POII_METRICS_TOKEN=<that token>`; deploy POII production.
3. Monitoring Environment: add `https://poii.cetechbpa.com/health/ready` to `PROBE_URLS`.
4. Deploy the agent and the monitoring service.

## Matlao production, later

Matlao will have a server for web and API, one for its PostgreSQL and one for its worker, for speed and without spare
copies (WB-DevWorld/ContentDomains, `docs/PRODUCTION-SPLIT.md`). Everything here is prepared and off: nothing is read until
the steps below, and the rules stay quiet without data. They need the owner's yes.

1. Make a metrics token, `openssl rand -hex 32`, and put it in Matlao production's own settings as
   `MATLAO_METRICS_TOKEN`; recreate its API.
2. In Matlao's database, as its administrator, a role that reads statistics and no table (password: `openssl rand -hex 32`).
   Create it again after restoring into a new database server:

   ```sql
   CREATE ROLE matlao_monitor WITH LOGIN PASSWORD '<password>' CONNECTION LIMIT 3;
   GRANT pg_monitor TO matlao_monitor;
   GRANT CONNECT ON DATABASE matlao TO matlao_monitor;
   ALTER ROLE matlao_monitor SET default_transaction_read_only = on;
   ALTER ROLE matlao_monitor SET statement_timeout = '10s';
   ```

3. On each server an agent as in "Adding another server", with a name of its own:

   | `AGENT_SERVER_NAME` | `COMPOSE_PROFILES` | Also set |
   |---|---|---|
   | `matlao-app` | `matlao-production` | `MATLAO_PRODUCTION_NETWORK`, `MATLAO_PRODUCTION_METRICS_TOKEN` |
   | `matlao-database` | `matlao-production-db` | `MATLAO_PRODUCTION_NETWORK`, `MATLAO_PRODUCTION_POSTGRES_DSN` |
   | `matlao-workers` | empty | nothing |

   Whether Dokploy manages these servers is the owner's decision and still open. If it does, the settings go into the
   agent's Environment there, as in "Adding another server". If not, put them in `agent/.env` (mode 600) of a checkout there and run
   `docker compose -f agent/compose.yaml up -d --build` in it.
4. Monitoring service: deploy it for the rules and the dashboard. Add Matlao's public health address to `PROBE_URLS`
   only after the move.
5. Check: *Matlao overview* shows the API and the database answering. Then prove one email: stop Matlao's API for three
   minutes before it has visitors, and `MatlaoApiDown` arrives.

To switch it off: remove the agents, and silence `AgentSilent` for the three names as described below.

## Adding another app

On a server that already runs the agent (example: an app `shop` with an environment `staging`, whose API is
`shop-api-internal:8080` on its private network and serves `/metrics` with a bearer token):

1. `agent/compose.yaml`: a relay with its own profile, and the app's network:
   ```yaml
   shop-staging-relay:
     <<: *relay
     profiles: [shop-staging]
     environment:
       RELAY_UPSTREAM: shop-api-internal:8080
       RELAY_PATH: /metrics
     networks: [exporters, shop-staging]
   ```
   ```yaml
   networks:
     shop-staging:
       external: true
       name: ${SHOP_STAGING_NETWORK:-shop-staging-network-not-set}
   ```
   If it needs a token, add `SHOP_STAGING_METRICS_TOKEN: ${SHOP_STAGING_METRICS_TOKEN:-}` to the agent's
   `environment`. Every variable whose name ends in `_METRICS_TOKEN` becomes the file
   `/tmp/rendered/tokens/<its name>`.
2. `agent/prometheus/scrape.d/shop.yml`: one job per environment, like `poii.yml` (`credentials_file:
   /tmp/rendered/tokens/SHOP_STAGING_METRICS_TOKEN`, `file_sd_configs` with `/tmp/rendered/targets/shop-staging.json`,
   and a relabel that sets one `job` name for all environments). Leave out `authorization` if the app needs none.
3. `agent/prometheus/targets/shop-staging.json`:
   `[{"targets": ["shop-staging-relay:3001"], "labels": {"environment": "staging", "env": "staging"}}]`, and
   `shop-staging.requires` with the line `SHOP_STAGING_METRICS_TOKEN` so the agent refuses to start without it.
4. Alert rules for the app: `monitoring/prometheus/rules/shop.yml` (every `*.yml` there is loaded). `TargetDown`,
   the container rules and the probes already cover it.
5. Its public health address: add it to `PROBE_URLS` in the monitoring service.
6. Run `scripts/validate.sh`, commit, then in Dokploy add the profile and variables to the agent and deploy it (and
   the monitoring service if rules or probes changed).

## Adding another server

1. Add the server to Dokploy and run **Setup Server**.
2. Create another Compose service from this repository on that server with the compose path `./agent/compose.yaml`
   (as in step 5): a new `AGENT_SERVER_NAME`, the same `REMOTE_WRITE_*` values, `COMPOSE_PROFILES` empty unless an
   app from `agent/compose.yaml` runs there.
3. It appears in *Host and containers* under its name, and `AgentSilent` watches it from its first data on.

On a server with many projects, Docker can run out of automatic network ranges. The deploy then stops with "all
predefined address pools have been fully subnetted". Use the compose path `./agent/compose.fixed-networks.yaml` there:
the same agent, with two fixed ranges (`AGENT_EGRESS_SUBNET` and `AGENT_EXPORTERS_SUBNET`). First check that nothing on
that server uses them: `docker network inspect $(docker network ls -q) --format '{{.Name}} {{.IPAM.Config}}'`.

`AgentSilent` remembers a server for 7 days. When a server is retired on purpose, silence it for that long:
`amtool silence add --alertmanager.url=http://localhost:9093 alertname=AgentSilent server=<name> --duration=7d
--comment="retired"` in the Alertmanager container.

### A server that several teams share

The same three steps, with these points. The server's owner agrees first, and the other
teams are told the time.

1. Before: note the free space (`df -h /`) and the number of running containers. The first deploy builds one small
   image on that server, so do it with more than 10 GB free and while no other build runs.
   If Docker has no free network ranges there, use `./agent/compose.fixed-networks.yaml`, as described above.
2. `AGENT_SERVER_NAME` is new and says what the server is, for example `shared-staging`. Leave `COMPOSE_PROFILES`
   empty: then no app's network is joined. Autodeploy off, no domain, no file mounts.
3. After: the same number of other teams' containers runs, and *Host and containers* shows the server with the same
   free space as `df -h /`.
4. More people who should get its alerts: `ALERT_EMAIL_TO` takes several addresses with commas between them, in the
   monitoring service's **Environment**. Every address gets every alert of every server.
5. Send the test alert of step 8. The server's team confirms that it arrived. An alert nobody receives is not an alert.

To undo it: delete the agent's Compose service in Dokploy, then silence `AgentSilent` as described above.

## Changing the host name

Everything on the monitoring side follows `GRAFANA_HOST`: Grafana's address, the remote-write route, the links in
alert emails and Grafana's own check. To move from `ops.cetechbpa.com` to another name:

1. Cloudflare: an `A` record for the new name, DNS only.
2. Monitoring service: **Domains**, change the host; **Environment**, `GRAFANA_HOST=<new name>`; **Deploy**.
3. Every agent: `REMOTE_WRITE_URL=https://<new name>/api/v1/write`; **Deploy**. Between steps 2 and 3 the agents
   keep their data (up to 6 hours) and send it afterwards.
4. `PROBE_URLS` only if it contains the old name. Delete the old DNS record when nothing uses it.

## Alerts

Every rule has a plain-words `summary` and `description`, which become the email. Email goes to `ALERT_EMAIL_TO`,
grouped by alert, server and environment; a firing alert is repeated every 6 hours and its resolution is sent too.

From `monitoring/prometheus/rules/general.yml` (written here):

| Alert | Severity | Fires when |
|---|---|---|
| Watchdog | none | Always; goes only to the heartbeat check, never by email. |
| HostDiskAlmostFull | warning | A disk of a server is more than 80% full, for 5 minutes. |
| HostDiskHoldBuilds | critical | Less than 10 GB (as `df -h` shows it) is free on a disk over 60 GB, for 2 minutes. On the main disk: start no build or deploy. On another disk: pause copies to it. |
| HostMemoryHigh | warning | More than 85% of a server's memory is in use, for 10 minutes. |
| HostCpuHigh | warning | More than 80% of a server's CPU (all cores together, averaged over 5 minutes) is busy, for 15 minutes. |
| HostOutOfMemoryKill | warning | The kernel stopped a process for lack of memory in the last 10 minutes. |
| ContainerRestarting | warning | A container was seen restarting at least twice in 15 minutes. |
| ContainerOutOfMemory | warning | A container reached its memory limit in the last 10 minutes. |
| TargetDown | warning | Something the agent or Prometheus reads (not POII's or Matlao's API) cannot be read, for 5 minutes. |
| AgentSilent | critical | An agent that sent data in the last 7 days has sent nothing for 5 minutes. |
| NoAgentData | critical | No agent at all has sent anything for 5 minutes. |
| ProbeFailing | critical | An address in `PROBE_URLS` (or Grafana's) has not answered 200 with a valid certificate, for 2 minutes. |
| CertificateExpiringSoon | warning | A checked certificate expires within 14 days. |
| PostgresDown | critical | postgres_exporter cannot connect, for 5 minutes. |
| PostgresConnectionsHigh | warning | More than 80% of the database's connections are open, for 10 minutes. |

From `monitoring/prometheus/rules/outages.yml` (written here), for a server that still answers while its containers or
disks go missing. They use only what the agent already collects:

| Alert | Severity | Fires when |
|---|---|---|
| ContainersStopped | critical | 5 or more containers fewer than usual are running (3, when that is more than a fifth), for 5 minutes. Usual: the number in most of the last 6 hours. |
| DockerRestarted | warning | Docker or the whole server restarted in the last 30 minutes, seen from the web proxy and the agent starting together. |
| HostDiskMissing | critical | A disk that was mounted in the last 7 days is gone, for 5 minutes. |

When Docker stops and nothing comes back, the agent is silent too, and `AgentSilent` reports it after about 5 minutes.
Never run `docker buildx history` on a shared server: it crashed Docker 28.5.0 on staging on 24 December 2026.

From `monitoring/prometheus/rules/backups.yml` (written here), only with the profile `backups` ("Missing backups"):

| Alert | Severity | Fires when |
|---|---|---|
| BackupMissing | critical | The newest file in a watched folder is older than its limit, or there is none, for 5 minutes. |
| BackupMuchSmaller | warning | The newest file is less than half the largest of the last two days, for 5 minutes. |
| BackupWatcherBlind | warning | The watcher has not reached Backblaze for more than an hour, for 15 minutes. `BackupMissing` waits meanwhile. |

From `monitoring/prometheus/rules/app-alarms.yml` (written here), for the pages in `ALARM_URLS`, where an app reports
its own alarm state (AccessLobby's `/health/alerts`, its ADR 036):

| Alert | Severity | Fires when |
|---|---|---|
| AppServerErrors | critical | The app reports too many server errors in the last 30 minutes. |
| AppFailedSignIns | warning | The app reports too many failed sign-ins in the last 30 minutes. |
| AppSignInsUnwatched | warning | The app has been unable to read its sign-in figures, for 10 minutes after it first says so. |

A page that is missing or down raises none of these; `ProbeFailing` covers the app through `PROBE_URLS`.

From `monitoring/prometheus/rules/matlao.yml` (written here), only once Matlao's profiles are on:

| Alert | Severity | Fires when |
|---|---|---|
| MatlaoApiDown | critical | The agent cannot read Matlao's API on its own server, for 2 minutes. |
| MatlaoDatabaseUnreachable | critical | The API cannot read the database, which is on another server, for 2 minutes. |
| MatlaoHighErrorRate | critical | More than 2% of the API's answers were server errors (5xx), for 5 minutes, from 100 requests in 10 minutes. |
| MatlaoJobsWaiting | warning | A background job has waited more than 20 minutes, for 5 minutes. |

From `monitoring/prometheus/rules/poii-alerts.yml` (POII's own rules, copied unchanged from POII; see below):

| Alert | Severity | Fires when |
|---|---|---|
| PoiiApiDown | critical | The agent cannot read POII's API, for 2 minutes. |
| PoiiMetricsMissing | warning | No POII metrics have arrived for 10 minutes. |
| PoiiHighErrorRate | critical | More than 1% of the API's answers in 5 minutes were server errors (5xx). |
| PoiiSlowResponses | warning | The 95th percentile response time is above 1.5 s (file transfers and AI runs left out). |
| PoiiBackupMissing | critical | No successful backup for more than 26 hours. |
| PoiiBackupFailed | critical | The last scheduled backup failed. |
| PoiiDiskFilling | warning | The disk holding POII's stored originals is more than 75% full. |
| PoiiJobsFailing | warning | A background job failed in the last hour. |
| PoiiJobsWaiting | warning | Jobs have waited more than 15 minutes. |
| PoiiAiSpendNearCap | warning | AI spend and reservations are above 80% of the month's cap. |
| PoiiMetricsPartUnreadable | warning | POII cannot read part of its own figures. |

From `monitoring/prometheus/rules/poii-targets.yml` (POII's ADR-0015 speed and error targets, copied unchanged from
POII; see below): the 7-day figures as recording rules `poii:..._7d`, per environment, recomputed every 5 minutes,
and warnings when a figure misses its target with enough traffic behind it, for an hour. POII's
`docs/runbooks/monitoring.md` explains the figures and what to do about each alert.

| Alert | Severity | Fires when, over the last 7 days |
|---|---|---|
| PoiiReadsSlowerThanTarget | warning | Under 95% of reads answered within 300 ms (at least 500 reads). |
| PoiiWritesSlowerThanTarget | warning | Under 95% of writes answered within 800 ms (at least 500 writes). |
| PoiiErrorShareAboveTarget | warning | 0.5% or more of the API's answers were server errors (at least 5,000 requests). |
| PoiiPageLcpAboveTarget | warning | Under 75% of page views on a device class showed their content (LCP) within 2.5 s (at least 100 views). |
| PoiiPageInpAboveTarget | warning | Under 75% of page views on a device class answered a tap or click (INP) within 200 ms (at least 100 views). |
| PoiiPageClsAboveTarget | warning | Under 75% of page views on a device class kept their layout shift (CLS) at 0.1 or less (at least 100 views). |
| PoiiWebErrorShareAboveTarget | warning | 0.5% or more of signed-in page loads in the web app failed (at least 5,000 page loads). |

A 7-day figure recovers only as the bad days leave the window, so these can keep firing for up to a week after a fix;
POII's runbook says how to check the fix over one day and silence the alert meanwhile.

`AgentSilent` holds back `TargetDown` and `PoiiApiDown` for the same server, so a dead agent sends one email, not
many.

## Dashboards

In Grafana, folder **Monitoring** (provisioned from `monitoring/grafana/dashboards/`, read-only in Grafana; change
them here):

- **POII overview** (choose the environment): API answering, running version, requests, share of 5xx, 95th
  percentile response time, slowest routes, errors by code and route, background jobs, backup age, disk, database
  pool, API memory and CPU, AI spend against the monthly caps.
- **Matlao overview** (empty until Matlao's profiles are on): API and database answering, running version, requests, share
  of 5xx, 95th percentile response time, database connections, size, work and memory hits, background jobs, API memory and
  event loop delay.
- **Host and containers** (choose the server): CPU, memory, disks, load, network, out-of-memory kills, each
  container's CPU, memory against its limit, starts and network, and the monitoring programs themselves.
- **Probes and certificates**: each checked address, whether it answers, days until its certificate expires, and
  the time taken by phase.

## Error tracking

GlitchTip (MIT licence, takes Sentry's ingest protocol) runs on the monitoring server when `COMPOSE_PROFILES=errors`
is set in the monitoring service's Environment. It is one container (web and background worker together) plus its
own PostgreSQL. It has no Valkey or Redis: its task queue and cache live in PostgreSQL, which is slower but needs
less memory. Version 6.2.6 is pinned; 7.0 came out in November 2026 and is a separate upgrade, after its release
notes are read.

**What POII sends** (POII's `docs/runbooks/error-tracking.md`): only server errors (5xx) and unexpected job
failures, from POII's own small reporter (no Sentry SDK). Each event has the error's class, POII's error code, the
route *template* (`/v1/sources/:id`, never the real path or query), the request id, the method, the release
(commit) and the stack frames as function, file and line. Never request or response bodies, headers, cookies,
query strings, user names, addresses, source text or titles. POII sends nothing while its
`POII_ERROR_TRACKING_DSN` is empty.

What still covers errors without it, or when it is down:

- POII's metrics count every server error (5xx) by route and by error code, failed background jobs by kind, and
  failed backups. `PoiiHighErrorRate`, `PoiiJobsFailing` and `PoiiBackupFailed` email about them; the *POII
  overview* dashboard shows which route and which code.
- POII's API writes an `api.error` log line with the request id for each 5xx (Dokploy, the service's **Logs** tab).
- `ContainerRestarting`, `ContainerOutOfMemory` and `ProbeFailing` catch crashes and outages that leave no metric.

Not covered: errors in the browser (POII's web pages); they would need a public key in the pages and a change of
POII's Content-Security-Policy, and are a later step.

### Switching it on (the owner's steps)

1. **DNS** (Cloudflare, DNS only, like `ops`): an `A` record `errors` pointing at the monitoring server's address.
2. **Environment** of the monitoring service in Dokploy. Add:
   ```
   COMPOSE_PROFILES=errors
   ERRORS_HOST=errors.cetechbpa.com
   GLITCHTIP_SECRET_KEY=<openssl rand -hex 32>
   GLITCHTIP_DB_PASSWORD=<openssl rand -hex 24>
   ```
   Optional: `GLITCHTIP_EMAIL_URL=smtp://<user>:<password>@<host>:587` so GlitchTip can email about new issues and
   password resets (the same SMTP account as the alerts; a password with `@`, `:` or `/` must be URL-encoded). Without
   it GlitchTip sends no email.
   Save, then **Deploy**. The first start creates GlitchTip's tables and takes a minute or two.
3. **The first user, right away.** Self-signup is off after the first user, so create that user before anyone else
   can: in Dokploy, the monitoring service, **Terminal** (or the server's terminal), choose the `glitchtip`
   container and `sh`, then run `./manage.py createsuperuser` and answer with your email and a new password. Check:
   `https://errors.cetechbpa.com/` shows the sign-in page, and your email and password sign you in.
4. **Organisation and project.** In GlitchTip: create an organisation (for example `CETECH`), then a project
   `poii-staging` with platform **Node.js**. Under the project's **Settings → Client Keys (DSN)**, copy the DSN
   (`https://<key>@errors.cetechbpa.com/<number>`). Later, a second project `poii-production` with its own DSN.
5. **POII staging's Environment**, once POII's error-tracking PR is merged and deployed:
   `POII_ERROR_TRACKING_DSN=<that DSN>` and `POII_ERROR_TRACKING_ENVIRONMENT=staging`; deploy POII staging. POII's
   `docs/runbooks/error-tracking.md` says how to check that a test error arrives.
6. **Alerts** (optional): in the project's **Settings → Alerts**, an email alert for new issues.

To switch it off: empty `POII_ERROR_TRACKING_DSN` in POII and deploy POII. To remove GlitchTip: remove `errors` from
`COMPOSE_PROFILES` and deploy; its data stays in the `glitchtip-db` volume until the volume is deleted.

GlitchTip keeps events for 30 days (`GLITCHTIP_RETENTION_DAYS`). Its database is not backed up: losing it loses
only error history.

## Visit statistics

Umami (MIT licence) runs on the monitoring server when `visits` is in `COMPOSE_PROFILES`. It answers how many people
visit, from where, on what device, and which pages they read. One installation serves every shop and app; each is a
**website** in Umami with its own id, and Umami's **teams** decide who sees which website.

What it stores for each page view: the time, the page's path and title, the site the visitor came from, campaign
labels in the address, browser, system, device type, screen size, language, and the country, region and city worked
out from the visitor's address. It sets no cookie. Its database has no column for the visitor's address: it turns
address, browser and a changing value into a number, and here that number changes every day (`UMAMI_SALT_ROTATION`),
so nobody is followed from one day to the next. The price of that: a "month" of visitors counts a person once for
each day they came. Records older than `UMAMI_RETENTION_MONTHS` (25) are deleted daily. These are still records about
visits, so **each site's privacy page has to name them before the site switches this on**.

What it is not for: money, orders, stock or profit (Medusa and ERPNext have the true figures), and errors (GlitchTip).
Leave **Replays** and **Heatmaps** off in every website's settings: they record what a visitor does on the page.

### Switching it on (the owner's steps)

1. **DNS** (Cloudflare, DNS only, like `ops`): an `A` record `visits` pointing at the monitoring server's address.
2. **Environment** of the monitoring service in Dokploy. Add `visits` to the one `COMPOSE_PROFILES` line, and:
   ```
   COMPOSE_PROFILES=errors,visits
   VISITS_HOST=visits.cetechbpa.com
   UMAMI_APP_SECRET=<openssl rand -hex 32>
   UMAMI_DB_PASSWORD=<openssl rand -hex 32>
   UMAMI_ADMIN_PASSWORD=<openssl rand -hex 32>
   ```
   Leave `errors` out if GlitchTip is not in use. Save, then **Deploy**. The first start makes Umami's tables and takes
   about a minute.
3. **Sign in** at `https://visits.cetechbpa.com/` as `admin` with `UMAMI_ADMIN_PASSWORD`. Umami's well-known first
   password never works here: the start script replaces it before the server listens, and Umami does not start if it
   can't. Then, in your profile, change the password and switch on two-step sign-in.
4. **Websites.** **Add website** for each site, staging and production apart (for example `CETECH shop staging`). Its
   settings show the **website id** that the site needs. An id is not a secret.
5. **Teams**, to let others in: a team for each business, its websites moved into it, and its people as *View only*.
6. Add `https://visits.cetechbpa.com/api/heartbeat` to `PROBE_URLS` and deploy, so an outage emails.

To switch it off: empty the setting in the site first (each site works without Umami), then remove `visits` from
`COMPOSE_PROFILES` and deploy; its data stays in the `umami-db` volume until the volume is deleted.

### Connecting a site

- The browser talks to its own site only, and the site's server passes two addresses on:
  `GET /script.js` and `POST /api/send`, both on `https://${VISITS_HOST}`. No outside address goes into the site's
  security policy, and Umami being down never breaks a page.
- **The visitor's address must come along, or all visitors behind that server count as one.** Traefik here replaces
  `X-Forwarded-For` and `X-Real-Ip` with the address of the server that calls. Send the address in `X-Visitor-Ip`. A
  site behind Cloudflare that passes `CF-Connecting-IP` through unchanged works too. Pass `User-Agent` as well.
- Anyone can post made-up page views to `/api/send`, as with every such tool, so never use these figures to pay or
  bill anybody.

### Backups

Umami's database is not backed up. Losing it loses the visit history and the list of websites, whose ids the sites
hold. To take a copy, in the server's terminal:
`docker exec $(docker ps -q --filter name=umami-db) pg_dump -U umami -Fc umami > umami.dump`.

## Missing backups

`backup-watcher` runs on the monitoring server when `backups` is in `COMPOSE_PROFILES`. Every 15 minutes it asks
Backblaze B2 for the newest file in each folder of `BACKUP_WATCH`. It works from outside the backed-up servers, so it
also notices a server that is down. If the monitoring server itself stops, the heartbeat covers that (step 7).

It can't see whether a copy opens, or whether a fresh upload holds an old dump. Only a restore test shows that.

To switch it on:

1. Make a Backblaze key that may only list buckets and file names (`listBuckets`, `listFiles`), for all the buckets to
   watch. Never use a key that can read, write or delete files.
2. In the monitoring service's Environment, add `backups` to the one `COMPOSE_PROFILES` line, and set
   `BACKUP_WATCHER_KEY_ID`, `BACKUP_WATCHER_APPLICATION_KEY` and `BACKUP_WATCH` (`.env.example` shows the form). Use one
   entry for each server's own folder: a folder above several servers hides the one that stopped. Add an entry only once
   that backup runs, or it emails at once. Bucket and folder names stay in Dokploy, because this repository is public.
3. **Deploy**. The log of `backup-watcher` says `looked at N backups`. Then prove one email with a test entry for a
   folder that doesn't exist, and remove the entry again.

Each look costs one listing call for each folder (one more for every further 1,000 files) and two calls to sign in, 96
times a day. Check that against the Backblaze account's daily limits before adding many folders.

To switch it off: remove `backups` from `COMPOSE_PROFILES` and deploy.

## Keeping it up to date

- **POII's rules.** `monitoring/prometheus/rules/poii-alerts.yml` and `poii-targets.yml` are copies of POII's
  `infra/monitoring/poii-alerts.yml` and `poii-targets.yml`, both from the same POII commit, which each header names.
  Whenever POII changes either file, fetch POII, run `scripts/refresh-poii-rules.sh <path to a POII checkout>
  origin/main`, then `scripts/validate.sh <same path> origin/main` (which also runs POII's own tests for both files
  against the copies, from the commit the copies came from), commit, and deploy the monitoring service. Never edit
  the copies here: a change goes to POII through a pull request, then comes here with the next refresh.
- **Cost of POII's targets.** Every 5 minutes the `poii-targets` and `poii-targets-web-errors` groups read 7 days
  of POII's request, page timing and web error samples. `prometheus_rule_group_last_duration_seconds{rule_group=~".*;poii-targets.*"}`
  in Grafana's Explore says how long a round of each takes; both should stay far below 5 minutes (300 s).
- **Images.** Each image is pinned as `name:version@sha256:<digest>` (in the Dockerfiles and in the two
  `compose.yaml` files). To update one, change both the version and the digest;
  `docker buildx imagetools inspect <name>:<version>` prints the digest. Check the dashboards after a Grafana update.
- **Umami.** A new version can change its tables. Before updating, take a copy ("Visit statistics", Backups); after,
  look at the log of `umami-cleanup`, which fails and says so if a table it cleans was renamed.
- **Settings.** Change them in the service's Environment tab and deploy. `GRAFANA_ADMIN_PASSWORD` counts only at
  Grafana's first start; change the password in Grafana afterwards. Never change `GRAFANA_SECRET_KEY`.
- **Data.** Nothing here is backed up: rules and dashboards come from this repository, and losing the monitoring
  server loses only metric history and Grafana's users.

## Validation

`scripts/validate.sh [<path to a POII checkout> [<git ref>]]` needs only Docker (it works in Git Bash on Windows). It
starts no service and calls no server:

- `docker compose config` for both parts (the agent with all profiles, with none and with fixed networks);
- builds every image and runs each start script in check mode: `promtool check config` (with the rules),
  `promtool check config --agent`, `amtool check-config`, `nginx -t` for the gateway and the relay, and the settings
  of Umami and its clean-up;
- `promtool check rules` for every file in `monitoring/prometheus/rules/`, `promtool test rules` for the rules written
  here (`monitoring/prometheus/tests/`), and with a POII checkout POII's own tests for `poii-alerts.yml` and
  `poii-targets.yml` against the copies (taken from the POII commit each copy names), with a note when a copy differs
  from POII's `<git ref>` (default `HEAD`);
- that the dashboards are valid JSON.

Checked once by hand on 2026-12-02, with both parts running locally behind a Traefik like Dokploy's and stand-ins
for POII and its database: Grafana provisions both data sources and the three dashboards; anonymous access is
refused; the write path answers 401 without or with a wrong password, 403 to anything but POST and accepts the
agent's data; every dashboard query is valid; the agent's data arrives with the right `server`, `env` and
`environment` labels through the relays; alerts fire (restart loop, out-of-memory kill, failing probe, missing
backup); alert email arrives as plain text; the heartbeat pings about every two minutes.

Checked once by hand on 2026-12-24, the `visits` profile alone, behind a local Traefik with a self-signed
certificate: Umami's well-known password is refused and `UMAMI_ADMIN_PASSWORD` works; a password changed later
survives a restart; the website list is refused without signing in; the 11th quick sign-in try in a minute is refused; two
addresses sent only in `X-Forwarded-For` count as one visitor, and as two in `CF-Connecting-IP` or `X-Visitor-Ip`;
the clean-up deletes page views and sessions of 26 months ago and keeps today's.

For Matlao's part (28 December 2026) Matlao's own Compose files ran on three pretend servers with an empty database. The
relay read the API on one, postgres_exporter the database on another with the role above (which cannot read a table), and
every panel of the dashboard was asked with those figures; the server error and job panels had nothing to show. "API to
database" said Down with the Matlao version of that day: a fault in Matlao's own figure, repaired in ContentDomains pull
request 364, so switch this on only with a Matlao release that holds it.

Not checked locally: Dokploy itself (domain labels, `.env` placement, `COMPOSE_PROFILES` from its Environment),
Let's Encrypt and Cloudflare, `rslave` mounts and the kernel-log capability on Ubuntu, the real SMTP account and
healthchecks.io, and POII's real `/metrics` (POII PR #154).

## Files

```
.dockerignore, .gitattributes, .gitignore
README.md
shared/config-lib.sh                       helpers for the start scripts (checks, rendering, secret files)
scripts/validate.sh                        the checks above
scripts/refresh-poii-rules.sh              copies POII's two rule files with a header naming the commit
monitoring/
  compose.yaml, .env.example
  prometheus/    Dockerfile, entrypoint.sh, prometheus.yml, rules/general.yml, rules/poii-alerts.yml,
                 rules/poii-targets.yml, rules/matlao.yml, tests/*.test.yml
  alertmanager/  Dockerfile, entrypoint.sh, alertmanager.yml.tmpl, templates/email.tmpl
  blackbox/      Dockerfile, blackbox.yml
  backup-watcher/ Dockerfile, watcher.py, test_watcher.py
  grafana/       Dockerfile, provisioning/datasources/datasources.yml, provisioning/dashboards/dashboards.yml,
                 dashboards/poii-overview.json, matlao-overview.json, host-and-containers.json, probes-and-certificates.json
  write-gateway/ Dockerfile, start.sh, nginx.conf.tmpl
  umami/         Dockerfile, start.sh, first-password.mjs
  umami-cleanup/ Dockerfile, cleanup.sh, cleanup.sql
agent/
  compose.yaml, .env.example
  compose.fixed-networks.yaml, networks.fixed.yaml   the same agent for a server without free network ranges
  prometheus/    Dockerfile, entrypoint.sh, prometheus.yml.tmpl, scrape.d/poii.yml, scrape.d/matlao.yml,
                 targets/<profile>.json and <profile>.requires
  relay/         Dockerfile, start.sh, nginx.conf.tmpl
```
