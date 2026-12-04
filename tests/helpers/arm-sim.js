// Tiny ARM (A32) simulator, used ONLY by tests (never by the page).
//
//   const { memory, halted } = runArm(".global _start\n_start:\n    mov r11, #0x1000\n" +
//     "    mov r0, #5\n    str r0, [r11, #0]\nhalt:\n    b halt\n");
//   // readWord(memory, 0) === 5   (readWord from rv32i-sim.js: same little-endian memory)
//
// There is no ARM assembler in the project (ARM is compile-only), so this simulator runs the
// assembly TEXT directly. It follows the ARM rules the backend can get wrong:
//   - data-processing immediates must be encodable (8 bits rotated by an even amount);
//   - ldrh / ldrsh / ldrsb / strh offsets are 0–255; ldr / ldrb / str / strb 0–4095;
//   - cmp sets the N, Z, C, V flags; conditional branches and movs read them;
//   - shifts by a constant: lsl #0–31, lsr / asr #1–31 (#0 would mean 32 in the encoding);
//     shifts by a register use its low byte (32 or more: lsl/lsr give 0, asr gives the sign);
//   - only r0–r12 (r13–r15 are sp, lr, pc).
// Data memory: 1024 bytes starting at 0x1000 (the backend's data base), little-endian, so
// `memory` can be compared byte for byte with the RISC-V simulator's.

import { HARDWARE } from "../../src/shared/hardware.js";

const DATA_BASE = 0x1000;

// Every encodable immediate, built the other way round from the backend's encodable(): rotate
// each 8-bit value right by 0, 2, …, 30. Independent on purpose, so a bug there cannot hide here.
const ENCODABLE = new Set();
for (let byte = 0; byte <= 0xFF; byte++) {
  for (let rotation = 0; rotation < 32; rotation += 2) {
    ENCODABLE.add((rotation === 0 ? byte : (byte >>> rotation) | (byte << (32 - rotation))) >>> 0);
  }
}
const encodable = (value) => ENCODABLE.has(value >>> 0);
const DATA_OPS = new Set(["add", "sub", "rsb", "and", "orr", "eor", "bic"]);
const MEMORY_OPS = new Map([ // op → [bytes, max offset, signed load]
  ["ldr", [4, 0xFFF, false]], ["ldrb", [1, 0xFFF, false]], ["ldrsb", [1, 0xFF, true]],
  ["ldrh", [2, 0xFF, false]], ["ldrsh", [2, 0xFF, true]],
  ["str", [4, 0xFFF]], ["strb", [1, 0xFFF]], ["strh", [2, 0xFF]],
]);

// Runs from _start until "halt: b halt" (a jump to itself) or until maxSteps.
// Throws on anything the backend must never produce: in a test, that is a bug worth seeing.
export function runArm(asm, { maxSteps = 100_000 } = {}) {
  const { program, labels } = parseProgram(asm);
  const r = new Array(16).fill(0);
  const flags = { n: false, z: false, c: false, v: false };
  const memory = new Uint8Array(HARDWARE.DATA_MEMORY_BYTES);
  let pc = labels.get("_start") ?? 0;

  for (let steps = 1; steps <= maxSteps; steps++) {
    const instruction = program[pc];
    if (instruction === undefined) throw new Error(`pc ${pc} is outside the program`);
    if (instruction.op === "b" && instruction.cond === "" && labels.get(instruction.label) === pc) {
      return { registers: r, memory, steps, halted: true };
    }
    pc = execute(instruction, pc, r, flags, memory, labels);
  }
  return { registers: r, memory, steps: maxSteps, halted: false };
}

// ---------- parsing ----------

function parseProgram(asm) {
  const program = [];
  const labels = new Map();
  for (const [index, raw] of asm.split("\n").entries()) {
    const text = raw.replace(/@.*/, "").trim(); // ARM (GNU) comments start with "@"
    if (text === "" || text.startsWith(".")) continue; // directives (.global) are not instructions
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

function parseInstruction(text, line) {
  const [mnemonic, rest = ""] = text.split(/\s+(.*)/);
  const fail = (message) => { throw new Error(`line ${line}: ${message} in '${text}'`); };
  const operands = splitOperands(rest);

  const reg = (name) => {
    const match = /^r(\d+)$/.exec(name ?? "");
    if (!match || Number(match[1]) > 12) fail(`invalid register '${name}'`);
    return Number(match[1]);
  };
  const imm = (operand) => {
    const match = /^#(-?(?:0x[0-9a-f]+|\d+))$/i.exec(operand ?? "");
    if (!match) fail(`invalid immediate '${operand}'`);
    return Number(match[1]);
  };
  // Second operand: #k, rm, "rm, lsl #k" or "rm, lsl rs" (the shift arrives as the next operand).
  const operand2 = (list) => {
    if (list[0]?.startsWith("#")) {
      const value = imm(list[0]);
      if (!encodable(value)) fail(`immediate ${value} is not encodable`);
      if (list.length > 1) fail("too many operands");
      return { imm: value };
    }
    const rm = reg(list[0]);
    if (list.length === 1) return { rm };
    if (list.length > 2) fail("too many operands");
    const shift = /^(lsl|lsr|asr) (?:#(\d+)|(r\d+))$/.exec(list[1]);
    if (!shift) fail(`invalid shift '${list[1]}'`);
    if (shift[3] !== undefined) return { rm, shift: shift[1], rs: reg(shift[3]) };
    const amount = Number(shift[2]);
    const [min, max] = shift[1] === "lsl" ? [0, 31] : [1, 31];
    if (amount < min || amount > max) fail(`${shift[1]} #${amount} is out of range`);
    return { rm, shift: shift[1], amount };
  };

  // b / b<cond>
  const branch = /^b(eq|ne|lt|ge|gt|le|lo|hs|hi|ls)?$/.exec(mnemonic);
  if (branch) {
    if (operands.length !== 1) fail("a branch needs one label");
    return { op: "b", cond: branch[1] ?? "", label: operands[0], line };
  }
  // mov / mvn / mov<cond>
  const move = /^(mov|mvn)(eq|ne|lt|ge|gt|le|lo|hs|hi|ls)?$/.exec(mnemonic);
  if (move) return { op: move[1], cond: move[2] ?? "", rd: reg(operands[0]), src: operand2(operands.slice(1)), line };
  if (mnemonic === "cmp") return { op: "cmp", rn: reg(operands[0]), src: operand2(operands.slice(1)), line };
  if (DATA_OPS.has(mnemonic)) {
    return { op: mnemonic, rd: reg(operands[0]), rn: reg(operands[1]), src: operand2(operands.slice(2)), line };
  }
  if (MEMORY_OPS.has(mnemonic)) {
    const address = /^\[(r\d+), #(\d+)\]$/.exec(operands[1] ?? "");
    if (!address || operands.length !== 2) fail("invalid memory operand");
    const offset = Number(address[2]);
    const [, maxOffset] = MEMORY_OPS.get(mnemonic);
    if (offset > maxOffset) fail(`${mnemonic} offset ${offset} is larger than ${maxOffset}`);
    return { op: mnemonic, rd: reg(operands[0]), rn: reg(address[1]), offset, line };
  }
  return fail(`unknown instruction '${mnemonic}'`);
}

// "r0, [r11, #8]" → ["r0", "[r11, #8]"]: split on commas that are not inside [ ].
function splitOperands(text) {
  const operands = [];
  let depth = 0;
  let current = "";
  for (const char of text) {
    if (char === "[") depth++;
    if (char === "]") depth--;
    if (char === "," && depth === 0) {
      operands.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }
  if (current.trim() !== "") operands.push(current.trim());
  return operands;
}

// ---------- execution ----------

function execute(instruction, pc, r, flags, memory, labels) {
  const { op, cond, rd, rn, src } = instruction;
  switch (op) {
    case "b":
      return cond === "" || holds(cond, flags) ? labels.get(instruction.label) : pc + 1;
    case "mov": case "mvn":
      if (cond === "" || holds(cond, flags)) {
        const value = operandValue(src, r);
        r[rd] = op === "mov" ? value : ~value;
      }
      return pc + 1;
    case "cmp":
      setCompareFlags(flags, r[rn], operandValue(src, r));
      return pc + 1;
  }
  if (DATA_OPS.has(op)) {
    r[rd] = dataOp(op, r[rn], operandValue(src, r));
    return pc + 1;
  }
  const [bytes, , signed] = MEMORY_OPS.get(op);
  const address = (r[rn] + instruction.offset) - DATA_BASE;
  checkAccess(address, bytes);
  if (op.startsWith("str")) {
    for (let i = 0; i < bytes; i++) memory[address + i] = (r[rd] >>> (8 * i)) & 0xFF;
  } else {
    let value = 0;
    for (let i = bytes - 1; i >= 0; i--) value = (value << 8) | memory[address + i];
    const unused = 32 - 8 * bytes;
    r[rd] = signed ? (value << unused) >> unused : value | 0;
  }
  return pc + 1;
}

function operandValue({ imm, rm, shift, amount, rs }, r) {
  if (imm !== undefined) return imm | 0;
  if (shift === undefined) return r[rm];
  const n = rs !== undefined ? r[rs] & 0xFF : amount; // by register: its low byte
  const value = r[rm];
  switch (shift) {
    case "lsl": return n >= 32 ? 0 : value << n;
    case "lsr": return n >= 32 ? 0 : (value >>> n) | 0;
    case "asr": return value >> Math.min(n, 31);
  }
}

function dataOp(op, a, b) {
  switch (op) {
    case "add": return (a + b) | 0;
    case "sub": return (a - b) | 0;
    case "rsb": return (b - a) | 0;
    case "and": return a & b;
    case "orr": return a | b;
    case "eor": return a ^ b;
    case "bic": return a & ~b;
  }
}

// cmp a, b computes a - b only for the flags.
function setCompareFlags(flags, a, b) {
  const result = (a - b) | 0;
  flags.n = result < 0;
  flags.z = result === 0;
  flags.c = (a >>> 0) >= (b >>> 0);            // carry = "no borrow"
  flags.v = ((a ^ b) & (a ^ result)) < 0;      // signed overflow
}

function holds(cond, { n, z, c, v }) {
  switch (cond) {
    case "eq": return z;
    case "ne": return !z;
    case "lt": return n !== v;
    case "ge": return n === v;
    case "gt": return !z && n === v;
    case "le": return z || n !== v;
    case "lo": return !c;
    case "hs": return c;
    case "hi": return c && !z;
    case "ls": return !c || z;
  }
  throw new Error(`unknown condition ${cond}`);
}

function checkAccess(address, bytes) {
  if (address < 0 || address + bytes > HARDWARE.DATA_MEMORY_BYTES) {
    throw new Error(`memory access at 0x${(address + DATA_BASE).toString(16)} is outside data memory`);
  }
  if (address % bytes !== 0) throw new Error(`misaligned ${bytes}-byte access at ${address}`);
}

