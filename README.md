# RISC-V C Datapath Visualizer

A web page where you write a small C program and watch it go all the way down to the hardware:
C → assembly → machine code → the path each instruction takes inside a single-cycle RISC-V processor.

**Try it here:** https://isaacherrera04.github.io/riscv-c-datapath-visualizer/

![Datapath of lw x5, 20(x0)](docs/img/screenshot.png)

*`lw x5, 20(x0)` going through the processor: the ALU adds the address, Data Memory reads the
word and it is written back to x5. The blue labels are the control signals.*

## Why I made it

This is my final project for the Computer Architecture course (5th semester of Computer Engineering).
In class we designed a single-cycle RV32I processor in VHDL (Active-HDL). I wanted a way to *see*
what that processor does with a real program, instead of only reading waveforms, so I built this
page around the same design: same 33 instructions, same components, same control signals.

## How I built it

I built this project working with an AI coding assistant (Claude Code). I did the design and
direction: the architecture (independent modules connected only by the page), the C subset, how
it maps to our hardware, and the acceptance tests for each stage. The assistant wrote most of the
code; I reviewed every step, ran the tests and checked the results against the real processor and
in simulators. That is how, for example, I found that Venus and CPUlator need the data moved away
from address 0.

## What it does

1. **Compile:** a compiler written for this project turns a small subset of C into RISC-V assembly.
2. **Assemble:** the assembler turns each instruction into its 32-bit machine code.
3. **Decode:** every word is split into its fields (opcode, registers, immediate…).
4. **Datapath:** click an instruction and the diagram highlights the path it follows through the
   processor and the value of every control signal.
5. **③ Generate VHDL:** copy or download the program as a VHDL instruction memory (`instruction_memory.vhd`) and run it
   on the real processor in Active-HDL or ISE.

There is also an **Assembly mode** to skip the compiler and write RISC-V directly, and a **target
selector** that compiles the same C to **MIPS32** or **ARM** (only the assembly text: the machine
code and the datapath are RISC-V only, because that is the hardware we designed).

**Open in a simulator:** after compiling, a button opens the program in a web simulator (RISC-V →
[Venus](https://venus.cs61c.org), MIPS32 and ARM → [CPUlator](https://cpulator.01xz.net)). It copies
an adapted version to the clipboard, so you only paste it with Ctrl+V and run it. The adaptation is
needed because our processor has separate instruction and data memories and keeps the variables
at address 0, while these simulators have a single memory with the code at address 0; the copy
moves the variables away (RISC-V: 0x10000000, MIPS/ARM: 0x1000). Expected results:

| Example | Result | In Venus |
|---|---|---|
| Sum of an array | `sum = 15` | x5 = 15, memory 0x10000018 |
| Fibonacci numbers | `fib[11] = 89` | x5 = 89, memory 0x1000002C |
| Largest element | `max = 42` | x5 = 42, memory 0x1000001C |
| Pipeline 3 (loop `n = n + 2`, 4 times) | `n = 8` | x5 = 8, memory 0x10000004 |

The page is in **English and Spanish** (EN / ES buttons at the top). It also has three examples
made for a **pipelined** processor (forwarding, load-use stall, branch flush), to test its hazard unit.

## What C you can write

```c
int main() {
    int v[5];
    int i;
    int sum = 0;
    for (i = 0; i < 5; i++) {
        v[i] = i + 1;
        sum += v[i];
    }
    return sum;   // 15
}
```

- Types: `int`, `unsigned`, `short`, `char` (and their unsigned versions), arrays.
- `if` / `else`, `while`, `for`, comparisons, `+ - & | ^ << >>`.
- **Not supported:** `*`, `/` and `%` (the processor has no multiply or divide instructions),
  function calls, pointers, floats. `#include` lines are ignored. The page explains every error.

## Run it on your computer

You need Python (to serve the page) and Node.js 20+ (only for the tests). No installs, no build step.

```
python -m http.server 8000      # then open http://localhost:8000
npm test                        # runs all the tests
```

(The page has to be served: browsers do not load JavaScript modules from a `file://` path.)

## How it is built

Plain JavaScript with ES modules: no frameworks and no dependencies.

```
src/compiler/    C → assembly (lexer, parser, semantic analysis + one backend per target)
src/assembler/   assembly → 32-bit machine code
src/decoder/     machine code → instruction fields
src/datapath/    the SVG diagram and which parts each instruction uses
src/vhdl/        the program as a VHDL instruction memory (.vhd)
src/simulators/  the assembly adapted to run in Venus or CPUlator
src/ui/          the page: connects the steps above
tests/           tests for every part (node:test)
```

Each part is a function that takes data and returns data, and only the page connects them. That
made every part easy to test on its own.

To check the compiler, the tests run the generated programs in small simulators (RISC-V, MIPS and
ARM) and verify that the same C program leaves exactly the same values in memory on all three.

## What I learned

- How a compiler works inside: tokens → syntax tree → type checking → code generation.
- How instructions are encoded in bits, and how sign extension can silently break a result.
- That RISC-V, MIPS and ARM solve the same problems in different ways (MIPS has no `blt`, ARM
  compares with flags and has strange immediates).
- JavaScript (I came from Python), and not trusting any code, mine or generated, until the tests
  and a manual check agree.
- How to direct an AI assistant: split the work into small stages with clear inputs and outputs,
  define how each one is tested, and verify every result before moving on.

More details about the design decisions are in [`docs/DESIGN.md`](docs/DESIGN.md).

## License

MIT
