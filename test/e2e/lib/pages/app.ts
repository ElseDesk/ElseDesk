// The ElseDesk box in the browser — the ROOT page object. Every journey starts here, and the
// other screens (login, desktop, panel) are reached THROUGH it: an action hands you the next
// screen's page object, so a test can only touch a screen it has actually navigated to.
//
// It holds the `page` + the `streamer` (which the Desktop needs for its snapshot) and builds the
// child page objects, so they never have to construct each other (no import cycles).

import { expect, type Page } from "@playwright/test";
import { gotoThroughFrontDoor } from "../nav.js";
import { LoginPage } from "./login.js";
import { Desktop } from "./desktop.js";
import { Panel } from "./panel.js";
import type { Streamer } from "../config.js";

export class App {
  constructor(
    readonly page: Page,
    private streamer: Streamer,
    /** The gate's path prefix for this install: "" (no decoy) or "/<word>" (decoy). The desktop
     *  always owns "/"; only the gate's named paths (login, panel, unlocking) sit under this. */
    readonly base: string = "",
  ) {}

  /** Open the box's login and get the page object. With no argument it goes to this install's login
   *  (`${base}/login` — a routed gate path in both modes; the bare entrance `${base}/` is NOT routed
   *  to the gate, so we don't use it). Pass an explicit path to override. Rides out the front door
   *  still coming up after a reset (a wait — see lib/nav.ts). */
  async open(path?: string): Promise<LoginPage> {
    await gotoThroughFrontDoor(this.page, path ?? `${this.base}/login`);
    return this.login();
  }

  /** A path is hidden behind the decoy — a blank 404 (checked without navigating, since a blank
   *  404 makes page.goto throw). */
  async expectBlank404(path: string): Promise<void> {
    const resp = await this.page.request.get(path);
    expect(resp.status(), `${path} should be a blank 404 when a decoy is set`).toBe(404);
    expect((await resp.text()).trim(), "the decoy body is empty (nothing to fingerprint)").toBe("");
  }

  // The child page objects, wired to this app (page + streamer). Actions on them return the next.
  login(): LoginPage {
    return new LoginPage(this.page, this);
  }
  desktop(): Desktop {
    return new Desktop(this.page, this.streamer, this);
  }
  panel(): Panel {
    return new Panel(this.page, this);
  }
}
