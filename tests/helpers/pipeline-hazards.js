// Hazard counter for a classic 5-stage pipeline (IF ID EX MEM WB), used ONLY by tests and by
// scripts/hazards.js (never by the page). It does not simulate the pipeline's hardware: it reads the
// order in which a program really executes (the trace of rv32i-sim) and finds where a pipelined
// processor with a hazard unit has to step in.
//
//   const report = analyzeHazards(words);
//   // → { executed, forwardExMem, forwardMemWb, loadUseStalls, takenBranches, events: [...] }
//
// Model (the textbook design, Patterson & Hennessy):
//   - forwardExMem:  an instruction needs a register written by the instruction RIGHT BEFORE it
//                    (the value is still in the EX/MEM register) → forwarded, no stall.
//   - forwardMemWb:  the writer is TWO instructions before (value in MEM/WB) → forwarded, no stall.
//   - loadUseStalls: the writer right before is a LOAD: its value only exists after MEM, one cycle
//                    too late even with forwarding → the hazard unit inserts one bubble (stall),
//                    then forwards from MEM/WB.
//   - takenBranches: each taken branch flushes the instructions fetched behind it (how many depends
//                    on the stage where the processor resolves branches: 2 if it is EX).
// A writer three or more instructions before needs nothing: the register file writes in the first
// half of the cycle and reads in the second half. x0 is never a dependency (it is always 0).

import { decode } from "../../src/decoder/index.js";
import { HARDWARE } from "../../src/shared/hardware.js";
import { run } from "./rv32i-sim.js";

const FLUSHED_BY_TAKEN_BRANCH = 2; // assumption of the model: branches are resolved in EX
const BUBBLE = null;

export function analyzeHazards(words) {
  const program = words.map((word) => decode(word));
  const trace = [];
  run(words, { trace });

  const report = { executed: trace.length, forwardExMem: 0, forwardMemWb: 0, loadUseStalls: 0, takenBranches: 0, events: [] };
  const pipeline = []; // what entered the pipeline, in order: instructions and bubbles

  trace.forEach((pc, step) => {
    const instruction = program[pc / HARDWARE.PC_INCREMENT];
    const registers = sources(instruction);

    // 1. Load-use: the instruction right before is a load of a register we read → one bubble.
    //    It goes in FIRST: after it, the load is two places ahead and MEM/WB can forward it.
    const loadBefore = pipeline.at(-1) ?? BUBBLE;
    const stalled = registers.filter((register) => writes(loadBefore, register) && loadBefore.instruction.type === "L");
    if (stalled.length > 0) {
      report.loadUseStalls++;
      report.events.push({ step, pc, kind: "load-use stall", register: stalled[0] });
      pipeline.push(BUBBLE);
    }

    // 2. Forwarding: which earlier instruction still holds each register we read?
    const previous = pipeline.at(-1) ?? BUBBLE;       // in EX/MEM when this one is in EX
    const beforePrevious = pipeline.at(-2) ?? BUBBLE; // in MEM/WB
    for (const register of registers) {
      if (writes(previous, register)) {
        report.forwardExMem++;
        report.events.push({ step, pc, kind: "forward EX/MEM", register });
      } else if (writes(beforePrevious, register)) {
        report.forwardMemWb++;
        report.events.push({ step, pc, kind: "forward MEM/WB", register });
      }
    }
    pipeline.push({ pc, instruction });

    const next = trace[step + 1];
    if (instruction.type === "B" && next !== undefined && next !== pc + HARDWARE.PC_INCREMENT) {
      report.takenBranches++;
      report.events.push({ step, pc, kind: "taken branch (flush)", register: null });
      for (let i = 0; i < FLUSHED_BY_TAKEN_BRANCH; i++) pipeline.push(BUBBLE);
    }
  });
  return report;
}

// Registers an instruction reads (x0 never creates a dependency).
function sources({ rs1, rs2 }) {
  return [...new Set([rs1, rs2])].filter((register) => register !== null && register !== 0);
}

function writes(entry, register) {
  return entry !== BUBBLE && entry.instruction.rd === register;
}
