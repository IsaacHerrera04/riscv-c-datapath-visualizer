import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { tokenize } from "../../src/compiler/lexer.js";
import { parse } from "../../src/compiler/parser.js";
import { analyze } from "../../src/compiler/semantic.js";
import { generateArm, encodable } from "../../src/compiler/backends/arm.js";
import { compile } from "../../src/compiler/index.js";
import { assemble } from "../../src/assembler/index.js";
import { run } from "../helpers/rv32i-sim.js";
import { runArm } from "../helpers/arm-sim.js";
import { DEMOS, TRICKY } from "../helpers/programs.js";

// ---------- helpers ----------

const START = [".global _start", "_start:", "mov r11, #0x1000"];
const HALT = ["halt:", "b halt"];

// Runs the whole frontend + the ARM backend on "int main() { <code> }". The program must be valid.
function generate(code) {
  const source = `int main() {\n${code}\n}`;
  const parsed = parse(tokenize(source).tokens);
  assert.deepEqual(parsed.errors, [], "the test program must have no syntax errors");
  const checked = analyze(parsed.ast);
  assert.deepEqual(checked.errors, [], "the test program must have no semantic errors");
  return generateArm(checked.ast, checked.symbols, source);
}

// Instructions, labels and directives only: no comments, no blank lines, single spaces.
function code(asm) {
  return asm
    .split("\n")
    .map((line) => line.replace(/@.*/, "").trim().replace(/\s+/g, " "))
    .filter((line) => line !== "");
}

// Code of a program between the start (r11 = data base) and the final halt.
function body(source) {
  const { asm, errors } = generate(source);
  assert.deepEqual(errors, []);
  const lines = code(asm);
  assert.deepEqual(lines.slice(0, 3), START, "every program starts by setting the data base");
  assert.deepEqual(lines.slice(-2), HALT, "every program ends with halt");
  return lines.slice(3, -2);
}

const demo = (name) => readFileSync(`scripts/demo/${name}`, "utf8");

// ---------- program shape ----------

test("the output: header, memory map, _start, data base in r11, @ comments, b halt", () => {
  const { asm, errors } = generate("int a = 5;");
  assert.deepEqual(errors, []);
  assert.equal(asm,
    "@ ARM (A32), GNU assembler syntax (CPUlator: ARMv7).\n" +
    "@ r11 = 0x1000 is the data base: memory-map addresses are offsets from r11.\n" +
    "\n" +
    "@ Memory map\n" +
    "@   a      int      0x000\n" +
    "\n" +
    ".global _start\n" +
    "_start:\n" +
    "    mov   r11, #0x1000\n" +
    "\n" +
    "@ line 2: int a = 5;\n" +
    "    mov   r0, #5\n" +
    "    str   r0, [r11, #0]\n" +
    "\n" +
    "halt:\n" +
    "    b     halt\n");
});

test("compile() accepts the arm target with the same symbols as RISC-V", () => {
  const source = "int main() { int a; a = a + 1; }";
  const result = compile(source, "arm");
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.symbols, compile(source).symbols);
});

// ---------- immediates: 8 bits rotated by an even amount ----------

test("encodable: an 8-bit value rotated by an even amount", () => {
  for (const value of [0, 1, 255, 256, 0x3FC, 1020, 0x700, 0x1000, 0xFF000000, 0xF000000F]) {
    assert.equal(encodable(value), true, `0x${(value >>> 0).toString(16)}`);
  }
  for (const value of [257, 0x101, 0x1FE01, 2047, -1, -3, 0x102]) {
    assert.equal(encodable(value), false, `0x${(value >>> 0).toString(16)}`);
  }
});

test("constants: mov when encodable, mvn when ~k is, otherwise 2 instructions", () => {
  assert.deepEqual(body("int a; a = 7; a = -3; a = 0;"), [
    "mov r0, #7", "str r0, [r11, #0]",
    "mvn r0, #2", "str r0, [r11, #0]",   // ~2 = -3
    "mov r0, #0", "str r0, [r11, #0]",   // no zero register: 0 needs a mov too
  ]);
  assert.deepEqual(body("int a; a = 2047; a = -2048; a = 257;"), [
    "mov r0, #1792", "orr r0, r0, #255", "str r0, [r11, #0]",  // 0x700 | 0xFF
    "mvn r0, #1792", "bic r0, r0, #255", "str r0, [r11, #0]",  // ~0x700 with bits 0..7 cleared
    "mov r0, #256", "orr r0, r0, #1", "str r0, [r11, #0]",
  ]);
});

// ---------- arithmetic and logic ----------

test("register forms: add sub and orr eor", () => {
  assert.deepEqual(body("int a; int b; a = a + b; a = a - b; a = a & b; a = a | b; a = a ^ b;"), [
    "ldr r0, [r11, #0]", "ldr r1, [r11, #4]", "add r0, r0, r1", "str r0, [r11, #0]",
    "ldr r0, [r11, #0]", "ldr r1, [r11, #4]", "sub r0, r0, r1", "str r0, [r11, #0]",
    "ldr r0, [r11, #0]", "ldr r1, [r11, #4]", "and r0, r0, r1", "str r0, [r11, #0]",
    "ldr r0, [r11, #0]", "ldr r1, [r11, #4]", "orr r0, r0, r1", "str r0, [r11, #0]",
    "ldr r0, [r11, #0]", "ldr r1, [r11, #4]", "eor r0, r0, r1", "str r0, [r11, #0]",
  ]);
});

test("immediate twins: a + -5 → sub #5, a - -5 → add #5, a & -4 → bic #3", () => {
  const op = (expression) => body(`int a; a = ${expression};`)[1];
  assert.equal(op("a + 5"), "add r0, r0, #5");
  assert.equal(op("a + -5"), "sub r0, r0, #5");
  assert.equal(op("a - 5"), "sub r0, r0, #5");
  assert.equal(op("a - -5"), "add r0, r0, #5");
  assert.equal(op("a & -4"), "bic r0, r0, #3");
  assert.equal(op("a ^ 255"), "eor r0, r0, #255");
});

test("a constant that no twin can encode is loaded into a register", () => {
  assert.deepEqual(body("int a; a = a | 257;"), [
    "ldr r0, [r11, #0]", "mov r1, #256", "orr r1, r1, #1", "orr r0, r0, r1", "str r0, [r11, #0]",
  ]);
});

test("unary minus is rsb (reverse subtract: 0 - a)", () => {
  assert.deepEqual(body("int a; a = -a;"), ["ldr r0, [r11, #0]", "rsb r0, r0, #0", "str r0, [r11, #0]"]);
});

// ---------- shifts: part of the second operand ----------

test("shifts: mov rd, a, lsl #k / asr #k / lsl rb; a shift by 0 is a plain mov", () => {
  assert.deepEqual(body("int a; int b; a = a << 2; a = a >> 3; a = a << b; a = a >> 0;"), [
    "ldr r0, [r11, #0]", "mov r0, r0, lsl #2", "str r0, [r11, #0]",
    "ldr r0, [r11, #0]", "mov r0, r0, asr #3", "str r0, [r11, #0]",
    "ldr r0, [r11, #0]", "ldr r1, [r11, #4]", "mov r0, r0, lsl r1", "str r0, [r11, #0]",
    "ldr r0, [r11, #0]", "mov r0, r0", "str r0, [r11, #0]",
  ]);
});

test(">> on unsigned int is lsr", () => {
  assert.deepEqual(body("unsigned u; int b; u = u >> 3; u = u >> b;"), [
    "ldr r0, [r11, #0]", "mov r0, r0, lsr #3", "str r0, [r11, #0]",
    "ldr r0, [r11, #0]", "ldr r1, [r11, #4]", "mov r0, r0, lsr r1", "str r0, [r11, #0]",
  ]);
});

// ---------- memory ----------

test("loads by type: ldr ldrsh ldrh ldrsb ldrb; stores str strh strb", () => {
  assert.deepEqual(body("short s; unsigned short h; char c; unsigned char d; s = h; c = d; h = s; d = c;"), [
    "ldrh r0, [r11, #2]", "strh r0, [r11, #0]",
    "ldrb r0, [r11, #5]", "strb r0, [r11, #4]",
    "ldrsh r0, [r11, #0]", "strh r0, [r11, #2]",
    "ldrsb r0, [r11, #4]", "strb r0, [r11, #5]",
  ]);
});

test("variable index: one add with a shifted operand, then the array address as offset", () => {
  assert.deepEqual(body("int v[4]; char c[4]; int i; v[i] = c[i];"), [
    "ldr r0, [r11, #20]", "add r0, r11, r0", "ldrsb r0, [r0, #16]",
    "ldr r1, [r11, #20]", "add r1, r11, r1, lsl #2", "str r0, [r1, #0]",
  ]);
});

test("halfword above address 255: the high part is added to the base first", () => {
  // fill takes 300 bytes, so s is at 300 = 256 + 44 and w at 304
  assert.deepEqual(body("int fill[75]; short s; int w; s = 1; w = s;"), [
    "mov r0, #1", "add r1, r11, #256", "strh r0, [r1, #44]",
    "add r0, r11, #256", "ldrsh r0, [r0, #44]", "str r0, [r11, #304]", // ldr/str reach 4095
  ]);
});

// ---------- conditions: cmp sets flags, the branch reads them ----------

test("every condition is cmp + the branch with the OPPOSITE condition", () => {
  const branch = (cond) => body(`int a; int b; if (${cond}) a = 1;`).slice(2, 4);
  assert.deepEqual(branch("a < b"), ["cmp r0, r1", "bge L0"]);
  assert.deepEqual(branch("a >= b"), ["cmp r0, r1", "blt L0"]);
  assert.deepEqual(branch("a > b"), ["cmp r0, r1", "ble L0"]);
  assert.deepEqual(branch("a <= b"), ["cmp r0, r1", "bgt L0"]);
  assert.deepEqual(branch("a == b"), ["cmp r0, r1", "bne L0"]);
  assert.deepEqual(branch("a != b"), ["cmp r0, r1", "beq L0"]);
});

test("unsigned conditions use lo / hs / hi / ls", () => {
  const branch = (cond) => body(`unsigned a; unsigned b; if (${cond}) a = 1;`).slice(2, 4);
  assert.deepEqual(branch("a < b"), ["cmp r0, r1", "bhs L0"]);
  assert.deepEqual(branch("a >= b"), ["cmp r0, r1", "blo L0"]);
  assert.deepEqual(branch("a > b"), ["cmp r0, r1", "bls L0"]);
  assert.deepEqual(branch("a <= b"), ["cmp r0, r1", "bhi L0"]);
});

test("cmp with an encodable constant uses #k; otherwise the constant is loaded", () => {
  assert.deepEqual(body("int a; if (a < 10) a = 1;").slice(0, 3), ["ldr r0, [r11, #0]", "cmp r0, #10", "bge L0"]);
  assert.deepEqual(body("int a; if (a < -5) a = 1;").slice(0, 4),
    ["ldr r0, [r11, #0]", "mvn r1, #4", "cmp r0, r1", "bge L0"]);
});

test("if (x) is cmp x, #0 + beq; loops jump back with b", () => {
  assert.deepEqual(body("int i; while (i) i--;"), [
    "L0:", "ldr r0, [r11, #0]", "cmp r0, #0", "beq L1",
    "ldr r0, [r11, #0]", "sub r0, r0, #1", "str r0, [r11, #0]",
    "b L0", "L1:",
  ]);
});

test("comparisons as values: cmp + mov #0 + conditional mov #1", () => {
  assert.deepEqual(body("int a; int b; int r; r = a <= b;"), [
    "ldr r0, [r11, #0]", "ldr r1, [r11, #4]", "cmp r0, r1", "mov r0, #0", "movle r0, #1", "str r0, [r11, #8]",
  ]);
  assert.deepEqual(body("unsigned u; int r; r = u > 3;"), [
    "ldr r0, [r11, #0]", "cmp r0, #3", "mov r0, #0", "movhi r0, #1", "str r0, [r11, #4]",
  ]);
});

// ---------- limits ----------

test("an expression that needs more than 12 registers is an error (the ARM pool)", () => {
  let expression = "a";
  for (let i = 0; i < 12; i++) expression = `a + (${expression})`;
  const { errors } = generate(`int a;\na = ${expression};`);
  assert.deepEqual(errors, [{
    line: 3,
    message: "expression too complex: it needs more than 12 registers; split it into several statements",
  }]);
});

// ---------- the same program gives the same memory on RISC-V and ARM ----------

function bothMemories(source) {
  const riscv = compile(source, "riscv");
  assert.deepEqual(riscv.errors, []);
  const riscvRun = run(assemble(riscv.asm).program.map((instruction) => instruction.word));

  const arm = compile(source, "arm");
  assert.deepEqual(arm.errors, []);
  const armRun = runArm(arm.asm);

  assert.ok(riscvRun.halted && armRun.halted, "both programs must reach halt");
  return { riscv: riscvRun.memory, arm: armRun.memory };
}

for (const name of DEMOS) {
  test(`${name}: ARM leaves the same data memory as RISC-V`, () => {
    const { riscv, arm } = bothMemories(demo(name));
    assert.deepEqual(arm, riscv);
  });
}

for (const [name, source] of Object.entries(TRICKY)) {
  test(`${name}: ARM leaves the same data memory as RISC-V`, () => {
    const { riscv, arm } = bothMemories(source);
    assert.deepEqual(arm, riscv);
  });
}

// ---------- the test simulator itself enforces the ARM rules ----------

test("arm-sim rejects what ARM does not allow", () => {
  assert.throws(() => runArm("    mov r0, #257\n"), /immediate 257 is not encodable/);
  assert.throws(() => runArm("    ldrh r0, [r11, #256]\n"), /ldrh offset 256 is larger than 255/);
  assert.throws(() => runArm("    mov r13, #0\n"), /invalid register 'r13'/);
  assert.throws(() => runArm("    mov r0, r1, asr #0\n"), /asr #0 is out of range/);
  assert.throws(() => runArm("    blt r0, r1, L0\n"), /a branch needs one label/);
});

test("arm-sim flags: signed and unsigned views of the same cmp", () => {
  // -1 vs 1: signed -1 < 1 (lt); unsigned 0xFFFFFFFF > 1 (hi)
  const { registers } = runArm(
    "    mvn r0, #0\n    mov r1, #1\n    cmp r0, r1\n    mov r2, #0\n    movlt r2, #1\n" +
    "    mov r3, #0\n    movhi r3, #1\nhalt:\n    b halt\n");
  assert.equal(registers[2], 1);
  assert.equal(registers[3], 1);
});
