// The login page. Plain HTML, so plain Playwright (no OCR). Locators are by role/label — the way
// a user finds them. Reached via `app.open()`; `signIn` hands back the Desktop.

import { expect, type Page } from "@playwright/test";
import type { App } from "./app.js";
import type { Desktop } from "./desktop.js";

export class LoginPage {
  constructor(
    private page: Page,
    private app: App,
  ) {}

  /** Type the password and submit — a pure action (no verdict about whether it worked). */
  async enterPassword(password: string): Promise<void> {
    await this.page.getByLabel("Password").fill(password);
    await this.page.getByRole("button", { name: "Continue" }).click();
  }

  /** Sign in and land on the desktop: submit, then WAIT for the desktop to arrive (a wait, like a
   *  navigation settling), then hand it back. */
  async signIn(password: string): Promise<Desktop> {
    await this.enterPassword(password);
    const desktop = this.app.desktop();
    await desktop.waitReady();
    return desktop;
  }

  /** Assert we're on the login (used for "a locked box bounces here"). */
  async expectShown(): Promise<void> {
    await expect(this.page).toHaveTitle("Sign in");
  }

  /** Assert the login is showing an error message (wrong password, rate limit, …). */
  async expectError(text: string | RegExp): Promise<void> {
    await expect(this.page.getByText(text)).toBeVisible();
  }
}
