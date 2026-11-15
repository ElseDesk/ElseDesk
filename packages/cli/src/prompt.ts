// Interactive prompts. Passwords are read with the echo turned OFF, so they never show
// on screen and never land in shell history (they are typed here, not on a command line).
//
// Two paths:
//  - a real terminal: one readline interface, with typed characters hidden for secrets.
//  - piped stdin (tests / automation): read all lines up front and hand them out in order.
//    (Sequential readline questions are unreliable on a non-TTY, and piped input is never
//    echoed, so there is nothing to hide.)

import { createInterface } from "node:readline";
import type { Interface } from "node:readline";
import { readFileSync } from "node:fs";

export class Prompter {
  private readonly isTty = Boolean(process.stdin.isTTY);
  private rl: (Interface & { _writeToOutput?: (s: string) => void }) | null = null;
  private queue: string[] | null = null;
  private muted = false;

  private ensureTty(): Interface & { _writeToOutput?: (s: string) => void } {
    if (this.rl) return this.rl;
    const rl = createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: true,
    }) as Interface & { _writeToOutput?: (s: string) => void };
    // readline has no official way to hide typed input. Overriding _writeToOutput — an
    // undocumented but long-stable Node internal — is the standard trick: while muted,
    // swallow the echo (but keep the newline, so Enter still moves the cursor down).
    rl._writeToOutput = (s: string): void => {
      if (!this.muted) process.stdout.write(s);
      else if (s.includes("\n")) process.stdout.write("\n");
    };
    // In terminal mode readline puts the tty in raw mode, so Ctrl+C no longer raises
    // SIGINT at the OS level — it surfaces as this event instead. Without a handler the
    // keypress is swallowed and the prompt just re-asks, so Ctrl+C looks broken. Abort
    // cleanly on it (130 = 128 + SIGINT), the shell convention.
    rl.on("SIGINT", () => {
      process.stdout.write("\nAborted. Nothing was changed.\n");
      rl.close();
      process.exit(130);
    });
    this.rl = rl;
    return rl;
  }

  private nextPiped(prompt: string): string {
    if (this.queue === null) {
      let input: string;
      try {
        input = readFileSync(0, "utf8");
      } catch {
        input = "";
      }
      this.queue = input.split("\n");
    }
    process.stdout.write(prompt);
    const line = this.queue.shift() ?? "";
    process.stdout.write("\n");
    return line;
  }

  close(): void {
    this.rl?.close();
  }

  ask(question: string): Promise<string> {
    if (!this.isTty) return Promise.resolve(this.nextPiped(question).trim());
    this.muted = false;
    const rl = this.ensureTty();
    return new Promise((resolve) => rl.question(question, (a) => resolve(a.trim())));
  }

  askHidden(question: string): Promise<string> {
    if (!this.isTty) return Promise.resolve(this.nextPiped(question));
    const rl = this.ensureTty();
    return new Promise((resolve) => {
      rl.question(question, (a) => {
        this.muted = false;
        resolve(a);
      });
      // Mute AFTER question(): question() prints the prompt synchronously, so the
      // prompt itself shows and only the typed reply is hidden. Deliberate, not a bug.
      this.muted = true;
    });
  }

  async askSecretConfirmed(label: string, minLength: number): Promise<string> {
    for (;;) {
      const a = await this.askHidden(`${label}: `);
      if (a.length < minLength) {
        process.stdout.write(`  Too short (min ${minLength}). Try again.\n`);
        continue;
      }
      const b = await this.askHidden(`${label} (again): `);
      if (a !== b) {
        process.stdout.write("  They did not match. Try again.\n");
        continue;
      }
      return a;
    }
  }

  /** Like askSecretConfirmed, but a blank first entry returns null (the user skipped). */
  async askSecretConfirmedOptional(label: string, minLength: number): Promise<string | null> {
    for (;;) {
      const a = await this.askHidden(`${label}: `);
      if (a === "") return null; // skipped
      if (a.length < minLength) {
        process.stdout.write(`  Too short (min ${minLength}). Try again, or blank to skip.\n`);
        continue;
      }
      const b = await this.askHidden(`${label} (again): `);
      if (a !== b) {
        process.stdout.write("  They did not match. Try again.\n");
        continue;
      }
      return a;
    }
  }
}
