# packages/

The hand-written TypeScript — the four npm workspaces that `docker compose` builds from source into the product images.

- **`shared/`** — the code gate and ops both use: the mailbox protocol, the password hash (Node's built-in scrypt), small helpers. No image of its own; it's compiled into gate and ops.
- **`gate/`** — the web-facing half. Login, session, and the panel. Powerless: it can only drop mailbox files.
- **`ops/`** — the privileged half. Unlock / wipe / desktop lifecycle, via the Docker socket + gocryptfs. **No network listener at all.**
- **`cli/`** — the interactive setup tool.

**`gate` and `ops` are the security split** ("the code that faces the internet has no power; the code with power has no network"). They sit together here because they're both our TypeScript — the boundary is enforced by compose (networks, dropped capabilities), not by which folder they live in. See [`docs/architecture.md`](../docs/architecture.md).

The **e2e** tests are also an npm workspace but live under [`test/e2e/`](../test/e2e), not here — they're test tooling, not shipped product, and are excluded from every image.
