// The copies made for the web simulators (src/simulators/index.js): only the data accesses change,
// and the Venus copy of every C example gives the same results as the normal program.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { compile } from "../src/compiler/index.js";
import { assemble } from "../src/assembler/index.js";
import { forSimulator, SIMULATORS, VENUS_DATA_BASE, MIPS_DATA_BASE } from "../src/simulators/index.js";
import { EXAMPLES } from "../src/ui/examples.js";
import { run, load } from "./helpers/rv32i-sim.js";
import { runMips } from "./helpers/mips-sim.js";

const GP = 3; // x3

const C_EXAMPLES = EXAMPLES.filter(({ mode, expectErrors }) => mode === "c" && !expectErrors);

function compileFile(file, target = "riscv") {
  const compiled = compile(readFileSync(file, "utf8"), target);
  assert.deepEqual(compiled.errors, []);
  return compiled;
}

function wordsOf(asm) {
  const { program, errors } = assemble(asm);
  assert.deepEqual(errors, []);
  return program.map(({ word }) => word);
}

// Every variable's values as a list (one element for a scalar, whose length is null), read with its own load instruction.
const LOAD_OF = { 1: "lb", 2: "lh", 4: "lw" };
function variables(symbols, memory) {
  return symbols.map(({ name, address, size, length }) =>
    [name, Array.from({ length: length ?? 1 }, (_, k) => load(LOAD_OF[size] ?? "lw", memory, address + k * size))]);
}

// Lines that are not comments and not empty: the instructions and labels.
const code = (text) => text.split("\n").filter((line) => line.trim() !== "" && !line.trim().startsWith("#"));

// ---------- RISC-V → Venus: the rules ----------

test("a load/store with base x0 only changes its base to x3", () => {
  const { text } = forSimulator("    lw   x5, 24(x0)\n    sw   x5, 20(x0)\n    sb   x6, 3(x0)", "riscv");
  assert.deepEqual(code(text), ["    lw   x5, 24(x3)", "    sw   x5, 20(x3)", "    sb   x6, 3(x3)"]);
});

test("an indexed access gets add x3 AFTER the slli and right before the load/store", () => {
  const asm = "    lw   x6, 20(x0)\n    slli x6, x6, 2\n    lw   x6, 0(x6)";
  assert.deepEqual(code(forSimulator(asm, "riscv").text), [
    "    lw   x6, 20(x3)",
    "    slli x6, x6, 2",
    "    add  x6, x6, x3",
    "    lw   x6, 0(x6)",
  ]);
});

test("a char index (no slli) also gets the add before the access", () => {
  const asm = "    lw   x6, 64(x0)\n    sb   x5, 4(x6)";
  assert.deepEqual(code(forSimulator(asm, "riscv").text), ["    lw   x6, 64(x3)", "    add  x6, x6, x3", "    sb   x5, 4(x6)"]);
});

test("every other x0 stays: addi, sw x0 as the value, branches", () => {
  const asm = "    addi x6, x0, 5\n    sw   x0, 24(x0)\n    beq  x0, x0, halt\nhalt:\n    beq  x0, x0, halt";
  assert.deepEqual(code(forSimulator(asm, "riscv").text), [
    "    addi x6, x0, 5", "    sw   x0, 24(x3)", "    beq  x0, x0, halt", "halt:", "    beq  x0, x0, halt",
  ]);
});

test("the compiler never uses x3 by itself, so the base register is free", () => {
  for (const { file } of C_EXAMPLES) assert.doesNotMatch(compileFile(file).asm, /\bx3\b/, file);
});

// ---------- the Venus copy really runs: data from 0x10000000 ----------

// Runs the Venus copy with x3 = 0x10000000 and data memory starting there.
function runVenus(file) {
  const compiled = compileFile(file);
  const { text } = forSimulator(compiled.asm, "riscv");
  const result = run(wordsOf(text), { dataBase: VENUS_DATA_BASE, registers: { [GP]: VENUS_DATA_BASE } });
  assert.ok(result.halted, file);
  return { compiled, result, values: Object.fromEntries(variables(compiled.symbols, result.memory)) };
}

test("Venus results: sum = 15, fib[11] = 89, max = 42, n = 8 (also in x5, the returned value)", () => {
  const cases = [
    ["scripts/demo/sum-array.c", (v) => v.sum[0], 15],
    ["scripts/demo/fibonacci.c", (v) => v.fib[11], 89],
    ["scripts/demo/max-of-array.c", (v) => v.max[0], 42],
    ["scripts/demo/pipeline-branches.c", (v) => v.n[0], 8],
  ];
  for (const [file, pick, expected] of cases) {
    const { values, result } = runVenus(file);
    assert.equal(pick(values), expected, file);
    assert.equal(result.registers[5], expected, `${file}: x5`);
  }
});

test("every C example leaves the same variables in Venus as on our hardware (data at 0)", () => {
  for (const { file } of C_EXAMPLES) {
    const { compiled, values } = runVenus(file);
    const normal = run(wordsOf(compiled.asm));
    assert.deepEqual(values, Object.fromEntries(variables(compiled.symbols, normal.memory)), file);
  }
});

// ---------- MIPS → CPUlator ----------

test("MIPS: starts at _start loading $gp = 0x1000 and drops the MARS note", () => {
  const { text } = forSimulator(compileFile("scripts/demo/sum-array.c", "mips").asm, "mips");
  assert.deepEqual(code(text).slice(0, 3), [".global _start", "_start:", `    addiu $gp, $zero, 0x${MIPS_DATA_BASE.toString(16)}`]);
  assert.doesNotMatch(text, /MARS/);
  assert.match(text, /# Memory map/);
});

test("MIPS: $zero bases become $gp, addu $gp goes after the sll, other $zero stay", () => {
  const asm = [
    "    sw    $zero, 24($zero)",
    "    addiu $t1, $zero, 5",
    "    lw    $t1, 20($zero)",
    "    sll   $t1, $t1, 2",
    "    lw    $t1, 0($t1)",
    "    beq   $zero, $zero, halt",
  ].join("\n");
  assert.deepEqual(code(forSimulator(asm, "mips").text).slice(3), [
    "    sw    $zero, 24($gp)",
    "    addiu $t1, $zero, 5",
    "    lw    $t1, 20($gp)",
    "    sll   $t1, $t1, 2",
    "    addu  $t1, $t1, $gp",
    "    lw    $t1, 0($t1)",
    "    beq   $zero, $zero, halt",
  ]);
});

test("MIPS: the compiler never uses $gp, and every data access of the examples is moved", () => {
  for (const { file } of C_EXAMPLES) {
    const { asm } = compileFile(file, "mips");
    assert.doesNotMatch(asm, /\$gp/, file);
    const lines = code(forSimulator(asm, "mips").text);
    assert.ok(!lines.some((line) => /\(\$zero\)/.test(line)), `${file}: an access still uses $zero`);
    lines.forEach((line, k) => {
      const indexed = /^\s*(lw|lh|lhu|lb|lbu|sw|sh|sb)\s.*\((\$[ts]\d)\)$/.exec(line);
      if (indexed) assert.equal(lines[k - 1].trim().replace(/\s+/g, " "), `addu ${indexed[2]}, ${indexed[2]}, $gp`, file);
    });
  }
});

test("MIPS: the CPUlator copy of every C example runs with data at 0x1000 and leaves the same variables", () => {
  for (const { file } of C_EXAMPLES) {
    const { asm, symbols } = compileFile(file, "mips");
    const normal = runMips(asm);
    const adapted = runMips(forSimulator(asm, "mips").text, { dataBase: MIPS_DATA_BASE });
    assert.ok(normal.halted && adapted.halted, file);
    assert.deepEqual(variables(symbols, adapted.memory), variables(symbols, normal.memory), file);
  }
});

// ---------- ARM → CPUlator ----------

test("ARM: the text is returned unchanged (it already uses r11 = 0x1000)", () => {
  for (const { file } of C_EXAMPLES) {
    const { asm } = compileFile(file, "arm");
    assert.equal(forSimulator(asm, "arm").text, asm, file);
  }
});

test("each target has a simulator with a name and an https URL; unknown targets give null", () => {
  for (const id of ["riscv", "mips", "arm"]) {
    const { name, url } = SIMULATORS.get(id);
    assert.ok(name.length > 0);
    assert.match(url, /^https:\/\//);
  }
  assert.equal(forSimulator("", "x86"), null);
});
