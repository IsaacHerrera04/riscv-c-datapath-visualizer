// The starting state of the page, read from index.html (node has no browser to click with).
// Before ① Compile the Output card has no tab: each step adds its own (asm → machine → VHDL).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync("index.html", "utf8");

// The opening tag of the element with this id.
const tag = (id) => html.match(new RegExp(`<[a-z]+[^>]*\\bid="${id}"[^>]*>`))?.[0] ?? "";

test("before compiling, every Output tab and panel is hidden and the empty message shows", () => {
  for (const name of ["asm", "machine", "vhdl"]) {
    assert.match(tag(`tab-${name}`), /\shidden\b/, `tab-${name}`);
    assert.match(tag(`panel-${name}`), /\shidden\b/, `panel-${name}`);
  }
  assert.ok(tag("output-empty") !== "", "the empty message exists");
  assert.doesNotMatch(tag("output-empty"), /\shidden\b/);
});

test("the tabs come in the order of the steps: assembly, machine code, VHDL", () => {
  const order = ["tab-asm", "tab-machine", "tab-vhdl"].map((id) => html.indexOf(`id="${id}"`));
  assert.deepEqual([...order].sort((a, b) => a - b), order);
});

test("About: the four steps of the flow and the Try it button", () => {
  assert.equal([...html.matchAll(/<li><strong/g)].length, 4);
  assert.ok(tag("try-it") !== "");
});
