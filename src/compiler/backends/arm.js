// ARM (A32) backend: checked AST + symbols → ARM assembly text (compile only: no machine code).
//
//   generateArm(ast, symbols, "int main() { int a; a = a + 5; }") → {
//     asm: "@ ARM (A32) ...\n\n@ Memory map\n@   a      int      0x000\n\n.global _start\n_start:\n" +
//          "    mov   r11, #0x1000\n\n@ line 1: ...\n    ldr   r0, [r11, #0]\n    add   r0, r0, #5\n" +
//          "    str   r0, [r11, #0]\n\nhalt:\n    b     halt\n",
//     errors: [],
//   }
//
// Same structure as the other backends (generator.js walks the program), with the instruction
// equivalents of docs/DESIGN.md section 4.1. What makes ARM different, and where it is handled:
//   - no zero register: r11 holds the DATA BASE (0x1000) and every variable is [r11, #address];
//     0 is loaded with mov when a register is needed (genNumber).
//   - immediates are 8 bits rotated by an even amount (encodable): other constants are built with
//     mov/mvn (+ orr/bic) (loadConstant), or the register form is used.
//   - comparisons set flags with cmp; conditional branches and conditional movs read them.
//   - halfword and signed-byte loads/stores only take an offset 0–255 (reach).
//   - shifts are part of the second operand: mov rd, a, lsl #2 ; add t, r11, i, lsl #2.
//
// ARM register names live here and not in src/shared/registers.js: that module describes the
// RV32I hardware (assembler, decoder), and these names are used only by this backend.

import { isUnsigned } from "../types.js";
import { CodeGenerator, runGenerator } from "./generator.js";

// Data base. Simulators such as CPUlator load the program at address 0, so the variables cannot
// live there. 0x1000 is above the largest program (256 instructions = 1024 bytes) and fits in one
// mov. The memory map keeps the RISC-V addresses: they are offsets from r11.
const BASE = "r11";
const DATA_BASE = 0x1000;

// r0–r10 and r12 (12). r11 is the data base; r13–r15 are sp, lr, pc.
const TEMPORARIES = Object.freeze([...Array.from({ length: 11 }, (_, i) => `r${i}`), "r12"]);

const HEADER = Object.freeze([
  "ARM (A32), GNU assembler syntax (CPUlator: ARMv7).",
  "r11 = 0x1000 is the data base: memory-map addresses are offsets from r11.",
]);

// Binary operator → instruction (register or immediate second operand).
const DATA_OP = new Map([["+", "add"], ["-", "sub"], ["&", "and"], ["|", "orr"], ["^", "eor"]]);

// Shift operator → shift of the second operand; >> on unsigned int is logical.
const SHIFT = new Map([["<<", "lsl"], [">>", "asr"]]);

// C comparison → ARM condition that is TRUE when it holds (signed / unsigned).
const CONDITION = new Map([
  ["<", { signed: "lt", unsigned: "lo" }],
  [">", { signed: "gt", unsigned: "hi" }],
  ["<=", { signed: "le", unsigned: "ls" }],
  [">=", { signed: "ge", unsigned: "hs" }],
  ["==", { signed: "eq", unsigned: "eq" }],
  ["!=", { signed: "ne", unsigned: "ne" }],
]);

// Condition → its opposite (to jump when the C condition is FALSE).
const OPPOSITE = new Map([
  ["eq", "ne"], ["ne", "eq"], ["lt", "ge"], ["ge", "lt"], ["gt", "le"], ["le", "gt"],
  ["lo", "hs"], ["hs", "lo"], ["hi", "ls"], ["ls", "hi"],
]);

// Memory access by the declared type of the variable.
const LOAD = new Map([
  ["int", "ldr"], ["unsigned int", "ldr"],
  ["short", "ldrsh"], ["unsigned short", "ldrh"],
  ["char", "ldrsb"], ["unsigned char", "ldrb"],
]);
const STORE = new Map([
  ["int", "str"], ["unsigned int", "str"],
  ["short", "strh"], ["unsigned short", "strh"],
  ["char", "strb"], ["unsigned char", "strb"],
]);

// These use an older encoding whose immediate offset has only 8 bits (0–255); the rest take 12 bits.
const SMALL_OFFSET = new Set(["ldrsh", "ldrh", "ldrsb", "strh"]);
const MAX_OFFSET = { small: 0xFF, normal: 0xFFF };

export function generateArm(ast, symbols, source = "") {
  return runGenerator(new ArmGenerator(symbols, source), ast);
}

class ArmGenerator extends CodeGenerator {
  constructor(symbols, source) {
    // zero: null — ARM has no register that always reads 0.
    super(symbols, source, {
      temporaries: TEMPORARIES, zero: null, comment: "@", mnemonicWidth: 5, header: HEADER,
    });
  }

  // CPUlator starts at _start. Then r11 gets the data base, once, before any variable is used.
  generatePrologue() {
    this.lines.push("", ".global _start", "_start:");
    this.emit("mov", BASE, `#0x${DATA_BASE.toString(16)}`);
  }

  jump(label) {
    this.emit("b", label);
  }

  // Jumps to `label` when `cond` is false: cmp, then the branch with the OPPOSITE condition.
  branchIfFalse(cond, label) {
    const comparison = cond.kind === "Binary" ? CONDITION.get(cond.op) : undefined;
    if (comparison) {
      const condition = this.compare(cond);
      this.emit(`b${OPPOSITE.get(condition)}`, label);
      return;
    }
    if (cond.kind === "Number") {
      // Constant condition, e.g. for (;;): true → no code at all; false → always jump.
      if (cond.value === 0) this.jump(label);
      return;
    }
    const value = this.genExpr(cond); // any other expression: false means "equal to zero"
    this.emit("cmp", value, "#0");
    this.emit("beq", label);
    this.release(value);
  }

  // cmp for a comparison node; returns the condition that is true when the comparison holds
  // ("lt", "hs", ...). The operand registers are released: only the flags are needed after it.
  compare(node) {
    const left = this.genExpr(node.left);
    const k = node.right.kind === "Number" ? node.right.value : null;
    if (k !== null && encodable(k)) {
      this.emit("cmp", left, `#${k}`);
      this.release(left);
    } else {
      const right = this.genExpr(node.right);
      this.emit("cmp", left, right);
      this.release(left, right);
    }
    const { signed, unsigned } = CONDITION.get(node.op);
    return isUnsigned(node.operandType) ? unsigned : signed;
  }

  // name = value  or  name[index] = value
  store(name, index, value) {
    const symbol = this.symbols.get(name);
    const register = this.genExpr(value);
    const op = STORE.get(symbol.type);
    const { base, offset } = this.elementAddress(op, symbol, index);
    this.emit(op, register, memory(base, offset));
    if (base !== BASE) this.release(base);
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
        this.emit("rsb", result, operand, "#0"); // reverse subtract: 0 - a
        return result;
      }
      case "Binary":
        if (SHIFT.has(node.op)) return this.genShift(node);
        if (DATA_OP.has(node.op)) return this.genArithmetic(node);
        return this.genComparison(node);
      default:
        throw new Error(`arm: unknown expression kind '${node.kind}'`);
    }
  }

  // Any constant needs a register (there is no zero register, not even for 0).
  genNumber(value) {
    const result = this.allocate();
    this.loadConstant(result, value);
    return result;
  }

  // rd = k in 1 instruction when k or ~k is encodable, otherwise in 2 (DESIGN.md 4.1, ARM notes):
  //   k ≥ 0: mov rd, #(k & 0xF00) + orr rd, rd, #(k & 0xFF)
  //   k < 0: with m = ~k (so m ≥ 0): mvn rd, #(m & 0xF00) + bic rd, rd, #(m & 0xFF)
  // mvn writes NOT of its operand, so mvn rd, #m gives ~m = k; bic clears the bits of m that are
  // still missing. Works for every k in [-2048, 2047], the range of C constants.
  loadConstant(rd, k) {
    if (encodable(k)) return this.emit("mov", rd, `#${k}`);
    if (encodable(~k)) return this.emit("mvn", rd, `#${~k}`);
    if (k >= 0) {
      this.emit("mov", rd, `#${k & 0xF00}`);
      this.emit("orr", rd, rd, `#${k & 0xFF}`);
    } else {
      const m = ~k;
      this.emit("mvn", rd, `#${m & 0xF00}`);
      this.emit("bic", rd, rd, `#${m & 0xFF}`);
    }
  }

  // a → ldr rd, [r11, #addr] ;  v[2] → [r11, #(addr + 2*size)] ;  v[i] → add t, r11, i, lsl #2 + [t, #addr]
  genLoad(node) {
    const symbol = this.symbols.get(node.name);
    const op = LOAD.get(symbol.type);
    const { base, offset } = this.elementAddress(op, symbol, node.index);
    const result = base === BASE ? this.allocate() : this.resultRegister(base);
    this.emit(op, result, memory(base, offset));
    return result;
  }

  // { base, offset } so that [base, #offset] is the element: base is r11, or a temporary that the
  // caller must release.
  elementAddress(op, symbol, index) {
    if (index === null) return this.reach(op, BASE, symbol.address);
    if (index.kind === "Number") return this.reach(op, BASE, symbol.address + index.value * symbol.size);
    // Variable index: t = r11 + (i << log2(size)), in ONE add with a shifted operand.
    const register = this.genExpr(index);
    const shift = Math.log2(symbol.size);
    const base = this.resultRegister(register);
    if (shift === 0) this.emit("add", base, BASE, register);
    else this.emit("add", base, BASE, register, `lsl #${shift}`);
    return this.reach(op, base, symbol.address);
  }

  // Makes `offset` fit the instruction: halfword / signed-byte accesses take only 0–255, so for a
  // larger offset the high part (256, 512 or 768, always encodable) is added to the base first.
  reach(op, base, offset) {
    const max = SMALL_OFFSET.has(op) ? MAX_OFFSET.small : MAX_OFFSET.normal;
    if (offset <= max) return { base, offset };
    const high = offset & ~MAX_OFFSET.small;
    const target = base === BASE ? this.allocate() : base; // never change r11 itself
    this.emit("add", target, base, `#${high}`);
    return { base: target, offset: offset & MAX_OFFSET.small };
  }

  // + - & | ^ : add / sub / and / orr / eor, with #k when the constant (or a twin) is encodable.
  genArithmetic(node) {
    const left = this.genExpr(node.left);
    const immediate = node.right.kind === "Number" ? this.immediateOperand(node.op, node.right.value) : null;
    if (immediate !== null) {
      const result = this.resultRegister(left);
      this.emit(immediate.op, result, left, `#${immediate.value}`);
      return result;
    }
    const right = this.genExpr(node.right);
    const result = this.resultRegister(left, right);
    this.emit(DATA_OP.get(node.op), result, left, right);
    return result;
  }

  // { op, value } for an encodable immediate form, or null if the constant needs a register.
  // Twins keep more constants in one instruction: a + (-5) → sub #5 ; a - 5 → sub #5 ;
  // a - (-5) → add #5 ; a & -4 → bic #3 (clear the bits that are 0 in -4).
  immediateOperand(op, k) {
    const candidates = {
      "+": [["add", k], ["sub", -k]],
      "-": [["sub", k], ["add", -k]],
      "&": [["and", k], ["bic", ~k]],
      "|": [["orr", k]],
      "^": [["eor", k]],
    }[op];
    const found = candidates.find(([, value]) => encodable(value));
    return found ? { op: found[0], value: found[1] } : null;
  }

  // << >> : mov rd, a, lsl #k / lsl rb. >> is asr for int, lsr for unsigned int.
  genShift(node) {
    const kind = isUnsigned(node.operandType) && node.op === ">>" ? "lsr" : SHIFT.get(node.op);
    const left = this.genExpr(node.left);
    if (node.right.kind === "Number") {
      const result = this.resultRegister(left);
      const k = node.right.value;
      // A shift by 0 is a plain mov: in ARM's encoding "asr #0" / "lsr #0" would mean a shift by 32.
      if (k === 0) this.emit("mov", result, left);
      else this.emit("mov", result, left, `${kind} #${k}`);
      return result;
    }
    const right = this.genExpr(node.right);
    const result = this.resultRegister(left, right);
    this.emit("mov", result, left, `${kind} ${right}`);
    return result;
  }

  // Comparison used as a value: cmp, then rd = 0 and, only if the condition holds, rd = 1.
  // mov does not change the flags, so the conditional mov still sees the result of cmp.
  genComparison(node) {
    const condition = this.compare(node);
    const result = this.allocate();
    this.emit("mov", result, "#0");
    this.emit(`mov${condition}`, result, "#1");
    return result;
  }
}

// ---------- helpers ----------

// True if `value` is an A32 data-processing immediate: an 8-bit number rotated right by an even
// amount (0, 2, …, 30) inside 32 bits. Example: 0x3FC = 0xFF rotated → yes; 0x101 → no.
export function encodable(value) {
  const bits = value >>> 0; // the 32-bit pattern, read as unsigned
  for (let rotation = 0; rotation < 32; rotation += 2) {
    // Rotating LEFT by `rotation` undoes a right rotation: if the result fits in 8 bits, it is encodable.
    const undone = rotation === 0 ? bits : ((bits << rotation) | (bits >>> (32 - rotation))) >>> 0;
    if (undone <= 0xFF) return true;
  }
  return false;
}

// "[r11, #8]": memory operand of a load or store.
function memory(base, offset) {
  return `[${base}, #${offset}]`;
}
