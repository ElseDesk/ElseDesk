// The control panel — the status + control page behind the gate. Plain HTML, so plain Playwright.
// Reached via `desktop.openPanel()`. Today it's the graceful Lock; it grows as we cover more
// buttons (lock now, sign out, restart desktop, restart everything, change password).

import { expect, type Page } from "@playwright/test";
import type { App } from "./app.js";
import type { LoginPage } from "./login.js";

export class Panel {
  constructor(
    private page: Page,
    private app: App,
  ) {}

  /** Change a password from the panel: open the change-password page, fill it, save, and wait for
   *  the confirmation (which only appears once ops has actually applied it). `slot` = which password
   *  to change (default access); `current` is always the access password (see the form). */
  async changePassword(
    current: string,
    next: string,
    slot: "access" | "duress" = "access",
  ): Promise<void> {
    await this.page.goto(`${this.app.base}/panel/password`);
    await this.page.getByLabel("Which password").selectOption(slot);
    await this.page.getByLabel("Current access password").fill(current);
    await this.page.getByLabel("New password", { exact: true }).fill(next);
    await this.page.getByLabel("Confirm new password").fill(next);
    await this.page.getByRole("button", { name: "Save" }).click();
    await expect(this.page.getByText("Password changed.")).toBeVisible();
  }

  /** Graceful Lock — closes the desktop and signs you out. Waits until it lands on the login (a
   *  wait), then hands back the login page. Found by the button's text, exact — "Lock", never
   *  "Lock immediately". */
  async lock(): Promise<LoginPage> {
    await this.page.getByRole("button", { name: "Lock", exact: true }).click();
    await this.page.waitForURL((u) => u.pathname === `${this.app.base}/login`, { timeout: 30_000 });
    return this.app.login();
  }
}
