// A tiny Docker Engine API client over the unix socket. No dependency — node:http can
// talk to a unix socket directly. We use only the handful of endpoints ops needs to
// run one desktop container.
//
// This is the one powerful capability ops holds. It speaks to the socket as a local
// file; ops has no network listener, so nothing can reach this over the network.

import { request } from "node:http";

export interface CreateOptions {
  image: string;
  env: string[];
  /** Bind mounts as "src:dst:mode" (mode may include propagation, e.g. "rslave"). */
  binds: string[];
  /** Networks to join; first is primary (NetworkMode), the rest are connected after. */
  networks: readonly string[];
  shmSizeBytes: number;
  memBytes: number;
  pidsLimit: number;
  cpuShares: number;
  readonlyRoot: boolean;
  tmpfs: Record<string, string>;
  securityOpt: string[];
}

export interface ContainerState {
  running: boolean;
  startedAt: string | null;
  /** Docker healthcheck status: "starting" | "healthy" | "unhealthy", or null when the
   *  image defines no HEALTHCHECK. Lets ops wait for "actually serving", not just "started". */
  health: string | null;
}

export class Docker {
  constructor(private readonly socketPath: string) {}

  private call(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<{ status: number; text: string }> {
    return new Promise((resolve, reject) => {
      const payload = body === undefined ? undefined : JSON.stringify(body);
      const req = request(
        {
          socketPath: this.socketPath,
          method,
          path,
          headers: {
            "Content-Type": "application/json",
            ...(payload ? { "Content-Length": Buffer.byteLength(payload) } : {}),
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (c: Buffer) => chunks.push(c));
          res.on("end", () =>
            resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString("utf8") }),
          );
        },
      );
      req.on("error", reject);
      if (payload) req.write(payload);
      req.end();
    });
  }

  /** Find a container id by exact name, or null. */
  async findByName(name: string): Promise<string | null> {
    const filters = encodeURIComponent(JSON.stringify({ name: [`^/${name}$`] }));
    const { status, text } = await this.call("GET", `/containers/json?all=1&filters=${filters}`);
    if (status !== 200) throw new Error(`docker list failed (${status}): ${text}`);
    const list = JSON.parse(text) as Array<{ Id: string }>;
    return list[0]?.Id ?? null;
  }

  /** When an image was built (ISO string), or null if it's missing. */
  async inspectImageCreated(nameOrId: string): Promise<string | null> {
    const { status, text } = await this.call("GET", `/images/${nameOrId}/json`);
    if (status === 404) return null;
    if (status !== 200) throw new Error(`docker image inspect failed (${status}): ${text}`);
    return (JSON.parse(text) as { Created?: string }).Created ?? null;
  }

  async inspect(id: string): Promise<ContainerState | null> {
    const { status, text } = await this.call("GET", `/containers/${id}/json`);
    if (status === 404) return null;
    if (status !== 200) throw new Error(`docker inspect failed (${status}): ${text}`);
    const j = JSON.parse(text) as {
      State?: { Running?: boolean; StartedAt?: string; Health?: { Status?: string } };
    };
    return {
      running: j.State?.Running ?? false,
      startedAt: j.State?.StartedAt ?? null,
      health: j.State?.Health?.Status ?? null,
    };
  }

  /** Create the desktop container and connect it to any extra networks. Returns its id. */
  async create(name: string, opts: CreateOptions): Promise<string> {
    const primary = opts.networks[0];
    if (!primary) throw new Error("create needs at least one network");
    const body = {
      Image: opts.image,
      Env: opts.env,
      HostConfig: {
        Binds: opts.binds,
        NetworkMode: primary,
        ShmSize: opts.shmSizeBytes,
        Memory: opts.memBytes || 0,
        MemorySwap: opts.memBytes ? opts.memBytes : 0, // no extra swap beyond RAM cap
        PidsLimit: opts.pidsLimit,
        CpuShares: opts.cpuShares,
        ReadonlyRootfs: opts.readonlyRoot,
        Tmpfs: opts.tmpfs,
        SecurityOpt: opts.securityOpt,
        RestartPolicy: { Name: "no" }, // ops manages restarts, not Docker
        // The desktop log carries usage traces, unencrypted on the host disk. Cap it
        // hard (compose caps only compose-run services; ops creates this container, so
        // it must set its own cap). See docs/design/disk-at-rest.md.
        LogConfig: { Type: "json-file", Config: { "max-size": "512k", "max-file": "1" } },
      },
      NetworkingConfig: { EndpointsConfig: { [primary]: { Aliases: [name] } } },
    };
    const { status, text } = await this.call("POST", `/containers/create?name=${name}`, body);
    if (status !== 201) throw new Error(`docker create failed (${status}): ${text}`);
    const id = (JSON.parse(text) as { Id: string }).Id;
    for (const net of opts.networks.slice(1)) {
      await this.connectNetwork(net, id, name);
    }
    return id;
  }

  /** Make sure a network exists; create it as a plain bridge if missing. The desktop's
   *  internet-facing "egress" network is ops-created (no compose service sits on it). */
  async ensureNetwork(name: string): Promise<void> {
    const probe = await this.call("GET", `/networks/${name}`);
    if (probe.status === 200) return;
    if (probe.status !== 404) throw new Error(`docker network inspect failed (${probe.status})`);
    const { status, text } = await this.call("POST", "/networks/create", {
      Name: name,
      Driver: "bridge",
      CheckDuplicate: true,
    });
    // 201 created, 409 = someone created it first (race) — both fine.
    if (status !== 201 && status !== 409)
      throw new Error(`docker network create failed (${status}): ${text}`);
  }

  private async connectNetwork(network: string, id: string, alias: string): Promise<void> {
    const { status, text } = await this.call("POST", `/networks/${network}/connect`, {
      Container: id,
      EndpointConfig: { Aliases: [alias] },
    });
    if (status !== 200) throw new Error(`docker network connect failed (${status}): ${text}`);
  }

  async start(id: string): Promise<void> {
    const { status, text } = await this.call("POST", `/containers/${id}/start`);
    // 204 = started, 304 = already running
    if (status !== 204 && status !== 304)
      throw new Error(`docker start failed (${status}): ${text}`);
  }

  async stop(id: string, timeoutSec = 10): Promise<void> {
    const { status, text } = await this.call("POST", `/containers/${id}/stop?t=${timeoutSec}`);
    if (status !== 204 && status !== 304 && status !== 404)
      throw new Error(`docker stop failed (${status}): ${text}`);
  }

  async restart(id: string, timeoutSec = 10): Promise<void> {
    const { status, text } = await this.call("POST", `/containers/${id}/restart?t=${timeoutSec}`);
    if (status !== 204) throw new Error(`docker restart failed (${status}): ${text}`);
  }

  /** Restart our compose containers whose service name is in `services` (matched by the
   *  `com.docker.compose.service` label, so it never depends on the auto-generated
   *  container name). Used by "restart everything" to bounce the streamer helpers. An
   *  explicit allow-list, NOT "everything except X", so it can never hit the gate/caddy/
   *  ops core by mistake. Returns the services it restarted. */
  async restartServices(project: string, services: string[]): Promise<string[]> {
    if (services.length === 0) return [];
    const filters = encodeURIComponent(
      JSON.stringify({ label: [`com.docker.compose.project=${project}`] }),
    );
    const { status, text } = await this.call("GET", `/containers/json?filters=${filters}`);
    if (status !== 200) throw new Error(`docker list failed (${status}): ${text}`);
    const list = JSON.parse(text) as Array<{ Id: string; Labels?: Record<string, string> }>;
    const restarted: string[] = [];
    for (const c of list) {
      const svc = c.Labels?.["com.docker.compose.service"];
      if (svc && services.includes(svc)) {
        await this.restart(c.Id);
        restarted.push(svc);
      }
    }
    return restarted;
  }

  async remove(id: string): Promise<void> {
    const { status, text } = await this.call("DELETE", `/containers/${id}?force=true&v=false`);
    if (status !== 204 && status !== 404)
      throw new Error(`docker remove failed (${status}): ${text}`);
  }

  /** Wait until the desktop is ready to serve, or throw after timeout.
   *  If the image defines a HEALTHCHECK, "ready" means health = "healthy" — so ops does
   *  not mark the session running before xrdp/sshd (or the web port) actually accept
   *  connections (the "cold desktop" race, where a fast client dials a not-yet-listening
   *  port and the connection aborts). If the image has no HEALTHCHECK, the best we can
   *  check is that the container is running (the old behavior). */
  async waitReady(id: string, timeoutMs = 90_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const st = await this.inspect(id);
      if (st) {
        if (st.health === "healthy") return;
        if (st.health === null && st.running) return; // no healthcheck → running is all we have
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error("desktop did not become ready in time");
  }
}
