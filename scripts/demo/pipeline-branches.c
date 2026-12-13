// Pipeline 3 - CONTROL hazards: a taken branch FLUSHES the pipeline.
// While a branch is still deciding, the processor keeps fetching the next instructions.
// If the branch is taken, those were the wrong ones: they are flushed (turned into nops).
// Each turn of the loop ends with "beq x0, x0, L0" (always taken), and the loop exits with
// a taken bge: 4 turns = 5 flushes. Every turn also has stalls and forwardings.
// Hazards: 5 taken branches, 8 stalls, forwardings EX/MEM and MEM/WB.
// Expected result: i = 4, n = 8
int main() {
  int i;
  int n = 0;

  for (i = 0; i < 4; i++) {
    n = n + 2;
  }

  return n;
}
