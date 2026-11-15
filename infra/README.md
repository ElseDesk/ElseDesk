# infra/

Deploy plumbing — the supporting pieces that wire the stack together.

- **`caddy/`** — the front door config (`Caddyfile`): TLS, the one forward-auth check, and the proxy. Caddy is the only thing exposed to the internet.
- **`compose/`** — the streamer overlays (`guacamole.yml`, `selkies.yml`). One is merged onto the root `docker-compose.yml` at run time via `COMPOSE_FILE`.
- **`mount-init/`** — a one-shot container that makes the data dir a shared mount so ops' gocryptfs mount reaches the desktop. Briefly root-on-host, then exits.

The entry points stay at the repo **root**, on purpose: `docker-compose.yml` (the chassis) and `bootstrap.sh` (the one-command install). Relative paths inside the compose files resolve from the root file, so the overlays here still point at root-relative paths. See [`docs/architecture.md`](../docs/architecture.md).
