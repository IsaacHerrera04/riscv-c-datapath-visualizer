import { test } from "node:test";
import assert from "node:assert/strict";

import { hexWord, hexAddress, segmentColor, splitSource, lineRange, TYPE_NAMES } from "../../src/ui/format.js";

test("hexWord: 8 digits, uppercase, also for words with bit 31 set", () => {
  assert.equal(hexWord(0x00502023), "0x00502023");
  assert.equal(hexWord(0xFE0C9EE3), "0xFE0C9EE3");
  assert.equal(hexWord(-1), "0xFFFFFFFF", "a negative JS number is shown as its 32 bits");
});

test("hexAddress: 3 digits cover the whole instruction memory", () => {
  assert.deepEqual([0, 28, 1020].map(hexAddress), ["0x000", "0x01C", "0x3FC"]);
});

test("segmentColor: immediates and functs share a color", () => {
  assert.deepEqual(["imm[11:5]", "imm[4:1|11]", "funct3", "funct7", "rd", "opcode"].map(segmentColor),
    ["imm", "imm", "funct", "funct", "rd", "opcode"]);
});

test("splitSource: separates the label and drops the comment", () => {
  assert.deepEqual(splitSource("loop:  addi x5,x5,1   # i++"), { label: "loop", text: "addi x5, x5, 1" });
  assert.deepEqual(splitSource("    sw   x0, 24(x0)"), { label: null, text: "sw x0, 24(x0)" });
  assert.deepEqual(splitSource("halt: beq x0, x0, halt"), { label: "halt", text: "beq x0, x0, halt" });
});

test("lineRange: positions of a line, for selecting it in the editor", () => {
  const text = "int main() {\n  x = ;\n}";
  assert.deepEqual(lineRange(text, 1), { start: 0, end: 12 });
  assert.deepEqual(lineRange(text, 2), { start: 13, end: 20 });
  assert.equal(text.slice(13, 20), "  x = ;");
  assert.deepEqual(lineRange(text, 99), lineRange(text, 3), "past the end → last line");
});

test("TYPE_NAMES has the five instruction types", () => {
  assert.deepEqual(Object.keys(TYPE_NAMES), ["R", "I", "L", "S", "B"]);
});
