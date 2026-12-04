// C programs shared by the backend tests: each one must leave the SAME data memory on every
// target (RISC-V runs in rv32i-sim.js, MIPS in mips-sim.js, ARM in arm-sim.js).

// Demo files in scripts/demo/ that compile (errors.c is left out on purpose).
export const DEMOS = Object.freeze(["sum-array.c", "fibonacci.c", "max-of-array.c", "count-bits.c", "all-types.c"]);

// Programs aimed at the differences between targets: negative logic constants (MIPS zero-extends),
// constants that ARM cannot encode in one instruction, every condition with registers and constants
// (signed and unsigned), comparisons as values, shifts (including by 0), small types, and halfword
// variables above address 255 (ARM's ldrh/strh offsets are only 8 bits).
export const TRICKY = Object.freeze({
  "negative constants in logic": `int main() {
    int a = -16; int r[6];
    r[0] = a & -4; r[1] = a | -2048; r[2] = a ^ -1; r[3] = 100 & -8; r[4] = a & 2047; r[5] = a ^ 5;
  }`,
  "every condition, signed and unsigned, registers and constants": `int main() {
    int a = -3; int b = 4; unsigned u = -1; unsigned w = 2; int r[16];
    if (a < b) r[0] = 1;   if (a >= b) r[1] = 1;  if (a > b) r[2] = 1;   if (a <= b) r[3] = 1;
    if (a < -5) r[4] = 1;  if (a >= -3) r[5] = 1; if (a > -4) r[6] = 1;  if (a <= -4) r[7] = 1;
    if (u < w) r[8] = 1;   if (u >= w) r[9] = 1;  if (u > w) r[10] = 1;  if (u <= w) r[11] = 1;
    if (u < 5) r[12] = 1;  if (u >= 5) r[13] = 1; if (a == -3) r[14] = 1; if (b != 4) r[15] = 1;
  }`,
  "comparisons as values": `int main() {
    int a = -3; int b = 4; unsigned u = -1; int r[12];
    r[0] = a < b;  r[1] = a > b;  r[2] = a <= -3; r[3] = b >= 5; r[4] = a == -3; r[5] = a != -3;
    r[6] = b == 0; r[7] = b != 0; r[8] = u < 1;   r[9] = a < u;  r[10] = 5 > a;  r[11] = u >= 2047;
  }`,
  "shifts and arithmetic edges": `int main() {
    int a = -16; unsigned u = -1; int s = 3; int r[9];
    r[0] = a >> 2; r[1] = u >> 28; r[2] = a >> s; r[3] = u >> s; r[4] = 1 << 10;
    r[5] = a << s; r[6] = a - -2048; r[7] = a + 2047; r[8] = -a;
  }`,
  "small types and loops": `int main() {
    char c[5]; short s[5]; unsigned char d[5]; int w[5]; int i;
    for (i = 0; i < 5; i++) { c[i] = i - 2; s[i] = i << 8; d[i] = 250 + i; w[i] = c[i] + s[i] + d[i]; }
    while (i > 0) i--;
  }`,
  "constants that ARM cannot encode in one instruction": `int main() {
    int a = 1000; int r[10];
    r[0] = 257; r[1] = -257; r[2] = 2047; r[3] = -2048; r[4] = -1000;
    r[5] = a + 1001; r[6] = a - 2047; r[7] = a & -1000; r[8] = a | 1023; r[9] = a ^ -2048;
    if (a > 999) r[0] = r[0] + 1;  if (a < 1001) r[1] = r[1] + 1;  if (a == -1000) r[2] = 0;
  }`,
  "shifts by 0 and halfword variables above address 255": `int main() {
    int fill[70]; short s; unsigned short h; char c; unsigned char d; short v[8]; int i; unsigned u = -8;
    s = -300; h = 2000 << 5; c = -5; d = 250;   // h = 64000
    for (i = 0; i < 8; i++) v[i] = (i << 0) - (s >> 0);
    s = s + h; c = c + d; u = u >> 0; fill[69] = s + c + v[7] + (u >> 1);
  }`,
});
