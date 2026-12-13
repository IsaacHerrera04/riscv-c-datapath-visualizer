// Example programs offered by the page, by mode.
//
// The code is NOT copied here: each example points to its file in scripts/demo/, the same files the
// tests and the command-line tools use (one source of truth). The page downloads the file with
// fetch() when the user picks it.
//
// expectErrors: the example exists to show error messages (it must NOT compile or assemble).

export const EXAMPLES = Object.freeze([
  example("sum-array", "c", "Sum of an array", "scripts/demo/sum-array.c"),
  example("fibonacci", "c", "Fibonacci numbers", "scripts/demo/fibonacci.c"),
  example("max-of-array", "c", "Largest element (with negatives)", "scripts/demo/max-of-array.c"),
  example("count-bits", "c", "Count the bits set to 1", "scripts/demo/count-bits.c"),
  example("all-types", "c", "Every C type (uses all 33 instructions)", "scripts/demo/all-types.c"),
  example("pipeline-forwarding", "c", "Pipeline 1: forwarding (data hazards)", "scripts/demo/pipeline-forwarding.c"),
  example("pipeline-load-use", "c", "Pipeline 2: load-use stall", "scripts/demo/pipeline-load-use.c"),
  example("pipeline-branches", "c", "Pipeline 3: branches and flush (control hazards)", "scripts/demo/pipeline-branches.c"),
  example("errors-c", "c", "Errors: what the compiler reports", "scripts/demo/errors.c", true),

  example("all-instructions", "asm", "Each of the 33 instructions", "scripts/demo/all-instructions.s"),
  example("hardware-test", "asm", "Test program of the VHDL design", "scripts/demo/hardware-test.s"),
  example("hardware-test-labels", "asm", "Same test, written with labels", "scripts/demo/hardware-test-labels.s"),
  example("errors-asm", "asm", "Errors: what the assembler reports", "scripts/demo/errors.s", true),
]);

function example(id, mode, label, file, expectErrors = false) {
  return Object.freeze({ id, mode, label, file, expectErrors });
}

// The examples of one mode ("c" or "asm"), in display order.
export function examplesFor(mode) {
  return EXAMPLES.filter((item) => item.mode === mode);
}
