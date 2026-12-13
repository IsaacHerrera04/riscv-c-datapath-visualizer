// Pipeline 2 - LOAD-USE hazard: one STALL (a bubble), then forwarding.
// Every variable lives in data memory, so c = a + b becomes: lw a, lw b, add.
// The add needs b right away, but a load has its value only after the MEM stage: one cycle
// too late even with forwarding. The hazard unit freezes PC and IF/ID for one cycle and
// sends a bubble (a nop) to EX; then the value is forwarded from MEM/WB.
// Hazards: 2 stalls, plus forwardings EX/MEM and MEM/WB.
// Expected result: a = 5, b = 7, c = 12, d = 7
int main() {
  int a = 5;
  int b = 7;
  int c;
  int d;

  c = a + b;   // lw, lw, add: stall
  d = c - a;   // lw, lw, sub: stall

  return d;
}
