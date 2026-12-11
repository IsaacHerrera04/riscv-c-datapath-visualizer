// The page: the only file that connects the modules, always in this order:
//
//   C mode:         [Compile] compile  →  [Assemble] assemble → decode (each word) → datapath (row)
//   Assembly mode:                        [Assemble] assemble → decode (each word) → datapath (row)
//
// Nothing runs by itself: each step waits for its button, so every stage of the pipeline is seen.
//
// Each module is a pure function; this file only passes data from one to the next and paints the
// result. A phase that reports errors stops the chain (later phases would only add false errors).

import { TARGETS, DEFAULT_TARGET } from "../shared/targets.js";
import { compile, hasBackend } from "../compiler/index.js";
import { assemble } from "../assembler/index.js";
import { decode, disassemble } from "../decoder/index.js";
import { toVhdl, FILE_NAME } from "../vhdl/index.js";
import {
  datapath, DATAPATH_SVG, COMPONENTS, WIRES, CONTROL_SIGNALS, aluControlBits,
} from "../datapath/index.js";
import { EXAMPLES, examplesFor } from "./examples.js";
import { TYPE_NAMES, hexWord, hexAddress, segmentColor, splitSource, lineRange } from "./format.js";

const $ = (id) => document.getElementById(id);

// What the page remembers. drafts: the text of each mode, so switching C ↔ Assembly loses nothing.
// compiledAsm: assembly of the last successful Compile (null = nothing to assemble yet, or the C
// was edited after compiling). rows: the program in the table; selected: row on the diagram (-1 = none).
// vhdlReady: the VHDL tab holds the program of the editor's current text (false once it is edited).
const state = {
  mode: "c",
  drafts: { c: "", asm: "" },
  compiledAsm: null,
  vhdlReady: false,
  rows: [],
  selected: -1,
};

// ---------- target selector ----------

// Every target is listed; one whose backend does not exist yet is shown but disabled.
for (const { id, label } of TARGETS) {
  const ready = hasBackend(id);
  const option = new Option(ready ? label : `${label} — coming soon`, id);
  option.disabled = !ready;
  $("target").append(option);
}
$("target").value = DEFAULT_TARGET;

// The assembly on screen belongs to the previous target: compile again for the new one.
$("target").addEventListener("change", () => {
  resetOutput(); // also forgets the compiled assembly, so Assemble is disabled again
  setStatus("Target changed: press Compile");
});

// ---------- C / Assembly switch ----------

for (const button of document.querySelectorAll("[data-mode]")) {
  button.addEventListener("click", () => setMode(button.dataset.mode));
}

// example: load this one instead of the draft (used by the ?example= link).
async function setMode(mode, example = null) {
  state.drafts[state.mode] = $("source").value; // keep what was written in the other mode
  state.mode = mode;
  for (const button of document.querySelectorAll("[data-mode]")) {
    button.setAttribute("aria-pressed", String(button.dataset.mode === mode));
  }
  $("target-field").hidden = mode !== "c"; // assembly is already RISC-V
  $("tab-asm").hidden = mode !== "c"; // only C produces a generated assembly
  if (mode !== "c") showTab("machine");
  resetOutput();

  $("examples").replaceChildren(
    new Option("Choose an example…", ""),
    ...examplesFor(mode).map(({ id, label }) => new Option(label, id)),
  );
  // first visit to a mode: start with its first example; later: give back the draft
  if (example) await loadExample(example);
  else if (state.drafts[mode] === "") await loadExample(examplesFor(mode)[0]);
  else setSource(state.drafts[mode]);
}

// ---------- examples ----------

$("examples").addEventListener("change", () => {
  const example = examplesFor(state.mode).find(({ id }) => id === $("examples").value);
  if (example) loadExample(example);
});

// The example files live in scripts/demo/; fetch() downloads them from the same site.
async function loadExample(example) {
  try {
    const response = await fetch(example.file);
    if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
    setSource(await response.text());
    $("examples").value = example.id;
    resetOutput();
    setStatus(`Loaded “${example.label}”: press ${state.mode === "c" ? "Compile" : "Assemble"}`);
  } catch (problem) {
    setStatus(`Could not load ${example.file} (${problem.message}). Open the page through a web server.`);
  }
}

// ---------- editor: text and line numbers ----------

function setSource(text) {
  $("source").value = text;
  $("source").scrollTop = 0;
  updateGutter();
}

// One number per line; rebuilt only when the number of lines changes.
let lineCount = 0;
function updateGutter() {
  const lines = $("source").value.split("\n").length;
  if (lines !== lineCount) {
    lineCount = lines;
    $("gutter").textContent = Array.from({ length: lines }, (_, i) => i + 1).join("\n");
  }
  $("gutter").scrollTop = $("source").scrollTop;
}

$("source").addEventListener("input", () => {
  updateGutter();
  state.vhdlReady = false; // the assembled program no longer matches the editor
  if (state.mode === "c" && state.compiledAsm !== null) {
    state.compiledAsm = null; // the assembly no longer matches the C: compile again first
  }
  updateButtons();
  setStatus(`Edited: press ${state.mode === "c" ? "Compile" : "Assemble"} again`);
});
$("source").addEventListener("scroll", () => { $("gutter").scrollTop = $("source").scrollTop; });

// Tab inserts spaces instead of leaving the editor.
$("source").addEventListener("keydown", (event) => {
  if (event.key === "Tab" && !event.shiftKey) {
    event.preventDefault();
    $("source").setRangeText("    ", $("source").selectionStart, $("source").selectionEnd, "end");
    updateGutter();
  }
});

// ---------- the two steps: Compile (C → assembly) and Assemble (assembly → machine code) ----------

$("compile").addEventListener("click", compileStep);
$("assemble").addEventListener("click", assembleStep);
$("generate-vhdl").addEventListener("click", showVhdl);

// Ctrl + Enter does the next step: Compile if there is nothing compiled yet, otherwise Assemble.
document.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    if (state.mode === "c" && state.compiledAsm === null) compileStep();
    else assembleStep();
  }
});

// Step 1 (C mode): C → assembly text, shown in the "Generated assembly" tab.
function compileStep() {
  const target = $("target").value;
  const compiled = compile($("source").value, target);
  state.compiledAsm = null;
  if (compiled.errors.length > 0) {
    updateButtons();
    return showErrors(compiled.errors, "editor");
  }

  clearOutput();
  $("asm-output").textContent = compiled.asm;
  showTab("asm");
  if (target === DEFAULT_TARGET) {
    state.compiledAsm = compiled.asm;
    $("program-empty").textContent = "Press Assemble to turn this assembly into machine code.";
    setStatus("Compiled ✓ next: Assemble");
  } else {
    // MIPS32 / ARM: compile only, there is no assembler, decoder or datapath for them
    $("program-empty").textContent = "Machine code and datapath exist only for RISC-V.";
    const { label } = TARGETS.find(({ id }) => id === target);
    setStatus(`${label} assembly generated (compile only)`);
  }
  updateButtons();
}

// Step 2: assembly → machine code, decoded word by word; the first instruction goes to the diagram.
function assembleStep() {
  const fromC = state.mode === "c";
  const text = fromC ? state.compiledAsm : $("source").value;
  if (text === null) return; // C mode: compile first

  const assembled = assemble(text);
  if (assembled.errors.length > 0) {
    // from C, the lines belong to the generated assembly, not to the editor
    return showErrors(assembled.errors, fromC ? "generated" : "editor");
  }

  // One row per instruction: what the assembler produced + what the decoder reads back.
  const rows = assembled.program.map((entry) => ({
    ...entry,
    ...splitSource(entry.source), // label, text
    decoded: decode(entry.word),
  }));
  // From C, the editor still holds the compiled program (any edit clears compiledAsm): it goes
  // into the VHDL file as a comment. In assembly mode the ROM comments already show the source.
  showProgram(rows, fromC ? $("source").value : null);
}

// Compile only exists in C mode; Assemble waits for a fresh Compile there.
function updateButtons() {
  const isC = state.mode === "c";
  $("compile").hidden = !isC;
  $("assemble").textContent = isC ? "② Assemble" : "Assemble";
  $("assemble").disabled = isC && state.compiledAsm === null;
  $("generate-vhdl").textContent = isC ? "③ Generate VHDL" : "Generate VHDL";
  $("generate-vhdl").disabled = !state.vhdlReady; // only for the program of the current text
}

// Step 3: the VHDL file is already built by Assemble (showProgram); this button opens its tab and
// brings the Output card into view (on a narrow screen it sits below the editor).
function showVhdl() {
  if (!state.vhdlReady) return;
  showTab("vhdl");
  $("tab-vhdl").scrollIntoView({ behavior: "smooth", block: "nearest" });
}

// New text in the editor (example, mode switch): nothing has been compiled for it yet.
function resetOutput() {
  state.compiledAsm = null;
  clearOutput();
  updateButtons();
}

// ---------- errors ----------

// origin "editor": the line numbers point into the editor, so each one selects its line.
function showErrors(errors, origin) {
  clearOutput({ keepAssembly: origin === "generated" }); // the generated assembly stays visible
  $("errors").hidden = false;
  $("error-list").replaceChildren(...errors.map(({ line, message }) => {
    const item = document.createElement("li");
    if (line !== null && origin === "editor") {
      const link = document.createElement("button");
      link.type = "button";
      link.className = "line-link";
      link.textContent = `Line ${line}`;
      link.addEventListener("click", () => selectLine(line));
      item.append(link, ` ${message}`);
    } else if (line !== null) {
      item.textContent = `Generated assembly, line ${line}: ${message}`;
    } else {
      item.textContent = message;
    }
    return item;
  }));
  $("program-empty").textContent = "Fix the errors to continue.";
  setStatus(`${errors.length} error${errors.length === 1 ? "" : "s"}`);
}

// Select a line of the editor and scroll to it.
function selectLine(line) {
  const editor = $("source");
  const { start, end } = lineRange(editor.value, line);
  editor.focus();
  editor.setSelectionRange(start, end);
  const lineHeight = parseFloat(getComputedStyle(editor).lineHeight);
  editor.scrollTop = Math.max(0, (line - 4) * lineHeight);
}

function clearOutput({ keepAssembly = false } = {}) {
  state.rows = [];
  state.selected = -1;
  $("errors").hidden = true;
  $("program-rows").replaceChildren();
  $("program-wrap").hidden = true;
  $("program-empty").hidden = false;
  $("program-empty").textContent = state.mode === "c"
    ? "Press Compile, then Assemble, to see each instruction as its 32 bits."
    : "Press Assemble to see each instruction as its 32 bits.";
  if (!keepAssembly) $("asm-output").textContent = "";
  // The VHDL belongs to an assembled program: hide it until there is a new one.
  if (!$("panel-vhdl").hidden) showTab("machine");
  $("tab-vhdl").hidden = true;
  $("vhdl-output").textContent = "";
  state.vhdlReady = false;
  $("generate-vhdl").disabled = true;
  $("instruction-view").hidden = true;
  $("instruction-empty").hidden = false;
  updateNavigation();
}

// ---------- program table ----------

function showProgram(rows, cSource) {
  clearOutput({ keepAssembly: true });
  showTab("machine");
  state.rows = rows;
  $("program-rows").replaceChildren(...rows.map(rowElement));
  $("program-empty").hidden = true;
  $("program-wrap").hidden = false;
  $("vhdl-output").textContent = toVhdl(rows, { source: cSource }); // rows carry word, label, text
  $("tab-vhdl").hidden = false;
  state.vhdlReady = true;
  $("generate-vhdl").disabled = false;
  setStatus(`${rows.length} instructions · ${rows.length * 4} bytes`);
  selectRow(0);
}

function rowElement({ address, label, text, word, decoded }, index) {
  const row = document.createElement("tr");
  row.dataset.index = index;
  row.innerHTML = `<td class="mono address"></td><td class="mono assembly"></td>
    <td class="mono hex"></td><td class="mono binary"></td><td><span class="badge"></span></td>`;
  row.querySelector(".address").textContent = hexAddress(address);
  const assembly = row.querySelector(".assembly");
  if (label) assembly.append(Object.assign(document.createElement("span"), { className: "label", textContent: `${label}:` }));
  assembly.append(text);
  row.querySelector(".hex").textContent = hexWord(word);
  row.querySelector(".binary").append(...decoded.segments.map(({ field, bits }) => {
    const span = document.createElement("span");
    span.textContent = bits;
    span.title = field;
    span.style.setProperty("--seg", `var(--${segmentColor(field)})`);
    return span;
  }));
  row.querySelector(".badge").textContent = decoded.type;
  return row;
}

// One listener for the whole table: the click tells which row was hit.
$("program-rows").addEventListener("click", (event) => {
  const row = event.target.closest("tr");
  if (row) selectRow(Number(row.dataset.index));
});

// ↑ / ↓ move between instructions (not while typing in the editor or a list).
document.addEventListener("keydown", (event) => {
  if (!["ArrowUp", "ArrowDown"].includes(event.key) || state.rows.length === 0) return;
  if (event.target.closest("textarea, select, input")) return;
  event.preventDefault();
  selectRow(state.selected + (event.key === "ArrowDown" ? 1 : -1));
});
$("previous").addEventListener("click", () => selectRow(state.selected - 1));
$("next").addEventListener("click", () => selectRow(state.selected + 1));

function updateNavigation() {
  $("previous").disabled = state.selected <= 0;
  $("next").disabled = state.selected < 0 || state.selected >= state.rows.length - 1;
}

// ---------- the selected instruction ----------

$("diagram").innerHTML = DATAPATH_SVG; // inserted once; each instruction only changes classes and texts
const svg = $("diagram").querySelector("svg");

function selectRow(index) {
  if (index < 0 || index >= state.rows.length) return;
  state.selected = index;
  for (const row of $("program-rows").children) {
    row.setAttribute("aria-selected", String(Number(row.dataset.index) === index));
  }
  $("program-rows").children[index].scrollIntoView({ block: "nearest" });
  updateNavigation();

  const { label, text, word, decoded } = state.rows[index];
  const view = datapath(decoded);
  $("instruction-empty").hidden = true;
  $("instruction-view").hidden = false;

  $("instruction-asm").textContent = label ? `${label}: ${text}` : text;
  const canonical = disassemble(decoded); // e.g. the label of a branch as a number
  $("instruction-canonical").textContent = canonical === text ? "" : `= ${canonical}`;
  $("instruction-hex").textContent = hexWord(word);
  $("instruction-type").textContent = TYPE_NAMES[decoded.type];
  $("segments").replaceChildren(...decoded.segments.map(segmentElement));
  $("signals").replaceChildren(...CONTROL_SIGNALS.map((info) => signalRow(info, view.signals)));
  highlight(view);
}

function segmentElement({ field, bits, value }) {
  const element = document.createElement("div");
  element.className = "segment";
  element.style.setProperty("--seg", `var(--${segmentColor(field)})`);
  element.innerHTML = `<div class="field"></div><div class="bits"></div><div class="value"></div>`;
  element.querySelector(".field").textContent = field;
  element.querySelector(".bits").textContent = bits;
  element.querySelector(".value").textContent = value;
  return element;
}

function signalRow({ name, vhdlName, meaning }, signals) {
  const row = document.createElement("tr");
  row.innerHTML = `<td class="signal mono"></td><td class="vhdl mono"></td>
    <td><span class="value mono"></span></td><td class="meaning"></td>`;
  row.querySelector(".signal").textContent = name;
  row.querySelector(".vhdl").textContent = vhdlName;
  row.querySelector(".meaning").textContent = meaning;
  const value = row.querySelector(".value");
  const isAlu = name === "aluControl";
  value.textContent = isAlu ? `${aluControlBits(signals.aluControl)} ${signals.aluOperationName}` : signals[name];
  value.classList.toggle("on", isAlu || signals[name] === 1);
  return row;
}

// ---------- the diagram ----------

// The page only paints what datapath() computed: a class and a step on each part, texts in the slots.
function highlight(view) {
  const { steps } = view;
  for (const { name } of COMPONENTS) {
    paint(`comp-${name}`, view.activeComponents.includes(name) ? "active" : "inactive", steps.components[name]);
  }
  for (const { name } of WIRES) {
    const wireState = view.activeWires.includes(name) ? "active"
      : view.conditionalWires.includes(name) ? "conditional" : "inactive";
    paint(`wire-${name}`, wireState, steps.wires[name]);
  }
  for (const { name } of CONTROL_SIGNALS) {
    paint(`ctrl-${name}`, view.activeControls.includes(name) ? "active" : "inactive", steps.controls[name]);
  }
  for (const [name, text] of Object.entries(view.labels)) {
    document.getElementById(`label-${name}`).textContent = text;
  }
  play();
}

// Lines drawn later are on top: the used ones go to the end, so a shared stretch (the ALU output
// branches three ways) shows the active color.
function paint(id, look, step) {
  const element = document.getElementById(id);
  element.classList.remove("active", "inactive", "conditional");
  element.classList.add(look);
  element.style.setProperty("--step", step ?? 0); // read by the CSS animation delays
  if (look !== "inactive") element.parentNode.append(element);
}

// Restart the trace: remove "playing", make the browser notice (reading the size recomputes the
// styles), add it again.
function play() {
  svg.classList.remove("playing");
  void svg.getBoundingClientRect();
  svg.classList.add("playing");
}

$("replay").addEventListener("click", play);
$("neon").addEventListener("change", () => svg.classList.toggle("neon", $("neon").checked));

// ---------- output tabs ----------

$("tab-machine").addEventListener("click", () => showTab("machine"));
$("tab-asm").addEventListener("click", () => showTab("asm"));
$("tab-vhdl").addEventListener("click", () => showTab("vhdl"));

function showTab(name) {
  for (const tab of ["machine", "asm", "vhdl"]) {
    $(`tab-${tab}`).setAttribute("aria-selected", String(tab === name));
    $(`panel-${tab}`).hidden = tab !== name;
  }
}

function setStatus(text) {
  $("status").textContent = text;
}

// ---------- VHDL: copy or download the instruction memory ----------

$("copy-vhdl").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText($("vhdl-output").textContent);
    setStatus("VHDL copied ✓ paste it into Active-HDL or ISE");
  } catch {
    // The clipboard needs https or localhost; otherwise the text can still be selected by hand.
    setStatus("Could not copy: select the VHDL text and copy it by hand");
  }
});

// The file is made in the browser: a Blob (bytes in memory) gets a temporary URL, and a link with
// the "download" attribute saves it instead of opening it. No server is involved.
$("download-vhdl").addEventListener("click", () => {
  const file = new Blob([$("vhdl-output").textContent], { type: "text/plain" });
  const link = Object.assign(document.createElement("a"), {
    href: URL.createObjectURL(file),
    download: FILE_NAME,
  });
  link.click();
  // Free the memory a moment later: revoking right away can cancel the download in some browsers.
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  setStatus(`Downloaded ${FILE_NAME}`);
});

// ---------- start ----------

// Links can open a mode, an example, a target and a row:
//   ?mode=asm     ?example=errors-c     ?example=all-instructions&row=29   (row 0 = first)
//   ?example=max-of-array&target=mips&steps=1   (only targets that have a backend)
//   ?example=fibonacci&steps=2&tab=vhdl         (open the VHDL of the assembled program)
//   ?example=all-instructions&row=29&neon=1    (diagram in Neon mode)
const params = new URLSearchParams(location.search);
const linked = EXAMPLES.find(({ id }) => id === params.get("example")) ?? null;
await setMode(linked?.mode ?? (params.get("mode") === "asm" ? "asm" : "c"), linked);
if (hasBackend(params.get("target"))) $("target").value = params.get("target");
// A link may also do the steps for the visitor: &steps=1 (only Compile), &steps=2 or &row=N (both).
const steps = params.has("row") ? 2 : Number(params.get("steps") ?? 0);
if (steps >= 1 && state.mode === "c") compileStep();
if (steps >= 2) assembleStep();
if (params.has("row")) selectRow(Number(params.get("row")));
if (params.get("tab") === "vhdl" && !$("tab-vhdl").hidden) showTab("vhdl");
if (params.has("neon")) {
  $("neon").checked = true;
  svg.classList.add("neon");
}
