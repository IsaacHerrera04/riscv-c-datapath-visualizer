// The pipeline demos (scripts/demo/pipeline-*.c): programs for the team's pipelined processor
// with a hazard unit. Their results are checked like any demo, and the hazard counts written in
// their comments are checked with the 5-stage model of tests/helpers/pipeline-hazards.js.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { compile } from "../src/compiler/index.js";
import { assemble } from "../src/assembler/index.js";
import { run, readWord } from "./helpers/rv32i-sim.js";
import { analyzeHazards } from "./helpers/pipeline-hazards.js";

function wordsOf(asm) {
  const { program, errors } = assemble(asm);
  assert.deepEqual(errors, []);
  return program.map(({ word }) => word);
}

// Compiles a demo, runs it and returns its variables (all int) and its hazard report.
function runDemo(name) {
  const compiled = compile(readFileSync(`scripts/demo/${name}`, "utf8"));
  assert.deepEqual(compiled.errors, []);
  const words = wordsOf(compiled.asm);
  const { memory, halted } = run(words);
  assert.ok(halted);
  const values = Object.fromEntries(compiled.symbols.map(({ name: variable, address }) => [variable, readWord(memory, address)]));
  return { values, hazards: analyzeHazards(words) };
}

const counts = ({ forwardExMem, forwardMemWb, loadUseStalls, takenBranches }) =>
  ({ forwardExMem, forwardMemWb, loadUseStalls, takenBranches });

// ---------- the three demos: results and the hazards they show ----------

test("pipeline 1 (forwarding): a = 9, b = 3, only EX/MEM forwardings, no stalls, no branches", () => {
  const { values, hazards } = runDemo("pipeline-forwarding.c");
  assert.deepEqual(values, { a: 9, b: 3 });
  assert.deepEqual(counts(hazards), { forwardExMem: 8, forwardMemWb: 0, loadUseStalls: 0, takenBranches: 0 });
});

test("pipeline 2 (load-use): c = 12, d = 7, two stalls", () => {
  const { values, hazards } = runDemo("pipeline-load-use.c");
  assert.deepEqual(values, { a: 5, b: 7, c: 12, d: 7 });
  assert.deepEqual(counts(hazards), { forwardExMem: 4, forwardMemWb: 2, loadUseStalls: 2, takenBranches: 0 });
});

test("pipeline 3 (branches): i = 4, n = 8, five taken branches (4 loop jumps + the exit)", () => {
  const { values, hazards } = runDemo("pipeline-branches.c");
  assert.deepEqual(values, { i: 4, n: 8 });
  assert.deepEqual(counts(hazards), { forwardExMem: 13, forwardMemWb: 13, loadUseStalls: 8, takenBranches: 5 });
});

test("the demos are offered by the page", async () => {
  const { examplesFor } = await import("../src/ui/examples.js");
  const ids = examplesFor("c").map(({ id }) => id);
  for (const id of ["pipeline-forwarding", "pipeline-load-use", "pipeline-branches"]) assert.ok(ids.includes(id), id);
});

// ---------- the hazard model itself, on tiny hand-written programs ----------

const HALT = "halt: beq x0, x0, halt\n";
const kinds = (asm) => analyzeHazards(wordsOf(asm + HALT)).events.map(({ step, kind, register }) => [step, kind, register]);

test("model: the writer right before → forward EX/MEM; two before → forward MEM/WB", () => {
  assert.deepEqual(kinds("addi x5, x0, 1\naddi x6, x5, 1\n"), [[1, "forward EX/MEM", 5]]);
  assert.deepEqual(kinds("addi x5, x0, 1\naddi x7, x0, 2\nadd x6, x5, x0\n"), [[2, "forward MEM/WB", 5]]);
});

test("model: three or more instructions apart needs nothing (register file)", () => {
  assert.deepEqual(kinds("addi x5, x0, 1\naddi x7, x0, 2\naddi x8, x0, 3\nadd x6, x5, x0\n"), []);
});

test("model: a load right before → one stall, then MEM/WB forwarding of the same register", () => {
  assert.deepEqual(kinds("lw x5, 0(x0)\naddi x6, x5, 1\n"), [[1, "load-use stall", 5], [1, "forward MEM/WB", 5]]);
});

test("model: a load two before needs no stall, only MEM/WB forwarding", () => {
  assert.deepEqual(kinds("lw x5, 0(x0)\naddi x7, x0, 1\nadd x6, x5, x7\n"), [[2, "forward MEM/WB", 5], [2, "forward EX/MEM", 7]]);
});

test("model: x0 is never a dependency, even right after an instruction 'writing' it", () => {
  assert.deepEqual(kinds("addi x0, x0, 1\nadd x6, x0, x0\n"), []);
});

test("model: stores and branches read registers too (data of sw, operands of beq)", () => {
  assert.deepEqual(kinds("addi x5, x0, 1\nsw x5, 0(x0)\n"), [[1, "forward EX/MEM", 5]]);
  assert.deepEqual(kinds("addi x5, x0, 1\nbeq x5, x0, end\nend:\n"), [[1, "forward EX/MEM", 5]]);
});

test("model: a taken branch flushes, so the instruction after the target is not 'right after' it", () => {
  const events = kinds("addi x5, x0, 1\nbeq x0, x0, next\naddi x9, x0, 9\nnext: addi x6, x5, 1\n");
  assert.deepEqual(events, [[1, "taken branch (flush)", null]]); // x5 is 4 slots back: no forwarding
});
