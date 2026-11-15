// Tests for the decoy-word rules (shared/src/prefix.ts). Run against compiled dist.
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  validateWord,
  normalizeBase,
  isDecoy,
  suggestPrefix,
} from "../packages/shared/dist/index.js";

test("validateWord: accepts a good word", () => {
  const r = validateWord("reindeer-forest");
  assert.equal(r.ok, true);
  assert.equal(r.word, "reindeer-forest");
});

test("validateWord: trims surrounding whitespace", () => {
  const r = validateWord("  mango-tree  ");
  assert.equal(r.ok, true);
  assert.equal(r.word, "mango-tree");
});

test("validateWord: rejects only URL-unsafe input (spaces, punctuation, accents, . / ..)", () => {
  for (const bad of [
    "",
    "two words",
    "réndeer",
    "rein/deer",
    "hi!",
    "a#b",
    "a?b",
    "a%b",
    ".",
    "..",
  ]) {
    assert.equal(validateWord(bad).ok, false, `should reject ${JSON.stringify(bad)}`);
  }
});

test("validateWord: accepts the URL-unreserved set (letters any case, digits, - . _ ~)", () => {
  for (const good of [
    "Reindeer",
    "rein_deer",
    "rein.deer",
    "-hello-",
    "a--b",
    "x~y",
    "MixedCase123",
    "a-b_c.d~e",
  ]) {
    assert.equal(validateWord(good).ok, true, `should accept ${JSON.stringify(good)}`);
  }
});

test("validateWord: NO length floor — the user may choose any length", () => {
  assert.equal(validateWord("x").ok, true, "a 1-char word is the user's call");
  assert.equal(validateWord("ab").ok, true, "short is allowed");
  assert.equal(validateWord("a".repeat(80)).ok, true, "long is allowed too");
});

test("normalizeBase: empty/unset -> '' (no decoy)", () => {
  assert.equal(normalizeBase(undefined), "");
  assert.equal(normalizeBase(""), "");
  assert.equal(normalizeBase("   "), "");
});

test("normalizeBase: a valid '/word' passes through; junk falls back to '' (fail-safe)", () => {
  assert.equal(normalizeBase("/reindeer-forest"), "/reindeer-forest");
  assert.equal(normalizeBase("reindeer-forest"), "", "must be rooted (leading slash)");
  assert.equal(normalizeBase("/Bad Word!"), "", "invalid word -> no decoy, never a broken route");
  assert.equal(normalizeBase("/ab"), "/ab", "a short word is valid now — no length floor");
  assert.equal(
    normalizeBase("/Hello.World_2~x"),
    "/Hello.World_2~x",
    "the full unreserved set passes through",
  );
});

test("isDecoy: on only when a base is set", () => {
  assert.equal(isDecoy(""), false);
  assert.equal(isDecoy("/reindeer-forest"), true);
});

test("suggestPrefix: 2-word default is two hyphen-joined words and always valid", () => {
  for (let i = 0; i < 200; i++) {
    const s = suggestPrefix(); // default 2 words
    assert.equal(s.split("-").length, 2, `two words: ${s}`);
    assert.ok(validateWord(s).ok, `must validate: ${s}`);
  }
});

test("suggestPrefix: 1-word option is a single hyphen-free word, always valid", () => {
  for (let i = 0; i < 200; i++) {
    const s = suggestPrefix(1);
    assert.ok(!s.includes("-"), `one word, no hyphen: ${s}`);
    assert.ok(validateWord(s).ok, `must validate: ${s}`);
  }
});

test("suggestPrefix: pronounceable (only the allowed lowercase letters and hyphen)", () => {
  assert.match(suggestPrefix(2), /^[a-z]+-[a-z]+$/);
});
