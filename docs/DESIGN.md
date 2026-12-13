# Design document

This document records every design decision of the project and the reason behind it.
It is the single source of truth: if code and this document disagree, one of them is a bug.

## 1. Goal

A web page (static, hosted on GitHub Pages) that:

1. Receives C source code (a small subset of C, see section 4).
2. Lets the user choose the **target assembly language**: RISC-V RV32I, MIPS32 or ARM (32-bit).
3. Compiles the C code to the chosen assembly language with **our own compiler**.
4. For RISC-V only: assembles each instruction to its 32-bit machine code.
5. For RISC-V only: decodes each machine word into its fields (opcode, rd, rs1, rs2, funct3, funct7,
   immediate).
6. For RISC-V only: shows the **single-cycle datapath** of each instruction (types R, I, L, S, B),
   highlighting the active components, wires and control-signal values.

The datapath reproduces a real hardware design built in Active-HDL (VHDL), described in section 7.
RISC-V is the main target: the assembler, decoder and datapath exist only for it. MIPS32 and ARM are
additional compiler outputs (section 4.1).

## 2. Architecture

```
            ┌──────────────────────── ASM mode skips the compiler ─────────────┐
            │                                                                   ▼
 Input (e) ──C text──► (a) Compiler ──asm text──► (b) Assembler ──32-bit words──► (c) Decoder
                             ▲                          ▲                               │
                        hardware.js              instructions.js ◄──────────────────────┤ fields
                                                        ▼                               ▼
                                                  (d) Datapath ◄────────────────────────┘
                                                        │ signals + active wires
                                                        ▼
                                                    View (e)

 32-bit words ──► (f) VHDL export ──► instruction_memory.vhd (copy or download)
```

### Rules

1. **Every module is a pure function.** It receives data and returns data. It does not know other
   modules exist (it may only import the shared files in `src/shared/`).
2. **Only the UI orchestrator (`src/ui/main.js`) calls modules, in order**, passing the output of one
   as the input of the next. "ASM mode" simply skips the compiler call (ASM mode is RISC-V only).
   With the MIPS32 or ARM target the pipeline stops after the compiler: the page shows the
   generated assembly and explains that the datapath exists only for RISC-V.
3. **Errors are returned, not thrown.** Every module returns `{ ..., errors: [] }` where each error is
   `{ line, message }`. This lets the UI show all errors at once.
4. **Single source of truth.** Opcodes, funct fields and control values live only in
   `src/shared/instructions.js`. Hardware limits live only in `src/shared/hardware.js`.
   The list of target languages lives only in `src/shared/targets.js`.
   No magic numbers anywhere else.

### Compiler structure: one frontend, one backend per target

```
            frontend (target-independent)              backend (one per target)
 C text ──► tokenize ──► parse ──► analyze ──AST──►  riscv.js | mips.js | arm.js  ──► asm text
```

Checking that the C program is valid does not depend on the target, so the lexer, parser and
semantic analysis are written once. Only code generation changes per target. Real compilers
(GCC, LLVM) are organized the same way.

### Why the datapath reads the decoder output and not the assembler output

The hardware control unit only sees bits (opcode, funct3, funct7), never text. The datapath must start
from the same 32-bit pattern. Bonus: if the assembler encodes something wrong, the decoder exposes it.

## 3. Data contracts

```js
// (a) Compiler
compile(sourceC, target)   // target: "riscv" (default) | "mips" | "arm"
                           // → { asm: string, symbols: [...], errors: [{ line, message }] }
                           //    symbols: [{ name, type, address, size, length, line }]
                           //    (size = bytes per element; length = null for scalars)
                           //    an unknown target is reported as { line: null, message }
hasBackend(target)         // → true if the target already has a code generator
                           //    (the UI enables only those options of its target selector)

// (b) Assembler
assemble(asmText)  // → { program: [{ address, source, line, word }], errors: [...] }
                   //    word is an unsigned 32-bit number, e.g. 0x00502023

// (c) Decoder
decode(word)       // → { name, type, opcode, rd, rs1, rs2, funct3, funct7, imm, segments }
                   //    rd/rs1/rs2 are null when the format does not use them
                   //    imm is the sign-extended immediate as a JS number (or null for type R)
                   //    funct7 is bits 31–25 as present in the word
                   //    segments: [{ field, bits, value }], the 32 bits split by field
                   //    returns { error } if the word is not one of the 33 instructions
disassemble(fields) // → canonical text, e.g. "sw x5, 0(x0)" (xN names, numeric offsets)

// (d) Datapath
datapath(fields)   // → { signals: { regWrite, memWrite, aluSrc, memToReg, immSrc,
                   //                branch, branchInvert, aluControl, aluOperationName },
                   //     activeComponents: [...], activeWires: [...], conditionalWires: [...],
                   //     activeControls: [...],   control lines carrying a 1 (aluControl always)
                   //     steps: { components, wires, controls, total },   order of the trace
                   //     labels: { rs1: "rs1 x6", imm: "imm -12", regWrite: "regWrite 1", ... } }
                   //    labels: one text per label slot of the SVG ("" = nothing to show)
                   //    returns { error } if the word is not one of the 33 instructions
                   //    the same file exports DATAPATH_SVG, COMPONENTS, WIRES, CONTROL_SIGNALS

// (f) VHDL export
toVhdl(instructions, { source })  // instructions: [{ word, text, label }] (assembled program, in order)
                      // source (optional, C mode only): the compiled C program; it goes at the top
                      //   of the file as a "-- Source program (C):" comment block (ASCII, tabs → spaces)
                      // → text of instruction_memory.vhd: entity instruction_memory
                      //   (addr in, data out, 32 bits each), a ROM of 256 words with the program
                      //   at indexes 0, 1, 2… (one "-- text" comment each, labels as "-- name:"),
                      //   others => NOP (x"00000013" = addi x0, x0, 0: a pipeline fetches the
                      //   words after halt), word index = addr(9 downto 2). Comments are ASCII only.
                      //   The same file exports ENTITY_NAME and FILE_NAME.

// (g) Copy for a web simulator ("Open in Venus / CPUlator" button)
forSimulator(asm, target)  // asm: generated assembly; target: "riscv" | "mips" | "arm"
                      // → { text, simulator: { name, url, dataBase, baseRegister, resultRegister } }
                      //   or null for an unknown target. The normal output does not change.
```

**Why a copy for the simulators.** The hardware is Harvard (separate instruction and data
memories), so the compiler puts the variables at address 0. Venus and CPUlator have one memory and
load the code at address 0: a store there would overwrite the program. The copy moves every data
access to a free region through a base register, and changes nothing else:

| Target | Simulator | Base | Rules |
|---|---|---|---|
| RISC-V | Venus | x3 (gp) = 0x10000000, set by Venus | `k(x0)` → `k(x3)`; before an access with another base (an index after `slli`, or a char index) `add rX, rX, x3` |
| MIPS32 | CPUlator (MIPS32r5) | `$gp` = 0x1000, set by `_start: addiu $gp, $zero, 0x1000` | `k($zero)` → `k($gp)`; `addu rX, rX, $gp` before an indexed access; the MARS note is dropped |
| ARM | CPUlator (ARMv7) | r11 = 0x1000, already in the output | none: the text is used as it is |

The add goes right before the access, so always **after** the shift: `(i + base) << 2` would also
multiply the base. Every other `x0` / `$zero` (as a value, in branches) stays. MIPS uses `$gp`
and not `$s0`, because `$s0` is one of the compiler's temporaries. CPUlator executes branch delay
slots, but its assembler (GNU as) works in `.set reorder` mode by default and fills each delay slot
with a `nop`, so the code written for MARS (no delay slots) behaves the same.

The generated file has a **generic entity name** so anyone can wire it into their own design; it has
the same shape as the course's instruction memory (byte address in, instruction out). Loading it in
Active-HDL or ISE runs the program compiled on the page on the real VHDL processor.

Example for `sw x5, 0(x0)`:

```js
assemble("sw x5, 0(x0)").program[0].word      // 0x00502023
decode(0x00502023)  // { name: "sw", type: "S", opcode: 0b0100011, funct3: 0b010, rs1: 0, rs2: 5, imm: 0 }
```

## 4. Supported C subset

### Accepted

| Feature | Details |
|---|---|
| Types | `int`, `unsigned` / `unsigned int`, `short`, `unsigned short`, `char`, `unsigned char` |
| Declarations | scalars with optional initializer (`int x = 5;`), fixed-size arrays (`char c[8];`) |
| Program shape | a single `int main() { ... }` |
| Arithmetic / bitwise | `+ - & \| ^ << >>`, unary `-` |
| Comparisons | `< > <= >= == !=` in `if` / `while` / `for` conditions **and** as values (`int x = a < b;`) |
| Control flow | `if`, `if/else`, `while`, `for` (desugared to `while`) |
| Constants | decimal (`42`) or hexadecimal (`0x2A`) integers in `[-2048, 2047]` |
| Comments | `// ...` and `/* ... */` |
| `#include` lines | `#include <stdio.h>` and similar lines are skipped, as the C preprocessor would handle them before compiling; this lets textbook programs compile unchanged |

### Rejected (with a clear error message)

| Feature | Reason |
|---|---|
| `*` `/` `%` | RV32I has no multiply/divide (that is the M extension); the subset is the same for every target |
| `&&` `\|\|` `!` | need short-circuit evaluation; out of scope |
| functions other than `main`, calls | need a stack, `jal`/`jalr` (types J/I-jump not in our hardware set) |
| pointers, structs, floats | out of scope |
| constants outside `[-2048, 2047]` | would need `lui` (type U) |
| function calls (`printf(...)`, `pow(x, 2)`, `sqrt(x)`) | no `jal`/`jalr` in the hardware and no library; library math would also need multiplication |
| string and character literals (`"hi"`, `'A'`) | nothing to print them with; results stay in data memory (write `65` for `'A'`) |
| other preprocessor directives (`#define`, `#pragma`, ...) | skipping them would silently change the program's meaning (`#define N 10`) |
| octal constants (`017`) | in C a leading zero means octal (`017` = 15); rejected to avoid surprises |
| `x = i++;`, `++i;`, `a = b = c;` | `++`, `--` and assignments are statements only (`i++;`), never values |
| `for (int i = 0; ...)` | declare the variable before the loop; all variables share one scope |

### Type rules (follow real C semantics)

- **Integer promotion:** `char`, `unsigned char`, `short`, `unsigned short` are promoted to `int`
  before any operation. Registers always hold 32-bit values.
- The type only matters in three places:
  1. **Memory access width and sign:** load with `lb/lbu/lh/lhu/lw`, store with `sb/sh/sw`.
  2. **Array element size:** address = base + (index << log2(size)) — shifts, because there is no `mul`.
  3. **Signedness of comparisons and `>>`:** a comparison is unsigned if either operand (after
     promotion) is `unsigned int` → `sltu/sltiu/bltu/bgeu`; otherwise `slt/slti/blt/bge`.
     A shift takes the type of its **left** operand only: `>>` on `unsigned int` → `srl/srli`,
     on `int` → `sra/srai` (`-8 >> u` stays arithmetic).
- `unsigned char` and `unsigned short` promote to `int` (not `unsigned int`), because `int` can hold
  all their values. Constants are `int`; in `u < -1` the `-1` is converted to `unsigned int`, as in C.
- The rules live in `src/compiler/types.js` (frontend), so every target applies them identically.
  Each `Binary` node carries `type` (type of the result) and `operandType` (type the operation works
  in). They differ only for comparisons: `u < 5` compares as `unsigned int` but yields an `int`.

### How C maps to the 33 instructions

| C | Instructions |
|---|---|
| `+ - & \| ^ <<` | `add sub and or xor sll` + immediate forms `addi andi ori xori slli` |
| `>>` signed / unsigned | `sra srai` / `srl srli` |
| comparison as a value | `slt slti sltu sltiu` (`a == 0` → `sltiu rd, a, 1`; `a != b` → `xor` + `sltu rd, x0, t`) |
| read `int` / `short` / `unsigned short` / `char` / `unsigned char` | `lw` / `lh` / `lhu` / `lb` / `lbu` |
| write `int` / `short` / `char` | `sw` / `sh` / `sb` |
| `if` / `while` signed / unsigned | `beq bne blt bge` / `bltu bgeu` |

`a > b` is emitted as `blt b, a` and `a <= b` as `bge b, a` (RISC-V has no `bgt`/`ble`).

### 4.1 Target languages

| Target | Variant | Compiler output | Assembler, decoder, datapath |
|---|---|---|---|
| RISC-V | RV32I, the 33 instructions of section 6 | assembly text | yes |
| MIPS | MIPS32 | assembly text | no |
| ARM | ARM 32-bit (A32) | assembly text | no |

- **The C subset is the same for every target.** It is defined by the RISC-V hardware: MIPS32 and ARM
  do have multiply instructions, but `*` `/` `%` stay rejected so the three outputs compile the same
  programs.
- MIPS32 and ARM use only the instructions equivalent to the RISC-V set (add/subtract, logic,
  shifts, set-less-than, byte/halfword/word loads and stores, conditional branches); the exact lists
  are below.
- The same limits apply to every target (1024 bytes of data, 256 instructions, constants in
  `[-2048, 2047]`), so a program that compiles for one target almost always compiles for all three.
  Two exceptions, both only for extreme programs:
  - each backend uses its own pool of temporary registers (RISC-V 25, MIPS32 18, ARM 12), so how
    deep an expression may nest depends on the target: one that needs more live values than the pool
    holds (about that many levels of right-nested parentheses) is "too complex" for that target only;
  - the same C needs a different number of instructions on each target (ARM builds some constants
    and every comparison value with 2–3 instructions), so a program close to 256 instructions can
    fit on one target and not on another.
- The frontend (lexer, parser, semantic analysis, type rules) is shared; only the backend changes.
  Every backend uses the same memory map (same address for every variable) and the same labels.

#### Instruction equivalents

`a`, `b` are registers holding the operands, `k` a constant, `t` a temporary register, `L` the label
jumped to when the condition is **false** (section 5). `u` marks the unsigned version, used when the
operation works in `unsigned int` (section 4, type rules).

| C | RISC-V (RV32I) | MIPS32 | ARM (A32) |
|---|---|---|---|
| zero register | `x0` | `$zero` | none; `r11` holds the **data base** `0x1000`, set at the start and never changed |
| load a constant `k` | `addi rd, x0, k` | `addiu rd, $zero, k` | `mov rd, #k` / `mvn rd, #~k`, or 2 instructions (see ARM notes) |
| `a + b` / `a + k` | `add` / `addi` | `addu` / `addiu` | `add rd, a, b` / `add rd, a, #k` |
| `a - b` / `a - k` | `sub` / `addi rd, a, -k` | `subu` / `addiu rd, a, -k` | `sub rd, a, b` / `sub rd, a, #k` |
| `-a` | `sub rd, x0, a` | `subu rd, $zero, a` | `rsb rd, a, #0` |
| `a & b`, `a \| b`, `a ^ b` | `and or xor` (+ `andi ori xori`) | `and or xor` (+ `andi ori xori`, `k ≥ 0` only) | `and orr eor` (+ `#k` when encodable) |
| `a << b` / `a << k` | `sll` / `slli` | `sllv` / `sll` | `mov rd, a, lsl b` / `mov rd, a, lsl #k` |
| `a >> b` signed / u | `sra` / `srl` | `srav` / `srlv` | `mov rd, a, asr b` / `mov rd, a, lsr b` |
| `a >> k` signed / u | `srai` / `srli` | `sra` / `srl` | `mov rd, a, asr #k` / `mov rd, a, lsr #k` |
| `a < b` as a value (signed / u) | `slt` / `sltu` (+ `slti` / `sltiu`) | `slt` / `sltu` (+ `slti` / `sltiu`) | `cmp a, b` + `mov rd, #0` + `movlt` / `movlo rd, #1` |
| `a == b` as a value | `xor t` + `sltiu rd, t, 1` | `xor t` + `sltiu rd, t, 1` | `cmp` + `mov rd, #0` + `moveq rd, #1` |
| `a != b` as a value | `xor t` + `sltu rd, x0, t` | `xor t` + `sltu rd, $zero, t` | `cmp` + `mov rd, #0` + `movne rd, #1` |
| `if (a == b)` / `!=` | `bne a, b, L` / `beq` | `bne a, b, L` / `beq` | `cmp a, b` + `bne L` / `beq L` |
| `if (a < b)` signed / u | `bge a, b, L` / `bgeu` | `slt t, a, b` / `sltu` + `beq t, $zero, L` | `cmp a, b` + `bge L` / `bhs L` |
| `if (a >= b)` signed / u | `blt a, b, L` / `bltu` | `slt t, a, b` / `sltu` + `bne t, $zero, L` | `cmp a, b` + `blt L` / `blo L` |
| `if (a > b)` signed / u | `bge b, a, L` / `bgeu` | `slt t, b, a` / `sltu` + `beq t, $zero, L` | `cmp a, b` + `ble L` / `bls L` |
| `if (a <= b)` signed / u | `blt b, a, L` / `bltu` | `slt t, b, a` / `sltu` + `bne t, $zero, L` | `cmp a, b` + `bgt L` / `bhi L` |
| `if (x)` | `beq x, x0, L` | `beq x, $zero, L` | `cmp x, #0` + `beq L` |
| read `int` / `short` / `unsigned short` | `lw` / `lh` / `lhu` | `lw` / `lh` / `lhu` | `ldr` / `ldrsh` / `ldrh` |
| read `char` / `unsigned char` | `lb` / `lbu` | `lb` / `lbu` | `ldrsb` / `ldrb` |
| write `int` / `short` / `char` | `sw` / `sh` / `sb` | `sw` / `sh` / `sb` | `str` / `strh` / `strb` |
| variable `v` at address 8 | `lw rd, 8(x0)` | `lw rd, 8($zero)` | `ldr rd, [r11, #8]` |
| `v[i]`, `v` at address 8 | `slli` + `lw rd, 8(ri)` | `sll` + `lw rd, 8(ri)` | `add t, r11, i, lsl #2` + `ldr rd, [t, #8]` |
| loop back / `else` jump | `beq x0, x0, L` | `beq $zero, $zero, L` | `b L` |
| end of program | `halt: beq x0, x0, halt` | `halt: beq $zero, $zero, halt` | `halt: b halt` |
| comment | `#` | `#` | `@` |

#### MIPS32 notes

- **Simulator convention: MARS, without branch delay slots** (MARS's default). On a real MIPS the
  instruction after a branch always runs; with delay slots enabled, a `nop` would follow every branch.
- **Data at address 0:** variables use the same addresses as RISC-V (`lw $t0, 8($zero)`). MARS's
  default memory layout puts data at `0x10010000`, so the output starts with a comment telling the
  user to choose *Settings → Memory Configuration → Compact, Data at Address 0*.
- `addu`/`subu`/`addiu` instead of `add`/`sub`/`addi`: the signed versions **trap on overflow**,
  and C `int` arithmetic must not trap. The bits of the result are the same.
- `andi`/`ori`/`xori` **zero-extend** their 16-bit immediate (RISC-V sign-extends). A negative constant
  in a logic operation is first loaded into a register (`addiu t, $zero, k`) and the register form is
  used. `slti`/`sltiu` sign-extend, like RISC-V.
- There are no `blt`/`bge`: a comparison is computed with `slt`/`sltu` (or `slti`/`sltiu` for a
  constant) into a temporary, and `beq`/`bne` test it against `$zero`.
- In MIPS the shift by a constant is the short name (`sll`, `srl`, `sra`) and the shift by a register
  adds `v` (`sllv`, `srlv`, `srav`) — the opposite of RISC-V's `slli`/`sll` naming.
- Temporaries: `$t0`–`$t9` and `$s0`–`$s7` (18). `$at` is left to the assembler.

#### ARM (A32) notes

- **Flags instead of register comparisons:** `cmp a, b` sets the N, Z, C, V flags; the branch
  (`beq bne blt bge bgt ble` signed, `blo bhs bhi bls` unsigned) or a **conditional `mov`**
  (`movlt rd, #1`) reads them. ARM has `bgt`/`ble`, so no operand swap is needed.
- **No zero register; r11 is the data base:** the program starts with `.global _start`, `_start:`
  and `mov r11, #0x1000`, and every variable is read as `[r11, #address]` with the **same addresses
  as RISC-V** (they are offsets from r11). Not 0, because simulators such as CPUlator load the
  program at address 0: the variables would overwrite the code. `0x1000` is above the largest
  program (256 instructions = 1024 bytes) and fits in one `mov`. The constant `0` needs `mov rd, #0`.
- **Array index in one instruction:** the shift is part of the second operand, so
  `add t, r11, i, lsl #2` computes base + index × 4 at once.
- **Immediates are 8 bits rotated by an even amount:** `0–255` always fit; larger values fit only if
  their set bits lie in an 8-bit window (`256`, `1020`, `0x700` fit; `257` does not). Any constant in
  `[-2048, 2047]` takes at most 2 instructions: `mov rd, #(k & 0xF00)` + `orr rd, rd, #(k & 0xFF)` for
  `k ≥ 0`; for `k < 0`, with `m = ~k`: `mvn rd, #(m & 0xF00)` + `bic rd, rd, #(m & 0xFF)`. When a
  constant operand does not fit in an `add`/`and`/`cmp`..., it is loaded into a register first.
- **Load/store offsets:** `ldr`/`str`/`ldrb`/`strb` take a 12-bit offset (0–4095, enough for all data
  memory), but `ldrh`/`ldrsh`/`ldrsb`/`strh` only **8 bits (0–255)**. For an address above 255 the
  backend first adds the high part to the base (`add t, r11, #256` / `#512` / `#768`, always
  encodable) and uses the low part as the offset.
- Shifts are part of the second operand (`mov rd, a, lsl #2`); unary minus is `rsb rd, a, #0`
  ("reverse subtract": `0 - a`); XOR is `eor`; OR is `orr`.
- **Immediate twins** keep more constants in one instruction: `a + (-5)` → `sub #5`,
  `a - (-5)` → `add #5`, `a & -4` → `bic #3` (bit clear). `cmn` is not used: its carry flag differs
  from `cmp`'s, which would break unsigned comparisons.
- **Shift by 0** is written `mov rd, a`: in the A32 encoding `asr #0` and `lsr #0` mean a shift by 32.
- **Shift by a register** uses its low byte, so amounts 32–255 give 0 (or the sign with `asr`),
  while RISC-V and MIPS use only the low 5 bits. C leaves shifts of 32 or more undefined, so the
  three outputs only differ for programs whose result C does not define.
- Temporaries: `r0`–`r10` and `r12` (12). `r11` is the zero base, `r13`–`r15` are `sp`, `lr`, `pc`.
- Syntax: GNU assembler (as accepted by CPUlator, ARMv7 mode); comments with `@`.

## 5. Code generation conventions (RISC-V target)

- **All variables and arrays live in data memory** at fixed addresses starting at 0, accessed with
  `x0` as base (`lw x5, 8(x0)`). Every address fits in the 12-bit immediate because data memory is
  1024 bytes. Consequences: no register allocation needed, and most programs naturally produce
  loads and stores.
- **Alignment:** `int` at multiples of 4, `short` at multiples of 2. The hardware silently ignores the
  low address bits, so misaligned accesses would read wrong data.
- **Array access with a variable index:** compute `index << log2(size)` into a register, then use the
  array base as the immediate offset: `lw rd, base(rIndex)`.
- **Registers:** expression temporaries come from the pool `x5 x6 x7 x10–x31`, are released right
  after use, and the result reuses the left operand's register. More than 25 live values →
  "expression too complex". The constant `0` is `x0`.
- **Immediate forms** whenever the right operand is a constant (`addi andi ori xori slli srai slti`);
  `a - k` is `addi rd, a, -k` because there is no `subi`.
- **Conditions** branch to the end of the `if`/loop when they are **false** (`a < b` → `bge a, b, L`);
  `a > b` and `a <= b` swap the operands (`bge b, a, L` / `blt b, a, L`).
- **Loops** jump back with `beq x0, x0, label` (always taken) so no `jal` is needed.
- **Every program ends with `beq x0, x0, 0`** (jump to itself = halt), same convention as the
  original hardware test program.
- Errors if the program needs more than 1024 bytes of data or more than 256 instructions.
- **Types in the backend:** loads follow the declared type (`int`/`unsigned int` → `lw`, `short` →
  `lh`, `unsigned short` → `lhu`, `char` → `lb`, `unsigned char` → `lbu`); stores follow the size only
  (`sw`/`sh`/`sb`, the low bits are kept). A variable index is scaled with `slli` by 2 (`int`), 1
  (`short`) or not at all (`char`). When a `Binary` node's `operandType` is `unsigned int`, every
  signed instruction is replaced by its unsigned twin: `slt→sltu`, `slti→sltiu`, `blt→bltu`,
  `bge→bgeu`, `sra→srl`, `srai→srli`. The others (`add`, `sub`, `xor`, `beq`, ...) give the same bits
  in two's complement, so they are shared.

## 6. Instruction set (33 instructions)

`aluControl` and `branchInvert` come from the hardware control unit (`control_04`).
`funct7: —` means "don't care": those bits belong to the immediate.

| Name | Type | Opcode | funct3 | funct7 | aluControl | branchInvert |
|---|---|---|---|---|---|---|
| add  | R | 0110011 | 000 | 0000000 | 0000 ADD  | |
| sub  | R | 0110011 | 000 | 0100000 | 0001 SUB  | |
| sll  | R | 0110011 | 001 | 0000000 | 0111 SLL  | |
| slt  | R | 0110011 | 010 | 0000000 | 0101 SLT  | |
| sltu | R | 0110011 | 011 | 0000000 | 0110 SLTU | |
| xor  | R | 0110011 | 100 | 0000000 | 0100 XOR  | |
| srl  | R | 0110011 | 101 | 0000000 | 1000 SRL  | |
| sra  | R | 0110011 | 101 | 0100000 | 1001 SRA  | |
| or   | R | 0110011 | 110 | 0000000 | 0011 OR   | |
| and  | R | 0110011 | 111 | 0000000 | 0010 AND  | |
| addi  | I | 0010011 | 000 | —       | 0000 ADD  | |
| slli  | I | 0010011 | 001 | 0000000 | 0111 SLL  | |
| slti  | I | 0010011 | 010 | —       | 0101 SLT  | |
| sltiu | I | 0010011 | 011 | —       | 0110 SLTU | |
| xori  | I | 0010011 | 100 | —       | 0100 XOR  | |
| srli  | I | 0010011 | 101 | 0000000 | 1000 SRL  | |
| srai  | I | 0010011 | 101 | 0100000 | 1001 SRA  | |
| ori   | I | 0010011 | 110 | —       | 0011 OR   | |
| andi  | I | 0010011 | 111 | —       | 0010 AND  | |
| lb  | L | 0000011 | 000 | — | 0000 ADD | |
| lh  | L | 0000011 | 001 | — | 0000 ADD | |
| lw  | L | 0000011 | 010 | — | 0000 ADD | |
| lbu | L | 0000011 | 100 | — | 0000 ADD | |
| lhu | L | 0000011 | 101 | — | 0000 ADD | |
| sb | S | 0100011 | 000 | — | 0000 ADD | |
| sh | S | 0100011 | 001 | — | 0000 ADD | |
| sw | S | 0100011 | 010 | — | 0000 ADD | |
| beq  | B | 1100011 | 000 | — | 1010 SEQ  | 0 |
| bne  | B | 1100011 | 001 | — | 1010 SEQ  | 1 |
| blt  | B | 1100011 | 100 | — | 0101 SLT  | 0 |
| bge  | B | 1100011 | 101 | — | 0101 SLT  | 1 |
| bltu | B | 1100011 | 110 | — | 0110 SLTU | 0 |
| bgeu | B | 1100011 | 111 | — | 0110 SLTU | 1 |

Shift immediates (`slli/srli/srai`) use only 5 bits (shamt 0–31); bits 31–25 act as funct7.

## 7. Hardware reference (Active-HDL design `DIAGRAM_B`)

The web datapath uses descriptive English names. The original VHDL names are kept here so the
correspondence with the hardware project is always visible.

### 7.1 Components

| Original (VHDL) | Name in this project | Function |
|---|---|---|
| `registro_pc` | `PCRegister` | Holds the address of the current instruction |
| `fibona` / `memoria_programa` | `InstructionMemory` | Outputs the instruction at address PC |
| `sumador_pc` | `PCAdder` | Computes the next PC (single adder) |
| `mux_pc` | `PCIncrementMux` | Chooses +4 or the branch offset |
| `extensor_b` | `BranchImmGen` | Builds and sign-extends the B-type offset (bit 0 = 0) |
| `control_04` | `ControlUnit` | Generates control signals |
| `BancoDeRegistros` | `RegisterFile` | Registers x0–x31 |
| `selector_imm` | `ImmSelector` | Chooses the I-type or S-type 12-bit immediate |
| `Extensor_01` | `SignExtender` | Sign-extends 12 → 32 bits |
| `MUX_01` | `ALUSrcMux` | Chooses rs2 or the immediate as ALU input B |
| `ALU_B` | `ALU` | Arithmetic-logic unit |
| `Extraer_Bit` | `ConditionBit` | Takes bit 0 of the ALU result |
| `mux_1bit` + NOT | `BranchInvertMux` | Optionally inverts the condition |
| AND gate | `BranchAnd` | `branchTaken = condition AND branch` |
| `memoria_datos_s` | `DataMemory` | Data memory with byte/halfword stores |
| `extensor_ccarga` | `LoadExtender` | Extracts and extends byte/halfword on loads |
| `MUXL` | `WriteBackMux` | Chooses ALU result or memory data for rd |

### 7.2 Control signals

| Original | Name | Meaning |
|---|---|---|
| `wer` | `regWrite` | Write rd in the register file |
| `wem` | `memWrite` | Write data memory |
| `sel_B` | `aluSrc` | 0 = rs2, 1 = immediate |
| `mem_to_reg` | `memToReg` | 0 = ALU result, 1 = loaded data |
| `imm_rd` | `immSrc` | 0 = I-type immediate (bits 31–20), 1 = S-type (bits 31–25 + 11–7) |
| `operacion` | `aluControl` | Final 4-bit ALU operation (no separate ALU-control unit) |
| `branch` | `branch` | Instruction is a branch |
| `br_neg` | `branchInvert` | Invert the condition bit (`bne`, `bge`, `bgeu`) |

| Type | regWrite | memWrite | aluSrc | memToReg | immSrc | branch | aluControl |
|---|---|---|---|---|---|---|---|
| R | 1 | 0 | 0 | 0 | 0 | 0 | from funct3/funct7 |
| I | 1 | 0 | 1 | 0 | 0 | 0 | from funct3 (+funct7 for shifts) |
| L | 1 | 0 | 1 | 1 | 0 | 0 | ADD |
| S | 0 | 1 | 1 | 0 | 1 | 0 | ADD |
| B | 0 | 0 | 0 | 0 | 0 | 1 | SEQ / SLT / SLTU |

(Values are the actual VHDL outputs; for R, L, B `immSrc` is 0 but unused, for S/B `memToReg` is 0 but unused.)

### 7.3 Wires (buses)

| Original | Name | Original | Name |
|---|---|---|---|
| `BUS3492` | `pc` | `BUS113` | `aluB` |
| `BUS3424` | `pcNext` | `BUS1408` | `aluResult` |
| `BUS1914` | `pcIncrement` | `BUS146` | `memWord` |
| `BUS1748` | `branchOffset` | `BUS159` | `loadData` |
| `BUS72` | `rs1Data` | `BUS137` | `writeBackData` |
| `BUS78` | `rs2Data` | `NET1535` | `condBit` |
| `BUS325` | `imm12` | `NET1574` | `condition` |
| `BUS90` | `immExt` | `NET1715` | `branchTaken` |
| `INST` | `instruction` | `CONST` | constant 4 (`const4`) |

A net that goes to several places is split into one wire per destination in the web diagram, so
only the branch an instruction uses is highlighted:

| Branch | Net | Destination |
|---|---|---|
| `storeData` | `BUS78` (rs2) | `DataMemory` input `di` (`rs2Data` is the branch to `ALUSrcMux`) |
| `memAddress` | `BUS1408` (ALU result) | `DataMemory` and `LoadExtender` address |
| `aluCompare` | `BUS1408` | `ConditionBit` (`aluResult` is the branch to `WriteBackMux`) |

Instruction fields are drawn as wires too: `instControl` (opcode, funct3, funct7 → `ControlUnit`),
`instRs1`, `instRs2`, `instRd` (→ `RegisterFile`), `instImm` (→ `ImmSelector`), `instBranchImm`
(→ `BranchImmGen`), `instStoreSize` (funct3 → `DataMemory`), `instLoadSize` (funct3 → `LoadExtender`).
The list of components and wires lives in `src/datapath/activity.js`.

The web diagram (`src/datapath/svg.js`) keeps exactly these connections but rearranges the blocks
so data flows left to right with few crossings: next-PC logic on top; PC → instruction memory →
registers → ALU → data memory → write back in the middle; control unit and branch decision at the
bottom. Instruction fields leave a vertical instruction bus; a field made of several slices of
`INST` arrives as one input per slice, like the ports of the VHDL entity (`ControlUnit`: opcode,
funct3, funct7; `ImmSelector`: [31:25], [24:20], [11:7]; `BranchImmGen`: [31:25], [11:7]). Every
line ends with an arrow at the block that receives it, input ports are named inside each block,
and control lines leave `ControlUnit` only by its top, right and bottom edges (its left edge only
receives the instruction). Tests check that every piece of every wire starts at its source and
lands on a destination, and that every control line goes from `ControlUnit` to its component.

The highlight is animated as a trace: `src/datapath/flow.js` gives each used part a step, where a
block is ready one step after the last of its inputs arrives (like a combinational circuit).
Inputs stored only at the clock edge (`pcNext`, `writeBackData`, `instRd`, `regWrite`) do not delay
their block, which breaks the two loops of the drawing. So a branch updates the PC last (it waits
for the AND gate), while `add` has PC + 4 ready early. The order still depends only on the
instruction type: it is not an execution. After the trace, small sparks keep moving along the used
lines; a "neon" class switches to a glowing palette, and systems set to reduce motion get no
animation.

### 7.4 ALU operation codes

| Code | Op | Code | Op |
|---|---|---|---|
| 0000 | ADD | 0110 | SLTU |
| 0001 | SUB | 0111 | SLL |
| 0010 | AND | 1000 | SRL |
| 0011 | OR  | 1001 | SRA |
| 0100 | XOR | 1010 | SEQ (1 if A = B; internal, used by `beq`/`bne`) |
| 0101 | SLT | 1111 | invalid (result 0) |

### 7.5 Hardware limits and quirks

| Fact | Source | Consequence |
|---|---|---|
| Instruction memory: 256 words | `MEMORIA_PROGRAMA.vhd` | Max 256 instructions per program |
| Data memory: 256 words = 1024 bytes, uses `addr(9 downto 2)` | `MEMORIAA_S.vhd` | Max 1024 bytes of variables |
| Misaligned accesses ignore low address bits | `MEMORIAA_S.vhd` | Compiler always aligns |
| Little-endian: `sb` writes the byte selected by `addr(1:0)` (00 → bits 7..0), `sh` the half selected by `addr(1)` | `MEMORIAA_S.vhd` | Same byte order as standard RISC-V; the test simulator uses it |
| Store width comes from `funct3(1:0)`: 00 `sb`, 01 `sh`, 10 `sw` (read-modify-write of the word) | `MEMORIAA_S.vhd` | `DataMemory` receives `funct3` |
| Reads are asynchronous and return the whole word; `LoadExtender` picks the byte/half and extends it | `MEMORIAA_S.vhd` | Loads are combinational in the single-cycle view |
| Data memory starts with every word at zero (the old test value at address 24 was removed) | `MEMORIAA_S.vhd` | A variable without initializer reads 0. This is a guarantee of this hardware, not of standard C |
| x0 always reads 0, writes ignored | `BancoDeRegistros.vhd` | Standard RISC-V behavior |
| `CONST` input = 4 | `MUX_PC.vhd` comment | `PC_INCREMENT = 4` |
| Halt convention: `beq x0, x0, 0` | test program | Compiler ends every program with it |

The hardware test program in `MEMORIA_PROGRAMA.vhd` (21 instructions with real hex encodings) is used
as a test vector set for the assembler.

## 8. Repository layout

```
index.html                 entry page (GitHub Pages serves the repo root)
src/
  shared/instructions.js   the 33-row instruction table
  shared/registers.js      register names (x0–x31 and ABI names)
  shared/hardware.js       hardware limits (section 7.5)
  shared/targets.js        target languages: riscv, mips, arm
  compiler/                (a) lexer.js, parser.js, semantic.js, index.js
  compiler/backends/       (a) riscv.js, mips.js, arm.js (code generation per target)
  assembler/               (b)
  decoder/                 (c) fields.js, segments.js, disassemble.js, index.js
  datapath/                (d) control.js, activity.js, flow.js, svg.js, index.js
  vhdl/                    (f) index.js: the program as a VHDL instruction memory
  simulators/              (g) index.js: the assembly adapted for Venus / CPUlator
  ui/                      (e) main.js orchestrator, styles.css, examples.js, i18n.js (English/Spanish texts)
tests/                     node --test, one file per module (+ end-to-end and coverage)
tests/helpers/rv32i-sim.js tiny RV32I simulator used only by tests (checks results of compiled programs)
tests/helpers/mips-sim.js, arm-sim.js  the same for the MIPS32 and ARM outputs (assembly text)
tests/helpers/pipeline-hazards.js  counts the hazards of a program on a 5-stage pipeline (forwarding,
                           load-use stalls, taken branches); checks the scripts/demo/pipeline-*.c demos
scripts/assemble.js        command-line tool: node scripts/assemble.js <file.s>
scripts/compile.js         command-line tool: node scripts/compile.js <file.c> [--target riscv|mips|arm] [--machine]
scripts/demo/              demo programs (.s for the assembler, .c for the compiler)
scripts/preview/           development pages for the browser (datapath.html: fields, control
                           signals and, from step 6.3, the highlighted diagram of one instruction)
docs/DESIGN.md             this file
docs/img/                  schematic screenshot of the Active-HDL design
```

Technology: vanilla JavaScript ES modules, no framework, no build step, no dependencies,
tests with the built-in `node --test` runner.

## 9. Roadmap

| Dates (2026) | Stage |
|---|---|
| Nov 19–20 | Design and repository |
| Nov 21–26 | Shared instruction table, (b) assembler, (c) decoder |
| Nov 27 – Dec 2 | (a) Compiler phase 1 (`int`) |
| Dec 3–4 | (a) Compiler phase 2 (all types, 33-instruction coverage) |
| Dec 5–6 | (d) Datapath visualization |
| Dec 7 | (e) Web interface, GitHub Pages |
| Dec 8–9 | (a) MIPS32 and ARM backends, target selector; README, final tests |
| Dec 10 | Delivery |
