// Pipeline 1 - DATA hazards solved by FORWARDING (no stalls).
// The compiler does not pre-compute constants: every operation becomes one instruction,
// and each one needs the result of the instruction right before it (a "domino").
// That result reaches the register file only at WB, too late: the hazard unit forwards it
// from the EX/MEM register straight into the ALU. Without forwarding, a and b are wrong.
// Hazards: 8 forwardings EX/MEM, 0 stalls.
// Expected result: a = 9, b = 3
int main() {
  int a = ((3 + 4) << 1) - 5;   // 7, then 14, then 9
  int b = (3 + 4) - (1 << 2);   // 7 - 4 = 3

  return b;
}
