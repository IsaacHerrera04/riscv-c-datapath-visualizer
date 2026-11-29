// Small text helpers of the page. Pure functions (no DOM, no modules), so they have tests.

export const TYPE_NAMES = Object.freeze({
  R: "R · register", I: "I · immediate", L: "L · load", S: "S · store", B: "B · branch",
});

// 0x00502023 → "0x00502023" (8 hex digits, the 32 bits of an instruction)
export function hexWord(word) {
  return "0x" + (word >>> 0).toString(16).toUpperCase().padStart(8, "0");
}

// 28 → "0x01C" (3 digits: the instruction memory has 256 × 4 = 1024 bytes, up to 0x3FC)
export function hexAddress(address) {
  return "0x" + address.toString(16).toUpperCase().padStart(3, "0");
}

// Segment field → color name of the page: imm[11:5], imm[4:0]... share one color, like funct3/funct7.
export function segmentColor(field) {
  if (field.startsWith("imm")) return "imm";
  if (field.startsWith("funct")) return "funct";
  return field;
}

// "loop:  addi x5, x5, 1   # i++" → { label: "loop", text: "addi x5, x5, 1" }
// (the assembler keeps the whole source line; the table shows it without the comment)
export function splitSource(source) {
  const code = source.split("#")[0].trim();
  const match = code.match(/^([A-Za-z_][\w]*)\s*:\s*(.*)$/);
  const [label, text] = match ? [match[1], match[2]] : [null, code];
  return { label, text: text.replace(/\s+/g, " ").replace(/\s*,\s*/g, ", ") };
}

// Character positions of a line (1 = first) in a text, to select it in the editor:
// lineRange("a\nbb\nc", 2) → { start: 2, end: 4 }. Lines past the end give the last line.
export function lineRange(text, line) {
  const lines = text.split("\n");
  const index = Math.min(Math.max(line, 1), lines.length) - 1;
  const start = lines.slice(0, index).reduce((sum, current) => sum + current.length + 1, 0);
  return { start, end: start + lines[index].length };
}
