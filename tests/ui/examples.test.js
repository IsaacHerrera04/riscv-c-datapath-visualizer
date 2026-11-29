import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";

import { EXAMPLES, examplesFor } from "../../src/ui/examples.js";
import { compile } from "../../src/compiler/index.js";
import { assemble } from "../../src/assembler/index.js";
import { decode } from "../../src/decoder/index.js";
import { INSTRUCTIONS } from "../../src/shared/instructions.js";

// Paths in EXAMPLES are relative to the repository root (where index.html is).
const source = (file) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");

test("every example points to an existing file and ids are unique", () => {
  for (const { id, file } of EXAMPLES) {
    assert.ok(existsSync(new URL(`../../${file}`, import.meta.url)), `${id}: ${file} not found`);
  }
  assert.equal(new Set(EXAMPLES.map((e) => e.id)).size, EXAMPLES.length);
});

test("both modes have examples, and the first one of each mode works (it is loaded on start)", () => {
  for (const mode of ["c", "asm"]) {
    const list = examplesFor(mode);
    assert.ok(list.length > 0, mode);
    assert.equal(list[0].expectErrors, false, `${mode}: first example`);
  }
});

test("C examples compile, except the one made to show errors", () => {
  for (const { id, file, expectErrors } of examplesFor("c")) {
    const { errors } = compile(source(file));
    assert.equal(errors.length > 0, expectErrors, `${id}: ${JSON.stringify(errors)}`);
  }
});

test("assembly examples assemble, except the one made to show errors", () => {
  for (const { id, file, expectErrors } of examplesFor("asm")) {
    const { errors } = assemble(source(file));
    assert.equal(errors.length > 0, expectErrors, `${id}: ${JSON.stringify(errors)}`);
  }
});

test("the 'each of the 33 instructions' example really uses all 33", () => {
  const { program } = assemble(source("scripts/demo/all-instructions.s"));
  const used = new Set(program.map(({ word }) => decode(word).name));
  assert.deepEqual([...used].sort(), INSTRUCTIONS.map((i) => i.name).sort());
});
