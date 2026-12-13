// Tiny MIPS32 simulator, used ONLY by tests (never by the page).
//
//   const { memory, halted } = runMips("    addiu $t0, $zero, 5\n    sw    $t0, 0($zero)\nhalt:\n    beq   $zero, $zero, halt\n");
//   // readWord(memory, 0) === 5   (readWord from rv32i-sim.js: same little-endian memory)
//
// There is no MIPS assembler in the project (MIPS is compile-only), so this simulator runs the
// assembly TEXT directly. It follows the MIPS rules the backend can get wrong:
//   - andi/ori/xori ZERO-extend their 16-bit immediate (andi t, a, -1 is rejected, not "a & -1");
//   - addiu/slti/sltiu and load/store offsets take a signed 16-bit immediate;
//   - shift amounts of sll/srl/sra are 0..31; sllv/srlv/srav use the low 5 bits of the register;
//   - only real register names; $zero always reads 0.
// No delay slots (MARS default). Data memory: same 1024 bytes as the RISC-V hardware, little-endian.

import { HARDWARE } from "../../src/shared/hardware.js";

// MIPS register names in number order ($zero = 0 … $ra = 31).
const REGISTER_NAMES = [
  "$zero", "$at", "$v0", "$v1", "$a0", "$a1", "$a2", "$a3",
  "$t0", "$t1", "$t2", "$t3", "$t4", "$t5", "$t6", "$t7",
  "$s0", "$s1", "$s2", "$s3", "$s4", "$s5", "$s6", "$s7",
  "$t8", "$t9", "$k0", "$k1", "$gp", "$sp", "$fp", "$ra",
];
const REGISTER_NUMBER = new Map(REGISTER_NAMES.map((name, number) => [name, number]));

// Instruction → operand shape.  r = register, i = immediate, m = memory "k($r)", l = label
const FORMATS = new Map([
  ...["addu", "subu", "and", "or", "xor", "slt", "sltu", "sllv", "srlv", "srav"].map((op) => [op, "rrr"]),
  ...["addiu", "andi", "ori", "xori", "slti", "sltiu", "sll", "srl", "sra"].map((op) => [op, "rri"]),
  ...["lw", "lh", "lhu", "lb", "lbu", "sw", "sh", "sb"].map((op) => [op, "rm"]),
  ...["beq", "bne"].map((op) => [op, "rrl"]),
]);

const ZERO_EXTENDED = new Set(["andi", "ori", "xori"]);
const SHIFT_BY_CONSTANT = new Set(["sll", "srl", "sra"]);

// Runs until "halt: beq $zero, $zero, halt" (a jump to itself) or until maxSteps.
// dataBase (optional): data addresses start there instead of 0 (the CPUlator copy uses 0x1000).
// Throws on anything the backend must never produce: in a test, that is a bug worth seeing.
export function runMips(asm, { maxSteps = 100_000, dataBase = 0 } = {}) {
  const { program, labels } = parseProgram(asm);
  const registers = new Array(32).fill(0);
  const memory = new Uint8Array(HARDWARE.DATA_MEMORY_BYTES);
  let pc = 0; // index into program (not a byte address: there is no machine code)

  for (let steps = 1; steps <= maxSteps; steps++) {
    const instruction = program[pc];
    if (instruction === undefined) throw new Error(`pc ${pc} is outside the program`);
    if (isHalt(instruction, pc, labels)) return { registers, memory, steps, halted: true };
    pc = execute(instruction, pc, registers, memory, labels, dataBase);
    registers[0] = 0; // $zero always reads 0
  }
  return { registers, memory, steps: maxSteps, halted: false };
}

// ---------- parsing ----------

function parseProgram(asm) {
  const program = [];
  const labels = new Map();
  for (const [index, raw] of asm.split("\n").entries()) {
    const text = raw.replace(/#.*/, "").trim(); // MIPS comments start with "#"
    if (text === "" || text.startsWith(".")) continue; // ".global _start": a directive, not code
    const label = /^([A-Za-z_][A-Za-z0-9_]*):$/.exec(text);
    if (label) {
      labels.set(label[1], program.length);
      continue;
    }
    program.push(parseInstruction(text, index + 1));
  }
  for (const instruction of program) {
    if (instruction.label !== undefined && !labels.has(instruction.label)) {
      throw new Error(`line ${instruction.line}: unknown label ${instruction.label}`);
    }
  }
  return { program, labels };
}

// "addiu $t0, $zero, -3" → { op: "addiu", rd: 8, rs: 0, imm: -3, line }
function parseInstruction(text, line) {
  const [op, rest = ""] = text.split(/\s+(.*)/);
  const format = FORMATS.get(op);
  if (!format) throw new Error(`line ${line}: unknown instruction '${op}'`);
  const operands = rest.split(",").map((operand) => operand.trim());
  if (operands.length !== format.length) throw new Error(`line ${line}: '${text}' needs ${format.length} operands`);

  const reg = (name) => {
    if (!REGISTER_NUMBER.has(name)) throw new Error(`line ${line}: invalid register '${name}'`);
    return REGISTER_NUMBER.get(name);
  };
  const int = (value) => {
    if (!/^(-?\d+|0x[0-9A-Fa-f]+)$/.test(value)) throw new Error(`line ${line}: invalid immediate '${value}'`);
    return Number(value);
  };

  switch (format) {
    case "rrr":
      return { op, line, rd: reg(operands[0]), rs: reg(operands[1]), rt: reg(operands[2]) };
    case "rri": {
      const imm = int(operands[2]);
      checkImmediate(op, imm, line);
      return { op, line, rd: reg(operands[0]), rs: reg(operands[1]), imm };
    }
    case "rm": {
      const memory = /^(-?\d+)\((\$[a-z0-9]+)\)$/.exec(operands[1]);
      if (!memory) throw new Error(`line ${line}: invalid memory operand '${operands[1]}'`);
      const imm = int(memory[1]);
      checkImmediate(op, imm, line);
      return { op, line, rd: reg(operands[0]), rs: reg(memory[2]), imm };
    }
    case "rrl":
      return { op, line, rs: reg(operands[0]), rt: reg(operands[1]), label: operands[2] };
  }
}

function checkImmediate(op, imm, line) {
  const [min, max] = SHIFT_BY_CONSTANT.has(op) ? [0, 31]
    : ZERO_EXTENDED.has(op) ? [0, 0xFFFF]
      : [-0x8000, 0x7FFF];
  if (imm < min || imm > max) throw new Error(`line ${line}: ${op} immediate ${imm} is outside [${min}, ${max}]`);
}

// ---------- execution ----------

function isHalt({ op, rs, rt, label }, pc, labels) {
  return op === "beq" && rs === 0 && rt === 0 && labels.get(label) === pc;
}

// Executes one instruction and returns the next pc.
function execute(instruction, pc, r, memory, labels, dataBase) {
  const { op, rd, rs, rt, imm, label } = instruction;
  switch (FORMATS.get(op)) {
    case "rrr":
      r[rd] = alu(op, r[rs], r[rt]);
      return pc + 1;
    case "rri":
      r[rd] = alu(op, r[rs], imm);
      return pc + 1;
    case "rm":
      if (op.startsWith("s")) store(op, memory, r[rs] + imm - dataBase, r[rd]);
      else r[rd] = load(op, memory, r[rs] + imm - dataBase);
      return pc + 1;
    case "rrl": {
      const equal = r[rs] === r[rt];
      return (op === "beq" ? equal : !equal) ? labels.get(label) : pc + 1;
    }
  }
}

// Registers hold signed 32-bit numbers. "| 0" wraps back to 32 bits; ">>> 0" reads as unsigned.
function alu(op, a, b) {
  switch (op) {
    case "addu": case "addiu": return (a + b) | 0;
    case "subu": return (a - b) | 0;
    case "and": return a & b;
    case "or": return a | b;
    case "xor": return a ^ b;
    case "andi": return a & b; // b is already 0..65535: zero-extended
    case "ori": return a | b;
    case "xori": return a ^ b;
    case "sll": case "sllv": return a << (b & 31);
    case "srl": case "srlv": return (a >>> (b & 31)) | 0;
    case "sra": case "srav": return a >> (b & 31);
    case "slt": case "slti": return a < b ? 1 : 0;
    case "sltu": case "sltiu": return (a >>> 0) < (b >>> 0) ? 1 : 0; // sltiu: sign-extend, then unsigned
  }
}

function load(op, memory, address) {
  const bytes = { lw: 4, lh: 2, lhu: 2, lb: 1, lbu: 1 }[op];
  checkAccess(address, bytes);
  let value = 0;
  for (let i = bytes - 1; i >= 0; i--) value = (value << 8) | memory[address + i];
  if (op === "lh") return (value << 16) >> 16; // sign-extend 16 → 32
  if (op === "lb") return (value << 24) >> 24; // sign-extend 8 → 32
  return value | 0;
}

function store(op, memory, address, value) {
  const bytes = { sw: 4, sh: 2, sb: 1 }[op];
  checkAccess(address, bytes);
  for (let i = 0; i < bytes; i++) memory[address + i] = (value >>> (8 * i)) & 0xFF;
}

function checkAccess(address, bytes) {
  if (address < 0 || address + bytes > HARDWARE.DATA_MEMORY_BYTES) {
    throw new Error(`memory access at ${address} is outside data memory`);
  }
  if (address % bytes !== 0) throw new Error(`misaligned ${bytes}-byte access at ${address}`);
}
