# streamers/

The swappable **streamer** modules — how the desktop reaches your browser. One is chosen at setup; the rest are ignored. Each is built from source by `docker compose`.

- **`guacamole/`** — the default. Two images that pair up: **`web/`** (the Guacamole web server + our small Java auth extension, browser-facing, no internet) and **`desktop/`** (the xrdp desktop image it streams).
- **`selkies/`** — experimental. One all-in-one image: the desktop with Selkies streaming built in (no separate web server).

The streamer slot, the two modules, and why the split exists are described in [`docs/architecture.md`](../docs/architecture.md). The compose overlay that wires each one lives in [`infra/compose/`](../infra/compose/).
