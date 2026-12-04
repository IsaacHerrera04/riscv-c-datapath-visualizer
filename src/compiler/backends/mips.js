// MIPS32 backend: checked AST + symbols → MIPS32 assembly text (compile only: no machine code).
//
//   generateMips(ast, symbols, "int main() { int a; a = a + 5; }") → {
//     asm: "# MIPS32 ...\n\n# Memory map\n#   a      int      0x000\n\n# line 1: ...\n" +
//          "    lw    $t0, 0($zero)\n    addiu $t0, $t0, 5\n    sw    $t0, 0($zero)\n\n" +
//          "halt:\n    beq   $zero, $zero, halt\n",
//     errors: [],
//   }
//
// Same structure as the RISC-V output (generator.js walks the program), with the instruction
// equivalents of docs/DESIGN.md section 4.1. The differences, and where they are handled:
//   - addu/subu/addiu instead of add/sub/addi: the signed ones trap on overflow; C int must not.
//   - andi/ori/xori ZERO-extend their immediate: a negative constant goes to a register first
//     (immediateOperand, difference).
//   - no blt/bge: slt/sltu into a temporary, then beq/bne against $zero (branchIfFalse).
//   - shift by a constant is sll/srl/sra; by a register sllv/srlv/srav (the opposite of RISC-V).
//   - MARS convention, no branch delay slots.
//
// MIPS register names live here and not in src/shared/registers.js: that module describes the
// RV32I hardware (assembler, decoder), and these names are used only by this backend.

import { isUnsigned } from "../types.js";
import { CodeGenerator, runGenerator } from "./generator.js";

const ZERO = "$zero";

// $t0–$t9, then $s0–$s7 (18). $at is reserved for the assembler; $v, $a, $k, $gp, $sp, $fp and $ra
// have calling-convention or system roles that this program never needs.
const TEMPORARIES = Object.freeze([
  ...Array.from({ length: 10 }, (_, i) => `$t${i}`),
  ...Array.from({ length: 8 }, (_, i) => `$s${i}`),
]);

// Written at the top of the output, as "#" comments.
const HEADER = Object.freeze([
  "MIPS32, MARS convention (no branch delay slots).",
  "Variables live at address 0: in MARS choose Settings > Memory Configuration >",
  "\"Compact, Data at Address 0\".",
]);

// Binary operator → register form / immediate form, in their SIGNED version.
// withSign() swaps in the unsigned twin when the operation works in unsigned int.
const REGISTER_FORM = new Map([
  ["+", "addu"], ["-", "subu"], ["&", "and"], ["|", "or"], ["^", "xor"], ["<<", "sllv"], [">>", "srav"],
]);
const IMMEDIATE_FORM = new Map([
  ["+", "addiu"], ["&", "andi"], ["|", "ori"], ["^", "xori"], ["<<", "sll"], [">>", "sra"],
]);

// Logic immediates are zero-extended: andi t, a, -1 would mean a & 0x0000FFFF, not a & -1.
const ZERO_EXTENDED = new Set(["andi", "ori", "xori"]);

// Condition → how to jump when it is FALSE, using t = (x < y) computed with slt:
//   a <  b  is false when t = (a < b) is 0  → beq t, $zero
//   a >= b  is false when t = (a < b) is 1  → bne t, $zero
//   a >  b  is b < a  (swap): false when 0  → beq
//   a <= b  is not (b < a)  (swap): false when 1 → bne
const BRANCH_IF_FALSE = new Map([
  ["<", { swap: false, op: "beq" }],
  [">=", { swap: false, op: "bne" }],
  [">", { swap: true, op: "beq" }],
  ["<=", { swap: true, op: "bne" }],
]);

// Signed instruction → its unsigned twin (the others give the same bits either way).
const UNSIGNED_TWIN = new Map([
  ["slt", "sltu"], ["slti", "sltiu"], ["srav", "srlv"], ["sra", "srl"],
]);

// Same load/store names as RV32I.
const LOAD = new Map([
  ["int", "lw"], ["unsigned int", "lw"],
  ["short", "lh"], ["unsigned short", "lhu"],
  ["char", "lb"], ["unsigned char", "lbu"],
]);
const STORE = new Map([
  ["int", "sw"], ["unsigned int", "sw"],
  ["short", "sh"], ["unsigned short", "sh"],
  ["char", "sb"], ["unsigned char", "sb"],
]);

export function generateMips(ast, symbols, source = "") {
  return runGenerator(new MipsGenerator(symbols, source), ast);
}

class MipsGenerator extends CodeGenerator {
  constructor(symbols, source) {
    super(symbols, source, {
      temporaries: TEMPORARIES, zero: ZERO, comment: "#", mnemonicWidth: 5, header: HEADER,
    });
  }

  // Same trick as RISC-V: a branch that is always taken.
  jump(label) {
    this.emit("beq", ZERO, ZERO, label);
  }

  // Jumps to `label` when `cond` is false; falls through when it is true.
  branchIfFalse(cond, label) {
    if (cond.kind === "Binary" && (cond.op === "==" || cond.op === "!=")) {
      // MIPS does have beq/bne between two registers.
      const left = this.genExpr(cond.left);
      const right = this.genExpr(cond.right);
      this.emit(cond.op === "==" ? "bne" : "beq", left, right, label);
      this.release(left, right);
      return;
    }
    const branch = cond.kind === "Binary" ? BRANCH_IF_FALSE.get(cond.op) : undefined;
    if (branch) {
      const flag = this.lessThan(cond, branch.swap); // 1 if (a < b), or (b < a) when swapped
      this.emit(branch.op, flag, ZERO, label);
      this.release(flag);
      return;
    }
    if (cond.kind === "Number") {
      // Constant condition, e.g. for (;;): true → no code at all; false → always jump.
      if (cond.value === 0) this.jump(label);
      return;
    }
    const value = this.genExpr(cond); // any other expression: false means "equal to zero"
    this.emit("beq", value, ZERO, label);
    this.release(value);
  }

  // name = value  or  name[index] = value
  store(name, index, value) {
    const symbol = this.symbols.get(name);
    const register = this.genExpr(value);
    const store = STORE.get(symbol.type);
    if (index === null) {
      this.emit(store, register, memory(symbol.address, ZERO));
    } else if (index.kind === "Number") {
      this.emit(store, register, memory(symbol.address + index.value * symbol.size, ZERO));
    } else {
      const offset = this.indexOffset(index, symbol);
      this.emit(store, register, memory(symbol.address, offset));
      this.release(offset);
    }
    this.release(register);
  }

  // ---------- expressions: each returns the register that holds the value ----------

  genExpr(node) {
    switch (node.kind) {
      case "Number":
        return this.genNumber(node.value);
      case "VarRef":
        return this.genLoad(node);
      case "Unary": {
        const operand = this.genExpr(node.operand);
        const result = this.resultRegister(operand);
        this.emit("subu", result, ZERO, operand); // -a = 0 - a
        return result;
      }
      case "Binary":
        return REGISTER_FORM.has(node.op) ? this.genArithmetic(node) : this.genComparison(node);
      default:
        throw new Error(`mips: unknown expression kind '${node.kind}'`);
    }
  }

  // 0 is already in $zero; any other constant: addiu rd, $zero, k (16-bit immediate, sign-extended).
  genNumber(value) {
    if (value === 0) return ZERO;
    const result = this.allocate();
    this.emit("addiu", result, ZERO, value);
    return result;
  }

  // a → lw rd, addr($zero) ;  v[2] → lw rd, (addr + 2*size)($zero) ;  v[i] → sll + lw rd, addr(offset)
  genLoad(node) {
    const symbol = this.symbols.get(node.name);
    const load = LOAD.get(symbol.type);
    if (node.index === null) {
      const result = this.allocate();
      this.emit(load, result, memory(symbol.address, ZERO));
      return result;
    }
    if (node.index.kind === "Number") {
      const result = this.allocate();
      this.emit(load, result, memory(symbol.address + node.index.value * symbol.size, ZERO));
      return result;
    }
    const offset = this.indexOffset(node.index, symbol);
    const result = this.resultRegister(offset);
    this.emit(load, result, memory(symbol.address, offset));
    return result;
  }

  // Byte offset of element `index`: index << log2(size), with sll (shift by a constant).
  indexOffset(index, symbol) {
    const register = this.genExpr(index);
    const shift = Math.log2(symbol.size);
    if (shift === 0) return register;
    const offset = this.resultRegister(register);
    this.emit("sll", offset, register, shift);
    return offset;
  }

  // + - & | ^ << >>, with the immediate form when the right operand is a constant that allows it.
  genArithmetic(node) {
    const left = this.genExpr(node.left);
    const immediate = this.immediateOperand(node);
    if (immediate !== null) {
      const result = this.resultRegister(left);
      this.emit(withSign(immediate.op, node.operandType), result, left, immediate.value); // sra → srl
      return result;
    }
    const right = this.genExpr(node.right);
    const result = this.resultRegister(left, right);
    this.emit(withSign(REGISTER_FORM.get(node.op), node.operandType), result, left, right); // srav → srlv
    return result;
  }

  // { op, value } for the immediate form of the node, or null if it needs the register form.
  // There is no subiu: a - k is addiu with -k (always fits in 16 bits: k is in [-2048, 2047]).
  // Logic immediates are zero-extended, so a negative k must use the register form.
  immediateOperand(node) {
    if (node.right.kind !== "Number") return null;
    const k = node.right.value;
    if (node.op === "-") return { op: "addiu", value: -k };
    const op = IMMEDIATE_FORM.get(node.op);
    if (ZERO_EXTENDED.has(op) && k < 0) return null;
    return { op, value: k };
  }

  // Comparison used as a value: the result is 1 (true) or 0 (false). Same idea as RISC-V.
  genComparison(node) {
    const { op } = node;

    // a < b → slt;  a > b → slt with the operands swapped (b < a);
    // a >= b and a <= b are the opposite of those: flip the bit with xori rd, rd, 1
    if (op === "<" || op === ">=" || op === ">" || op === "<=") {
      const result = this.lessThan(node, op === ">" || op === "<=");
      if (op === ">=" || op === "<=") this.emit("xori", result, result, 1);
      return result;
    }

    // a == b ⇔ (a ^ b) == 0 → sltiu rd, diff, 1   (unsigned diff < 1 means diff is 0)
    // a != b ⇔ (a ^ b) != 0 → sltu rd, $zero, diff (0 < diff means diff is not 0)
    const k = node.right.kind === "Number" ? node.right.value : null;
    const left = this.genExpr(node.left);
    const difference = this.difference(left, node.right, k);
    const result = this.resultRegister(difference);
    if (op === "==") this.emit("sltiu", result, difference, 1);
    else this.emit("sltu", result, ZERO, difference);
    return result;
  }

  // Register holding 1 if left < right (swap = false) or right < left (swap = true), else 0.
  // slt → sltu / slti → sltiu when compared as unsigned int. slti sign-extends, so any k works.
  lessThan(node, swap) {
    const lessThanOp = (signedOp) => withSign(signedOp, node.operandType);
    const left = this.genExpr(node.left);
    if (!swap && node.right.kind === "Number") {
      const result = this.resultRegister(left);
      this.emit(lessThanOp("slti"), result, left, node.right.value);
      return result;
    }
    const right = this.genExpr(node.right);
    const result = this.resultRegister(left, right);
    const [first, second] = swap ? [right, left] : [left, right];
    this.emit(lessThanOp("slt"), result, first, second);
    return result;
  }

  // Register holding left ^ right (zero exactly when they are equal). Comparing with 0 needs no
  // instruction; with a constant k ≥ 0, xori; a negative k is loaded first (xori zero-extends).
  difference(left, rightNode, k) {
    if (k === 0) return left;
    if (k !== null && k > 0) {
      const result = this.resultRegister(left);
      this.emit("xori", result, left, k);
      return result;
    }
    const right = this.genExpr(rightNode);
    const result = this.resultRegister(left, right);
    this.emit("xor", result, left, right);
    return result;
  }
}

// ---------- helpers ----------

// "slt" → "sltu" when the operation works in unsigned int; any other instruction stays the same.
function withSign(op, operandType) {
  return isUnsigned(operandType) ? (UNSIGNED_TWIN.get(op) ?? op) : op;
}

// "8($zero)": memory operand of a load or store.
function memory(offset, base) {
  return `${offset}(${base})`;
}
