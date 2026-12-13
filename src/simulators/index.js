// Assembly → the same program adapted to run in a web simulator (the "Open in simulator" button).
//
//   forSimulator("    lw   x5, 20(x0)\n    slli x5, x5, 2\n    lw   x6, 0(x5)\n", "riscv") → {
//     text: "# RISC-V for Venus ...\n\n    lw   x5, 20(x3)\n    slli x5, x5, 2\n" +
//           "    add  x5, x5, x3\n    lw   x6, 0(x5)\n",
//     simulator: SIMULATORS.get("riscv"),
//   }
//
// Why an adapted copy: our hardware is Harvard (separate instruction and data memories), so the
// compiler places the variables from address 0. Web simulators have ONE memory (von Neumann) and
// load the program at address 0: a store to address 0 would overwrite the code. The adapted copy
// moves every data access to a free region by adding a base register:
//   1. load/store with base x0  → the base register instead:  24(x0) → 24(x3)
//   2. load/store with any other base (an array index already turned into a byte offset by
//      slli/sll, or a char index used as is) → add the base register right before the access.
//      Never before the shift: (i + base) << 2 would also multiply the base.
//   3. every other use of x0 stays (addi x6, x0, 5 / sw x0, ... / beq x0, x0, ...).
// The normal output (machine code, VHDL, datapath) does not change: this copy is only for the button.
// ARM already uses r11 = 0x1000 as its data base, so its text is returned unchanged.

// Venus starts with gp (x3) = 0x10000000, the beginning of its data segment.
export const VENUS_DATA_BASE = 0x10000000;
// MIPS: we load the base ourselves. $gp is never used by the compiler ($s0 is: it is a temporary).
export const MIPS_DATA_BASE = 0x1000;
// ARM: the backend itself already writes mov r11, #0x1000 (same value, chosen there).
export const ARM_DATA_BASE = 0x1000;

// One simulator per target. resultRegister: the backend's first temporary, where "return x;" leaves
// its value (the compiler computes x there before jumping to halt).
export const SIMULATORS = new Map([
  ["riscv", Object.freeze({
    name: "Venus", url: "https://venus.cs61c.org", dataBase: VENUS_DATA_BASE, baseRegister: "x3", resultRegister: "x5",
  })],
  ["mips", Object.freeze({
    name: "CPUlator", url: "https://cpulator.01xz.net/?sys=mipsr5", dataBase: MIPS_DATA_BASE, baseRegister: "$gp", resultRegister: "$t0",
  })],
  ["arm", Object.freeze({
    name: "CPUlator", url: "https://cpulator.01xz.net/?sys=arm", dataBase: ARM_DATA_BASE, baseRegister: "r11", resultRegister: "r0",
  })],
]);

// "    lw   x5, 24(x0)" → indent, mnemonic, data register, offset, base register.
const RISCV_ACCESS = /^(\s*)(lw|lh|lhu|lb|lbu|sw|sh|sb)(\s+)(x\d+),\s*(-?\d+)\((x\d+)\)\s*$/;
const MIPS_ACCESS = /^(\s*)(lw|lh|lhu|lb|lbu|sw|sh|sb)(\s+)(\$\w+),\s*(-?\d+)\((\$\w+)\)\s*$/;

// What changes per architecture. mnemonicWidth matches the backend's column alignment.
const RULES = new Map([
  ["riscv", { access: RISCV_ACCESS, zero: "x0", add: "add", mnemonicWidth: 4 }],
  ["mips", { access: MIPS_ACCESS, zero: "$zero", add: "addu", mnemonicWidth: 5 }],
]);

const HEADERS = new Map([
  ["riscv", [
    `# RISC-V for Venus: x3 (gp) = 0x${hex(VENUS_DATA_BASE)} is the data base,`,
    "# so the memory-map addresses below are offsets from x3.",
    "",
  ]],
  ["mips", [
    `# MIPS32 for CPUlator: $gp = 0x${hex(MIPS_DATA_BASE)} is the data base,`,
    "# so the memory-map addresses below are offsets from $gp.",
    "",
    ".global _start",
    "_start:",
    `    addiu $gp, $zero, 0x${hex(MIPS_DATA_BASE)}`,
    "",
  ]],
]);

// target: "riscv" | "mips" | "arm". Returns null for an unknown target.
export function forSimulator(asm, target) {
  const simulator = SIMULATORS.get(target);
  if (simulator === undefined) return null;
  const rules = RULES.get(target);
  if (rules === undefined) return { text: asm, simulator }; // ARM: already runs as it is

  const lines = dropMarsHeader(asm, target).split("\n");
  const adapted = lines.flatMap((line) => adaptLine(line, rules, simulator.baseRegister));
  return { text: [...HEADERS.get(target), ...adapted].join("\n"), simulator };
}

// One line → the line(s) that replace it.
function adaptLine(line, rules, base) {
  const match = rules.access.exec(line);
  if (match === null) return [line]; // not a load/store: unchanged
  const [, indent, mnemonic, gap, data, offset, register] = match;
  if (register === rules.zero) return [`${indent}${mnemonic}${gap}${data}, ${offset}(${base})`];
  const add = `${indent}${rules.add.padEnd(rules.mnemonicWidth)} ${register}, ${register}, ${base}`;
  return [add, line];
}

// The MIPS output starts with a note for MARS ("Data at Address 0"), wrong for this copy:
// drop that first comment block (up to its blank line). The memory map after it stays.
function dropMarsHeader(asm, target) {
  if (target !== "mips" || !asm.startsWith("# MIPS32, MARS")) return asm;
  const end = asm.indexOf("\n\n");
  return end === -1 ? asm : asm.slice(end + 2);
}

function hex(value) {
  return value.toString(16).toUpperCase();
}
