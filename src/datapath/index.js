// Datapath module: everything the page needs to draw one decoded instruction on the diagram.
//
//   datapath(decode(0x00802423))   // sw x8, 8(x0)
//   → { signals: { regWrite: 0, memWrite: 1, ..., aluOperationName: "ADD" },
//       activeComponents: ["PCRegister", ..., "DataMemory"],
//       activeWires: ["pc", ..., "memAddress"], conditionalWires: [],
//       activeControls: ["memWrite", "aluSrc", "immSrc", "aluControl"],
//       steps: { components: {...}, wires: {...}, controls: {...}, total: 7 },
//       labels: { rs1: "rs1 x0", rs2: "rs2 x8", rd: "", imm: "imm 8", ..., memWrite: "memWrite 1" } }
//
// Returns { error } if the word is not one of the 33 instructions (like decode).
// Static view: nothing is executed, so no register or memory values appear.

import { controlSignals, aluControlBits, CONTROL_SIGNALS } from "./control.js";
import { activePaths, COMPONENTS, WIRES } from "./activity.js";
import { flowSteps } from "./flow.js";

// What the page needs to draw (it never imports the files above directly).
export { DATAPATH_SVG } from "./svg.js";
export { COMPONENTS, WIRES, CONTROL_SIGNALS, aluControlBits };

export function datapath(decoded) {
  const signals = controlSignals(decoded);
  const paths = activePaths(decoded);
  if (!signals || !paths) return { error: "Not one of the 33 supported instructions" };

  return Object.freeze({
    signals,
    activeComponents: paths.components,
    activeWires: paths.wires,
    conditionalWires: paths.conditionalWires,
    activeControls: activeControlsOf(signals),
    steps: flowSteps(paths),
    labels: labelsOf(decoded, signals),
  });
}

// A control line is highlighted when it carries a 1. aluControl always carries an operation code,
// so it is always highlighted (even ADD = 0000).
function activeControlsOf(signals) {
  return Object.freeze(CONTROL_SIGNALS
    .map((signal) => signal.name)
    .filter((name) => name === "aluControl" || signals[name] === 1));
}

// The texts written next to the diagram (one per label-<name> slot of the SVG); "" = nothing to show.
function labelsOf(decoded, signals) {
  const register = (field, number) => (number === null ? "" : `${field} x${number}`);
  const isBranch = decoded.type === "B";
  const labels = {
    rs1: register("rs1", decoded.rs1),
    rs2: register("rs2", decoded.rs2),
    rd: register("rd", decoded.rd),
    imm: decoded.imm !== null && !isBranch ? `imm ${decoded.imm}` : "", // into ImmSelector
    branchImm: isBranch ? String(decoded.imm) : "", // into BranchImmGen
    aluOperation: signals.aluOperationName,
  };
  for (const { name } of CONTROL_SIGNALS) {
    const value = name === "aluControl" ? aluControlBits(signals.aluControl) : signals[name];
    labels[name] = `${name} ${value}`;
  }
  return Object.freeze(labels);
}
