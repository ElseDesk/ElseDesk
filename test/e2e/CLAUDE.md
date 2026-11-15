# Writing & reviewing e2e tests

Principles for the code in `test/e2e/`. (`README.md` = how to run + the layout; `SCENARIOS.md` = what we test.) Add one only after the maintainers agree it. Keep each short: the rule, one line of why, an example clearly marked as _e.g._

## 1. A step is what the user does or sees — nothing else

Write each step as a real person's action or observation. Don't script what a user can't do (reach internal URLs, read internal state). Handle waiting by **observing the UI** — never a `sleep`, never polling internal state.

Why: an e2e test earns its keep by exercising the product exactly as a user meets it; the moment a step does something no user could, it stops testing the real path.

_e.g._ enter through the address a user actually opens and follow the app's own navigation, instead of jumping to an internal page; wait for the screen to show the result, not for a state file to flip.

**The exception — invariants the user can't see.** This is a security tool, and the UI can lie. So we still check internal truths (is the disk really unmounted? really ciphertext?) — but as **separate, clearly-labelled assertions**, never disguised as a step and never used as a wait.

## 2. Locate elements the way a human perceives them

Find things by their **role and visible text/label**, not by structure (CSS paths, form actions, element names). Be specific enough to be unambiguous.

Why: it matches how a person picks out a control, and it survives markup changes that don't change what the user sees.

_e.g._ "the button that says X" / "the field labelled Y" — not "the button inside the form that posts to /z". Where the surface is a canvas with no DOM (the streamed desktop), the same idea uses OCR: find the visible text or icon.

## 3. An action waits; it doesn't judge

A page-object *action* may use `expect` internally to **wait** — to block until what it did has settled (a navigation landed, the desktop painted) so the caller can safely continue. That's the action making itself reliable, not a test check.

But an action must never carry the test's **verdict** — the pass/fail the test is actually making. Keep that in a separate assertion helper the test calls.

Why: folding the verdict into an action hides what's under test and bundles two jobs into one.

_e.g._ `login.signIn(pw)` may wait for the desktop before handing it back; but "a wrong password is rejected" is `await login.enterPassword(pw)` (action) then `await login.expectError(/wrong/i)` (assertion) — never one `expectRejected(pw)` doing both.

---

_More principles land here as the maintainers agree them._
