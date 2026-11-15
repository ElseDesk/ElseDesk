// The desktop, seen through the browser. Combines the pixel-reading Screen with what a scenario
// wants: it painted, this text is on it, click this, it matches a snapshot. The streamed desktop
// is a <canvas> with no DOM, so "reading" it is OCR and "clicking" is a coordinate click.
//
// Entering is the same for every streamer: after login the gate's own redirect (via an
// "unlocking…" page that self-reloads until the desktop is up) carries the browser here. We do
// NOT reload or retry — if the desktop doesn't appear on its own, that's a real failure to catch.

import { expect, type Page } from "@playwright/test";
import { Screen, type Box } from "../screen.js";
import type { App } from "./app.js";
import type { Panel } from "./panel.js";
import type { Streamer } from "../config.js";

// The top-left icon strip, where desktop files/folders live. Small + content-dense, so
// non-blankness isn't diluted by the mostly-uniform wallpaper.
const ICON_STRIP: Box = { x: 0, y: 40, w: 300, h: 400 };

export class Desktop {
  readonly screen: Screen;
  constructor(
    private page: Page,
    private streamer: Streamer,
    private app: App,
  ) {
    this.screen = new Screen(page);
  }

  /** Wait until the browser has reached the desktop on its own. After login the gate shows an
   *  "unlocking…" page that self-reloads until the desktop is up, THEN lands on "/". So we wait —
   *  generously, for a cold desktop start — for the URL to become "/", a real canvas to appear,
   *  and the icon strip to stop being blank. A canvas alone is too early: it can still be black
   *  while the desktop starts.
   *  A wait (watch the screen), not a verdict; no reload. */
  async waitReady(): Promise<void> {
    await this.page.waitForURL((u) => u.pathname === "/", { timeout: 180_000 });
    await this.page.waitForFunction(
      () => [...document.querySelectorAll("canvas")].some((c) => c.width > 100 && c.height > 100),
      { timeout: 60_000 },
    );
    await expect
      .poll(() => this.screen.variance(ICON_STRIP), {
        timeout: 30_000,
        intervals: [1000],
        message: "the desktop never painted (blank canvas)",
      })
      .toBeGreaterThan(40);
  }

  /** The desktop is really painting. The same wait as waitReady, named for a test step. */
  async expectPainted(): Promise<void> {
    await this.waitReady();
  }

  /** Some text is visible on the desktop. Polls, so a slow first paint is waited-for. */
  async expectText(needle: string | RegExp): Promise<void> {
    await expect
      .poll(() => this.screen.hasText(needle), {
        timeout: 30_000,
        intervals: [1000],
        message: `never saw "${needle}" on the desktop`,
      })
      .toBe(true);
  }

  /** Compare the icon strip to the saved snapshot for this streamer (auto-created on first run,
   *  `--update-snapshots` to regenerate). Tolerant of the lossy stream; the baseline is shared
   *  across host OSes because the desktop pixels come from the container. */
  async matchIcons(): Promise<void> {
    await expect(this.page).toHaveScreenshot(`desktop-icons-${this.streamer}.png`, {
      clip: { x: ICON_STRIP.x, y: ICON_STRIP.y, width: ICON_STRIP.w, height: ICON_STRIP.h },
      maxDiffPixelRatio: 0.05,
    });
  }

  /** Find text on the desktop and click its centre (through the canvas). */
  async click(needle: string | RegExp): Promise<void> {
    let at: { x: number; y: number } | null = null;
    await expect
      .poll(async () => (at = await this.screen.locate(needle)) !== null, {
        timeout: 20_000,
        intervals: [1000],
        message: `never found "${needle}" to click`,
      })
      .toBe(true);
    await this.page.mouse.click(at!.x, at!.y);
  }

  /** Reload the tab; the session should keep you here. Returns the desktop for chaining. */
  async reload(): Promise<Desktop> {
    await this.page.reload();
    await this.waitReady();
    return this;
  }

  /** Re-open the box's bare address; the session should keep you here. Returns the desktop. */
  async reopen(): Promise<Desktop> {
    await this.page.goto("/");
    await this.waitReady();
    return this;
  }

  /** Open the control panel (under the gate's prefix; "" when no decoy). */
  async openPanel(): Promise<Panel> {
    await this.page.goto(`${this.app.base}/panel`);
    return this.app.panel();
  }
}
