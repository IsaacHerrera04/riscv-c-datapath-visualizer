// Shared part of every backend: checked AST + symbols → assembly text.
//
// A backend is a subclass of CodeGenerator. This base class knows everything that does not depend
// on the instruction set:
//   - walking the program: blocks, declarations, assignments, if/else, while, return;
//   - the shape of if/while (labels L0, L1… and the jumps between them);
//   - handing out temporary registers (allocate / resultRegister / release);
//   - the output: "line N" comments, the memory map, labels, the instruction-memory limit.
//
// The subclass supplies the instruction-set part (the "hooks"):
//   jump(label)                 unconditional jump (also used for halt)
//   branchIfFalse(cond, label)  jump to label when the C condition is false
//   store(name, index, value)   name = value / name[index] = value
//   genExpr(node)               compute an expression, return the register that holds it
//
//   class MipsGenerator extends CodeGenerator { jump(label) { this.emit("beq", "$zero", "$zero", label); } ... }
//   runGenerator(new MipsGenerator(symbols, source), ast) → { asm, errors }

import { HARDWARE } from "../../shared/hardware.js";

export const HALT = HARDWARE.HALT_LABEL;

// Thrown only inside a backend to stop generation; runGenerator turns it into an error entry.
export class CodegenError extends Error {
  constructor(line, message) {
    super(message);
    this.line = line;
  }
}

// Runs a generator and returns the backend contract: { asm, errors }. Errors are returned, not thrown.
export function runGenerator(generator, ast) {
  const errors = [];
  try {
    generator.generateProgram(ast);
  } catch (error) {
    if (!(error instanceof CodegenError)) throw error; // a bug in the backend: let it surface
    errors.push({ line: error.line, message: error.message });
  }
  if (errors.length === 0 && generator.instructionCount > HARDWARE.INSTRUCTION_MEMORY_WORDS) {
    errors.push({
      line: generator.overflowLine,
      message: `the program needs ${generator.instructionCount} instructions but instruction memory ` +
        `holds ${HARDWARE.INSTRUCTION_MEMORY_WORDS}`,
    });
  }
  return { asm: generator.lines.join("\n") + "\n", errors };
}

export class CodeGenerator {
  // options.temporaries   registers handed out for expressions, in order ("x5", "x6", …)
  // options.zero          register that always reads 0 ("x0"), never handed out nor released
  // options.comment       comment marker of the assembly language ("#" or "@")
  // options.mnemonicWidth column width of the mnemonic, so operands line up
  // options.header        lines written before the memory map (e.g. the simulator convention)
  constructor(symbols, source, { temporaries, zero, comment, mnemonicWidth, header = [] }) {
    this.symbols = new Map(symbols.map((symbol) => [symbol.name, symbol]));
    this.symbolList = symbols;
    this.sourceLines = source.split("\n");
    this.temporaries = temporaries;
    this.zero = zero;
    this.comment = comment;
    this.mnemonicWidth = mnemonicWidth;
    this.header = header;
    this.lines = [];               // output, one string per line
    this.free = [...temporaries];  // registers not in use right now
    this.labelCount = 0;
    this.instructionCount = 0;
    this.currentLine = null;       // C line being translated (for comments and errors)
    this.commentedLine = null;     // last C line that got a "line N" comment
    this.overflowLine = null;      // C line of the first instruction that does not fit
  }

  // ---------- program and statements ----------

  generateProgram(program) {
    for (const text of this.header) this.lines.push(`${this.comment} ${text}`);
    if (this.header.length > 0) this.lines.push("");
    this.writeMemoryMap();
    this.generatePrologue();
    this.generateStatement(program.body);
    this.lines.push("");
    this.label(HALT);
    this.jump(HALT); // jump to itself: the processor stays here
  }

  // Code before the program body. Empty by default; ARM uses it to set its zero register.
  generatePrologue() {}

  generateStatement(node) {
    switch (node.kind) {
      case "Block":
        for (const statement of node.statements) this.generateStatement(statement);
        return;

      case "VarDecl":
        // Without initializer there is no code: data memory starts at zero.
        if (node.init !== null) {
          this.startLine(node.line);
          this.store(node.name, null, node.init);
        }
        return;

      case "Assign":
        this.startLine(node.line);
        this.store(node.target.name, node.target.index, node.value);
        return;

      case "If":
        this.generateIf(node);
        return;

      case "While":
        this.generateWhile(node);
        return;

      case "Return":
        // No caller to return to: the value (if any) is computed and the program stops.
        this.startLine(node.line);
        if (node.value !== null) this.release(this.genExpr(node.value));
        this.jump(HALT);
        return;

      default:
        throw new Error(`backend: unknown statement kind '${node.kind}'`);
    }
  }

  //     <branch if false> Lelse          (without else: <branch if false> Lend)
  //     <then>
  //     <jump> Lend
  // Lelse:
  //     <else>
  // Lend:
  generateIf(node) {
    this.startLine(node.line);
    // Labels are numbered in the order they appear in the output: Lelse before Lend.
    const elseLabel = node.else === null ? null : this.newLabel();
    const endLabel = this.newLabel();
    if (node.else === null) {
      this.branchIfFalse(node.cond, endLabel);
      this.generateStatement(node.then);
    } else {
      this.branchIfFalse(node.cond, elseLabel);
      this.generateStatement(node.then);
      this.jump(endLabel);
      this.label(elseLabel);
      this.generateStatement(node.else);
    }
    this.label(endLabel);
  }

  // Lstart:
  //     <branch if false> Lend
  //     <body>
  //     <jump> Lstart
  // Lend:
  generateWhile(node) {
    this.startLine(node.line);
    const startLabel = this.newLabel();
    const endLabel = this.newLabel();
    this.label(startLabel);
    this.branchIfFalse(node.cond, endLabel);
    this.generateStatement(node.body);
    this.jump(startLabel);
    this.label(endLabel);
  }

  // ---------- registers ----------

  allocate() {
    const register = this.free.shift();
    if (register === undefined) {
      throw new CodegenError(this.currentLine,
        `expression too complex: it needs more than ${this.temporaries.length} registers; ` +
        "split it into several statements");
    }
    return register;
  }

  // Register for the result of an instruction whose operands are no longer needed: reuse the
  // first operand that is a temporary (the hardware reads operands before writing the result),
  // release the others, or take a new register if all operands are the zero register.
  resultRegister(...operands) {
    const reusable = operands.find((register) => register !== this.zero);
    const result = reusable ?? this.allocate();
    this.release(...operands.filter((register) => register !== result));
    return result;
  }

  release(...registers) {
    for (const register of registers) {
      if (register !== this.zero && !this.free.includes(register)) this.free.push(register);
    }
    const order = this.temporaries;
    this.free.sort((a, b) => order.indexOf(a) - order.indexOf(b)); // lowest first
  }

  // ---------- output ----------

  // "    addi x5, x5, 5": mnemonic padded to its column, operands separated by ", ".
  emit(op, ...operands) {
    this.instructionCount++;
    if (this.instructionCount === HARDWARE.INSTRUCTION_MEMORY_WORDS + 1) this.overflowLine = this.currentLine;
    this.lines.push(`    ${op.padEnd(this.mnemonicWidth)} ${operands.join(", ")}`);
  }

  label(name) {
    this.lines.push(`${name}:`);
  }

  newLabel() {
    return `L${this.labelCount++}`;
  }

  // Before the code of a statement: "# line N: <C code>", once per C line.
  startLine(line) {
    this.currentLine = line;
    if (line === this.commentedLine) return;
    this.commentedLine = line;
    const code = (this.sourceLines[line - 1] ?? "").trim();
    this.lines.push("");
    this.lines.push(code ? `${this.comment} line ${line}: ${code}` : `${this.comment} line ${line}`);
  }

  // # Memory map
  // #   a      int      0x000
  // #   v[4]   int      0x004..0x013
  writeMemoryMap() {
    const c = this.comment;
    if (this.symbolList.length === 0) {
      this.lines.push(`${c} Memory map: no variables`);
      return;
    }
    this.lines.push(`${c} Memory map`);
    const rows = this.symbolList.map((symbol) => {
      const isArray = symbol.length !== null;
      const name = isArray ? `${symbol.name}[${symbol.length}]` : symbol.name;
      const lastByte = symbol.address + symbol.size * (symbol.length ?? 1) - 1;
      const range = isArray ? `${hex(symbol.address)}..${hex(lastByte)}` : hex(symbol.address);
      return { name, type: symbol.type, range };
    });
    // Columns as wide as their longest entry ("unsigned short"), never narrower than before.
    const nameWidth = Math.max(6, ...rows.map((row) => row.name.length));
    const typeWidth = Math.max(8, ...rows.map((row) => row.type.length));
    for (const { name, type, range } of rows) {
      this.lines.push(`${c}   ${name.padEnd(nameWidth)} ${type.padEnd(typeWidth)} ${range}`);
    }
  }
}

// 20 → "0x014"
function hex(address) {
  return `0x${address.toString(16).toUpperCase().padStart(3, "0")}`;
}
