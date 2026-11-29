import { test } from "node:test";
import assert from "node:assert/strict";

import { datapath, DATAPATH_SVG, COMPONENTS, WIRES, CONTROL_SIGNALS } from "../../src/datapath/index.js";
import { LABEL_SLOTS } from "../../src/datapath/svg.js";
import { controlSignals } from "../../src/datapath/control.js";
import { activePaths } from "../../src/datapath/activity.js";
import { flowSteps } from "../../src/datapath/flow.js";
import { INSTRUCTIONS } from "../../src/shared/instructions.js";
import { assemble } from "../../src/assembler/index.js";
import { decode } from "../../src/decoder/index.js";

const decoded = (source) => decode(assemble(source).program[0].word);

test("sw: the whole picture of one instruction", () => {
  const result = datapath(decoded("sw x8, 8(x0)"));
  assert.equal(result.signals.memWrite, 1);
  assert.ok(result.activeComponents.includes("DataMemory"));
  assert.ok(result.activeWires.includes("storeData"));
  assert.deepEqual(result.conditionalWires, []);
  assert.deepEqual(result.activeControls, ["memWrite", "aluSrc", "immSrc", "aluControl"]);
  assert.equal(result.steps.components.DataMemory, 7);
  assert.deepEqual(result.labels, {
    rs1: "rs1 x0", rs2: "rs2 x8", rd: "", imm: "imm 8", branchImm: "", aluOperation: "ADD",
    regWrite: "regWrite 0", memWrite: "memWrite 1", aluSrc: "aluSrc 1", memToReg: "memToReg 0",
    immSrc: "immSrc 1", aluControl: "aluControl 0000", branch: "branch 0", branchInvert: "branchInvert 0",
  });
});

test("labels follow the format: R has no immediate, I no rs2, B its offset into BranchImmGen", () => {
  const r = datapath(decoded("sub x7, x6, x5")).labels;
  assert.deepEqual([r.rs1, r.rs2, r.rd, r.imm, r.branchImm], ["rs1 x6", "rs2 x5", "rd x7", "", ""]);
  const i = datapath(decoded("addi x5, x0, -56")).labels;
  assert.deepEqual([i.rs1, i.rs2, i.rd, i.imm], ["rs1 x0", "", "rd x5", "imm -56"]);
  const b = datapath(decoded("bge x5, x6, -8")).labels;
  assert.deepEqual([b.rd, b.imm, b.branchImm, b.aluOperation, b.branchInvert],
    ["", "", "-8", "SLT", "branchInvert 1"]);
});

test("there is one label for every text slot of the drawing", () => {
  assert.deepEqual(Object.keys(datapath(decoded("add x1, x2, x3")).labels).sort(), Object.keys(LABEL_SLOTS).sort());
});

test("it only gathers the parts: same answers as control, activity and flow", () => {
  for (const { name, type } of INSTRUCTIONS) {
    const operands = { R: "x5, x6, x7", I: "x5, x6, 3", L: "x5, 8(x6)", S: "x7, 8(x6)", B: "x5, x6, 8" }[type];
    const word = decoded(`${name} ${operands}`);
    const paths = activePaths(word);
    const result = datapath(word);
    assert.deepEqual(result.signals, controlSignals(word), name);
    assert.deepEqual(
      [result.activeComponents, result.activeWires, result.conditionalWires],
      [paths.components, paths.wires, paths.conditionalWires], name);
    assert.deepEqual(result.steps, flowSteps(paths), name);
  }
});

test("aluControl is always highlighted; the other lines only when they carry a 1", () => {
  assert.deepEqual(datapath(decoded("add x1, x2, x3")).activeControls, ["regWrite", "aluControl"]);
  assert.deepEqual(datapath(decoded("lw x1, 0(x2)")).activeControls, ["regWrite", "aluSrc", "memToReg", "aluControl"]);
  assert.deepEqual(datapath(decoded("bne x1, x2, 8")).activeControls, ["aluControl", "branch", "branchInvert"]);
});

test("an invalid word returns an error, like decode; a valid result is frozen", () => {
  assert.deepEqual(datapath(decode(0xFFFFFFFF)), { error: "Not one of the 33 supported instructions" });
  const result = datapath(decoded("add x1, x2, x3"));
  assert.ok(Object.isFrozen(result) && Object.isFrozen(result.labels) && Object.isFrozen(result.activeControls));
});

test("the page gets the drawing and the hardware lists from this one file", () => {
  assert.ok(DATAPATH_SVG.startsWith("<svg"));
  assert.equal(COMPONENTS.length, 17);
  assert.equal(WIRES.length, 29);
  assert.equal(CONTROL_SIGNALS.length, 8);
});
