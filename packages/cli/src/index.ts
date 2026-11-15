#!/usr/bin/env node
// ElseDesk CLI. Subcommands:
//   setup   interactive config (passwords → hashes + .env). See setup.ts.
//   help
//
// setup does no Docker/host work, so it runs fine inside a container (bootstrap gives it
// no Docker socket on purpose — the process that handles typed passwords has no power).
// Backing up and removing ElseDesk are copy-paste recipes in the user guide.

import { runSetup } from "./setup.js";

async function main(): Promise<void> {
  const cmd = process.argv[2] ?? "help";
  switch (cmd) {
    case "setup":
      await runSetup();
      return;
    case "help":
    default:
      process.stdout.write("ElseDesk CLI\n" + "  setup   configure (asks for the two passwords)\n");
      return;
  }
}

main().catch((err) => {
  process.stderr.write(`cli: ${(err as Error).message}\n`);
  process.exit(1);
});
