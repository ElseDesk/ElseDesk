// Gate entrypoint: load config from the environment and start the server.
import { loadConfig } from "./config.js";
import { startServer } from "./server.js";

try {
  startServer(loadConfig());
} catch (err) {
  console.error("gate: fatal:", err);
  process.exit(1);
}
