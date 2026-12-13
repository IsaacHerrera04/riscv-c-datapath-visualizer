// The page in English and Spanish: both dictionaries must cover the same texts, and every key the
// HTML or main.js asks for must exist. (Whether a translation is GOOD is checked by reading it.)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  TEXTS, LANGUAGES, DEFAULT_LANGUAGE, initialLanguage, ES_EXAMPLE_LABELS, ES_TYPE_NAMES, ES_SIGNAL_MEANINGS,
} from "../../src/ui/i18n.js";
import { EXAMPLES } from "../../src/ui/examples.js";
import { TYPE_NAMES } from "../../src/ui/format.js";
import { CONTROL_SIGNALS } from "../../src/datapath/index.js";

const html = readFileSync("index.html", "utf8");
const mainJs = readFileSync("src/ui/main.js", "utf8");

test("there are two languages, English first (the default)", () => {
  assert.deepEqual(LANGUAGES, ["en", "es"]);
  assert.equal(DEFAULT_LANGUAGE, "en");
  assert.deepEqual(Object.keys(TEXTS), LANGUAGES);
});

test("English and Spanish have exactly the same keys", () => {
  assert.deepEqual(Object.keys(TEXTS.es).sort(), Object.keys(TEXTS.en).sort());
});

test("a text with values is a function in both languages, with the same number of values", () => {
  for (const key of Object.keys(TEXTS.en)) {
    const [en, es] = [TEXTS.en[key], TEXTS.es[key]];
    assert.equal(typeof es, typeof en, key);
    if (typeof en === "function") {
      assert.equal(es.length, en.length, key);
      const values = Array.from({ length: en.length }, (_, i) => `v${i}`);
      for (const text of [en(...values), es(...values)]) {
        assert.equal(typeof text, "string", key);
        for (const value of values) assert.ok(text.includes(value), `${key} shows ${value}`);
      }
    } else {
      assert.ok(en.trim() !== "" && es.trim() !== "", key);
    }
  }
});

test("plural of errors: 1 error / 2 errors, 1 error / 2 errores", () => {
  assert.equal(TEXTS.en["status.errors"](1), "1 error");
  assert.equal(TEXTS.en["status.errors"](2), "2 errors");
  assert.equal(TEXTS.es["status.errors"](1), "1 error");
  assert.equal(TEXTS.es["status.errors"](2), "2 errores");
});

test("every key used in index.html exists", () => {
  const keys = [...html.matchAll(/data-i18n(?:-html|-label)?="([^"]+)"/g)].map((match) => match[1]);
  assert.ok(keys.length > 30, "the page marks its texts");
  for (const key of keys) assert.ok(key in TEXTS.en, key);
});

test("every key used in main.js exists", () => {
  const keys = [...mainJs.matchAll(/\b(?:t|setText\([^,]+,|setStatus)\(?\s*"([a-z]+\.[A-Za-z.]+)"/g)].map((match) => match[1]);
  assert.ok(keys.length > 15, "main.js writes its texts through keys");
  for (const key of keys) assert.ok(key in TEXTS.en, key);
});

test("main.js writes no English sentence directly into the page", () => {
  assert.doesNotMatch(mainJs, /setStatus\(`/);
  assert.doesNotMatch(mainJs, /textContent = "[A-Z]/);
});

test("HTML texts only use simple formatting tags (no scripts, no attributes)", () => {
  for (const language of LANGUAGES) {
    for (const [key, text] of Object.entries(TEXTS[language])) {
      if (typeof text !== "string") continue;
      for (const [, tag] of text.matchAll(/<\/?([a-z]+)[^>]*>/g)) {
        assert.ok(["p", "li", "strong", "em", "code", "kbd", "span"].includes(tag), `${language} ${key}: <${tag}>`);
      }
      assert.doesNotMatch(text, /<[a-z]+ [^>]*>/, `${language} ${key}: tags without attributes`);
    }
  }
});

test("Spanish names exist for every example, instruction type and control signal", () => {
  assert.deepEqual(Object.keys(ES_EXAMPLE_LABELS).sort(), EXAMPLES.map(({ id }) => id).sort());
  assert.deepEqual(Object.keys(ES_TYPE_NAMES), Object.keys(TYPE_NAMES));
  assert.deepEqual(Object.keys(ES_SIGNAL_MEANINGS), CONTROL_SIGNALS.map(({ name }) => name));
});

test("initial language: the link, then the saved choice, then the browser, else English", () => {
  assert.equal(initialLanguage({ linked: "es", saved: "en", browser: "en-US" }), "es");
  assert.equal(initialLanguage({ linked: null, saved: "es", browser: "en-US" }), "es");
  assert.equal(initialLanguage({ linked: "fr", saved: "en", browser: "es-MX" }), "en");
  assert.equal(initialLanguage({ browser: "es-MX" }), "es");
  assert.equal(initialLanguage({ browser: "ES" }), "es");
  assert.equal(initialLanguage({ browser: "de-DE" }), "en");
  assert.equal(initialLanguage(), "en");
});
