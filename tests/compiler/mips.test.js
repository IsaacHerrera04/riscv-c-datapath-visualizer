import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { tokenize } from "../../src/compiler/lexer.js";
import { parse } from "../../src/compiler/parser.js";
import { analyze } from "../../src/compiler/semantic.js";
import { generateMips } from "../../src/compiler/backends/mips.js";
import { compile } from "../../src/compiler/index.js";
import { assemble } from "../../src/assembler/index.js";
import { run } from "../helpers/rv32i-sim.js";
import { runMips } from "../helpers/mips-sim.js";

// ---------- helpers ----------

const HALT = ["halt:", "beq $zero, $zero, halt"];

// Runs the whole frontend + the MIPS backend on "int main() { <code> }". The program must be valid.
function generate(code) {
  const source = `int main() {\n${code}\n}`;
  const parsed = parse(tokenize(source).tokens);
  assert.deepEqual(parsed.errors, [], "the test program must have no syntax errors");
  const checked = analyze(parsed.ast);
  assert.deepEqual(checked.errors, [], "the test program must have no semantic errors");
  return generateMips(checked.ast, checked.symbols, source);
}

// Instructions and labels only: no comments, no blank lines, single spaces.
function code(asm) {
  return asm
    .split("\n")
    .map((line) => line.replace(/#.*/, "").trim().replace(/\s+/g, " "))
    .filter((line) => line !== "");
}

// Code of a program without the final halt (every program ends with it).
function body(source) {
  const { asm, errors } = generate(source);
  assert.deepEqual(errors, []);
  const lines = code(asm);
  assert.deepEqual(lines.slice(-2), HALT, "every program ends with halt");
  return lines.slice(0, -2);
}

const demo = (name) => readFileSync(`scripts/demo/${name}`, "utf8");

// ---------- program shape ----------

test("the output starts with the MARS convention and the memory map", () => {
  const { asm, errors } = generate("int a = 5;");
  assert.deepEqual(errors, []);
  assert.equal(asm,
    "# MIPS32, MARS convention (no branch delay slots).\n" +
    "# Variables live at address 0: in MARS choose Settings > Memory Configuration >\n" +
    "# \"Compact, Data at Address 0\".\n" +
    "\n" +
    "# Memory map\n" +
    "#   a      int      0x000\n" +
    "\n" +
    "# line 2: int a = 5;\n" +
    "    addiu $t0, $zero, 5\n" +
    "    sw    $t0, 0($zero)\n" +
    "\n" +
    "halt:\n" +
    "    beq   $zero, $zero, halt\n");
});

test("compile() accepts the mips target", () => {
  const result = compile("int main() { int a; a = a + 1; }", "mips");
  assert.deepEqual(result.errors, []);
  assert.match(result.asm, /addiu \$t0, \$t0, 1/);
});

// ---------- arithmetic: the "u" versions never trap on overflow ----------

test("constants: addiu from $zero; zero is $zero itself", () => {
  assert.deepEqual(body("int a; a = 7; a = 0;"), [
    "addiu $t0, $zero, 7", "sw $t0, 0($zero)",
    "sw $zero, 0($zero)",
  ]);
});

test("addu / subu with registers, addiu with a constant", () => {
  assert.deepEqual(body("int a; int b; a = a + b; a = a - b; a = a + 5;"), [
    "lw $t0, 0($zero)", "lw $t1, 4($zero)", "addu $t0, $t0, $t1", "sw $t0, 0($zero)",
    "lw $t0, 0($zero)", "lw $t1, 4($zero)", "subu $t0, $t0, $t1", "sw $t0, 0($zero)",
    "lw $t0, 0($zero)", "addiu $t0, $t0, 5", "sw $t0, 0($zero)",
  ]);
});

test("a - k is addiu with -k; even k = -2048 fits (16-bit immediate)", () => {
  assert.deepEqual(body("int a; a = a - 3; a = a - -2048;"), [
    "lw $t0, 0($zero)", "addiu $t0, $t0, -3", "sw $t0, 0($zero)",
    "lw $t0, 0($zero)", "addiu $t0, $t0, 2048", "sw $t0, 0($zero)",
  ]);
});

test("unary minus is subu from $zero", () => {
  assert.deepEqual(body("int a; a = -a;"), ["lw $t0, 0($zero)", "subu $t0, $zero, $t0", "sw $t0, 0($zero)"]);
});

// ---------- logic: andi / ori / xori zero-extend ----------

test("logic with a constant ≥ 0 uses the immediate form", () => {
  assert.deepEqual(body("int a; a = a & 15; a = a | 1; a = a ^ 2047;"), [
    "lw $t0, 0($zero)", "andi $t0, $t0, 15", "sw $t0, 0($zero)",
    "lw $t0, 0($zero)", "ori $t0, $t0, 1", "sw $t0, 0($zero)",
    "lw $t0, 0($zero)", "xori $t0, $t0, 2047", "sw $t0, 0($zero)",
  ]);
});

test("logic with a negative constant loads it first (andi would zero-extend -4)", () => {
  assert.deepEqual(body("int a; a = a & -4; a = a ^ -1;"), [
    "lw $t0, 0($zero)", "addiu $t1, $zero, -4", "and $t0, $t0, $t1", "sw $t0, 0($zero)",
    "lw $t0, 0($zero)", "addiu $t1, $zero, -1", "xor $t0, $t0, $t1", "sw $t0, 0($zero)",
  ]);
});

// ---------- shifts: the names are the opposite of RISC-V ----------

test("shift by a constant is sll / sra; by a register sllv / srav", () => {
  assert.deepEqual(body("int a; int b; a = a << 2; a = a >> 3; a = a << b; a = a >> b;"), [
    "lw $t0, 0($zero)", "sll $t0, $t0, 2", "sw $t0, 0($zero)",
    "lw $t0, 0($zero)", "sra $t0, $t0, 3", "sw $t0, 0($zero)",
    "lw $t0, 0($zero)", "lw $t1, 4($zero)", "sllv $t0, $t0, $t1", "sw $t0, 0($zero)",
    "lw $t0, 0($zero)", "lw $t1, 4($zero)", "srav $t0, $t0, $t1", "sw $t0, 0($zero)",
  ]);
});

test(">> on unsigned int is logical: srl / srlv", () => {
  assert.deepEqual(body("unsigned u; int b; u = u >> 3; u = u >> b;"), [
    "lw $t0, 0($zero)", "srl $t0, $t0, 3", "sw $t0, 0($zero)",
    "lw $t0, 0($zero)", "lw $t1, 4($zero)", "srlv $t0, $t0, $t1", "sw $t0, 0($zero)",
  ]);
});

// ---------- memory ----------

test("loads and stores by type: same names as RV32I, base $zero", () => {
  assert.deepEqual(body("short s; unsigned short h; char c; unsigned char d; s = h; c = d;"), [
    "lhu $t0, 2($zero)", "sh $t0, 0($zero)",
    "lbu $t0, 5($zero)", "sb $t0, 4($zero)",
  ]);
});

test("variable index: index << 2 with sll, then the array base as offset", () => {
  assert.deepEqual(body("int v[4]; int i; v[i] = v[i] + 1;"), [
    "lw $t0, 16($zero)", "sll $t0, $t0, 2", "lw $t0, 0($t0)", "addiu $t0, $t0, 1",
    "lw $t1, 16($zero)", "sll $t1, $t1, 2", "sw $t0, 0($t1)",
  ]);
});

// ---------- conditions: no blt / bge, slt + beq / bne against $zero ----------

test("== and != branch directly with bne / beq", () => {
  assert.deepEqual(body("int a; int b; if (a == b) a = 1; if (a != 0) a = 2;"), [
    "lw $t0, 0($zero)", "lw $t1, 4($zero)", "bne $t0, $t1, L0",
    "addiu $t0, $zero, 1", "sw $t0, 0($zero)", "L0:",
    "lw $t0, 0($zero)", "beq $t0, $zero, L1",
    "addiu $t0, $zero, 2", "sw $t0, 0($zero)", "L1:",
  ]);
});

test("every ordered condition is slt into a temporary, then beq / bne $zero", () => {
  const branch = (cond) => body(`int a; int b; if (${cond}) a = 1;`).slice(0, 4);
  assert.deepEqual(branch("a < b"), ["lw $t0, 0($zero)", "lw $t1, 4($zero)", "slt $t0, $t0, $t1", "beq $t0, $zero, L0"]);
  assert.deepEqual(branch("a >= b"), ["lw $t0, 0($zero)", "lw $t1, 4($zero)", "slt $t0, $t0, $t1", "bne $t0, $zero, L0"]);
  assert.deepEqual(branch("a > b"), ["lw $t0, 0($zero)", "lw $t1, 4($zero)", "slt $t0, $t1, $t0", "beq $t0, $zero, L0"]);
  assert.deepEqual(branch("a <= b"), ["lw $t0, 0($zero)", "lw $t1, 4($zero)", "slt $t0, $t1, $t0", "bne $t0, $zero, L0"]);
});

test("a < k and a >= k use slti; unsigned conditions use sltu / sltiu", () => {
  assert.deepEqual(body("int a; if (a < 10) a = 1;").slice(0, 3),
    ["lw $t0, 0($zero)", "slti $t0, $t0, 10", "beq $t0, $zero, L0"]);
  assert.deepEqual(body("unsigned u; if (u >= 10) u = 1;").slice(0, 3),
    ["lw $t0, 0($zero)", "sltiu $t0, $t0, 10", "bne $t0, $zero, L0"]);
  assert.deepEqual(body("unsigned u; unsigned w; if (u > w) u = 1;").slice(0, 4),
    ["lw $t0, 0($zero)", "lw $t1, 4($zero)", "sltu $t0, $t1, $t0", "beq $t0, $zero, L0"]);
});

test("while: test at the top, jump back with beq $zero, $zero", () => {
  assert.deepEqual(body("int i; while (i < 3) i++;"), [
    "L0:", "lw $t0, 0($zero)", "slti $t0, $t0, 3", "beq $t0, $zero, L1",
    "lw $t0, 0($zero)", "addiu $t0, $t0, 1", "sw $t0, 0($zero)",
    "beq $zero, $zero, L0", "L1:",
  ]);
});

// ---------- comparisons as values ----------

test("comparisons as values: slt (+ xori 1), and xor + sltiu / sltu for == / !=", () => {
  assert.deepEqual(body("int a; int b; int r; r = a <= b;"), [
    "lw $t0, 0($zero)", "lw $t1, 4($zero)", "slt $t0, $t1, $t0", "xori $t0, $t0, 1", "sw $t0, 8($zero)",
  ]);
  assert.deepEqual(body("int a; int r; r = a == 5;"), [
    "lw $t0, 0($zero)", "xori $t0, $t0, 5", "sltiu $t0, $t0, 1", "sw $t0, 4($zero)",
  ]);
  assert.deepEqual(body("int a; int r; r = a != -5;"), [ // -5: xori would zero-extend → xor
    "lw $t0, 0($zero)", "addiu $t1, $zero, -5", "xor $t0, $t0, $t1", "sltu $t0, $zero, $t0", "sw $t0, 4($zero)",
  ]);
});

// ---------- limits ----------

test("an expression that needs more than 18 registers is an error (the MIPS pool)", () => {
  let expression = "a";
  for (let i = 0; i < 19; i++) expression = `a + (${expression})`;
  const { errors } = generate(`int a;\na = ${expression};`);
  assert.deepEqual(errors, [{
    line: 3,
    message: "expression too complex: it needs more than 18 registers; split it into several statements",
  }]);
});

// ---------- the same program gives the same memory on RISC-V and MIPS ----------

// Runs `source` compiled for RISC-V (assembler + RV32I simulator) and for MIPS (MIPS simulator)
// and returns both data memories, so a test can require them to be byte-for-byte equal.
function bothMemories(source) {
  const riscv = compile(source, "riscv");
  assert.deepEqual(riscv.errors, []);
  const words = assemble(riscv.asm).program.map((instruction) => instruction.word);
  const riscvRun = run(words);

  const mips = compile(source, "mips");
  assert.deepEqual(mips.errors, []);
  const mipsRun = runMips(mips.asm);

  assert.ok(riscvRun.halted && mipsRun.halted, "both programs must reach halt");
  return { riscv: riscvRun.memory, mips: mipsRun.memory };
}

const DEMOS = ["sum-array.c", "fibonacci.c", "max-of-array.c", "count-bits.c", "all-types.c"];

for (const name of DEMOS) {
  test(`${name}: MIPS leaves the same data memory as RISC-V`, () => {
    const { riscv, mips } = bothMemories(demo(name));
    assert.deepEqual(mips, riscv);
  });
}

// Programs aimed at the MIPS differences: negative logic constants, every condition with
// registers and constants (signed and unsigned), comparisons as values, shifts, small types.
const TRICKY = {
  "negative constants in logic": `int main() {
    int a = -16; int r[6];
    r[0] = a & -4; r[1] = a | -2048; r[2] = a ^ -1; r[3] = 100 & -8; r[4] = a & 2047; r[5] = a ^ 5;
  }`,
  "every condition, signed and unsigned, registers and constants": `int main() {
    int a = -3; int b = 4; unsigned u = -1; unsigned w = 2; int r[16];
    if (a < b) r[0] = 1;   if (a >= b) r[1] = 1;  if (a > b) r[2] = 1;   if (a <= b) r[3] = 1;
    if (a < -5) r[4] = 1;  if (a >= -3) r[5] = 1; if (a > -4) r[6] = 1;  if (a <= -4) r[7] = 1;
    if (u < w) r[8] = 1;   if (u >= w) r[9] = 1;  if (u > w) r[10] = 1;  if (u <= w) r[11] = 1;
    if (u < 5) r[12] = 1;  if (u >= 5) r[13] = 1; if (a == -3) r[14] = 1; if (b != 4) r[15] = 1;
  }`,
  "comparisons as values": `int main() {
    int a = -3; int b = 4; unsigned u = -1; int r[12];
    r[0] = a < b;  r[1] = a > b;  r[2] = a <= -3; r[3] = b >= 5; r[4] = a == -3; r[5] = a != -3;
    r[6] = b == 0; r[7] = b != 0; r[8] = u < 1;   r[9] = a < u;  r[10] = 5 > a;  r[11] = u >= 2047;
  }`,
  "shifts and arithmetic edges": `int main() {
    int a = -16; unsigned u = -1; int s = 3; int r[9];
    r[0] = a >> 2; r[1] = u >> 28; r[2] = a >> s; r[3] = u >> s; r[4] = 1 << 10;
    r[5] = a << s; r[6] = a - -2048; r[7] = a + 2047; r[8] = -a;
  }`,
  "small types and loops": `int main() {
    char c[5]; short s[5]; unsigned char d[5]; int w[5]; int i;
    for (i = 0; i < 5; i++) { c[i] = i - 2; s[i] = i << 8; d[i] = 250 + i; w[i] = c[i] + s[i] + d[i]; }
    while (i > 0) i--;
  }`,
};

for (const [name, source] of Object.entries(TRICKY)) {
  test(`${name}: MIPS leaves the same data memory as RISC-V`, () => {
    const { riscv, mips } = bothMemories(source);
    assert.deepEqual(mips, riscv);
  });
}

// ---------- the test simulator itself enforces the MIPS rules ----------

test("mips-sim rejects what MIPS does not allow", () => {
  assert.throws(() => runMips("    andi $t0, $t0, -4\n"), /andi immediate -4 is outside \[0, 65535\]/);
  assert.throws(() => runMips("    addu $x5, $t0, $t0\n"), /invalid register '\$x5'/);
  assert.throws(() => runMips("    sll $t0, $t0, 32\n"), /sll immediate 32 is outside \[0, 31\]/);
  assert.throws(() => runMips("    blt $t0, $t1, L0\n"), /unknown instruction 'blt'/);
});

test("mips-sim: ori zero-extends, addiu sign-extends", () => {
  const { registers } = runMips(
    "    ori   $t0, $zero, 65535\n    addiu $t1, $zero, -1\nhalt:\n    beq   $zero, $zero, halt\n");
  assert.equal(registers[8], 0xFFFF);  // $t0 = 0x0000FFFF
  assert.equal(registers[9], -1);      // $t1 = 0xFFFFFFFF
});
