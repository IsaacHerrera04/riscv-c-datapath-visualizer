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
import { HARDWARE } from "../shared/hardware.js";
import { compile, hasBackend } from "../compiler/index.js";
import { assemble } from "../assembler/index.js";
import { decode, disassemble } from "../decoder/index.js";
import { toVhdl, FILE_NAME } from "../vhdl/index.js";
import { forSimulator } from "../simulators/index.js";
import {
  datapath, DATAPATH_SVG, COMPONENTS, WIRES, CONTROL_SIGNALS, aluControlBits,
} from "../datapath/index.js";
import { EXAMPLES, examplesFor } from "./examples.js";
import { TYPE_NAMES, hexWord, hexAddress, segmentColor, splitSource, lineRange } from "./format.js";
import {
  TEXTS, initialLanguage, ES_EXAMPLE_LABELS, ES_TYPE_NAMES, ES_SIGNAL_MEANINGS,
} from "./i18n.js";

const $ = (id) => document.getElementById(id);

// ---------- language (English / Spanish) ----------

let language = "en";

// t("status.program", 27, 108) → "27 instructions · 108 bytes" in the current language.
// A text with values is a function in i18n.js; a plain text is a string.
function t(key, ...values) {
  const text = TEXTS[language][key];
  return typeof text === "function" ? text(...values) : text;
}

// Texts written by the code (status, empty messages, error lines) remember their key and values,
// so a language change can write them again. A value can be a function: it is read again each time
// (for example the label of an example, which has its own translation).
const liveTexts = new Map(); // element → { key, values }

function setText(element, key, ...values) {
  liveTexts.set(element, { key, values });
  element.textContent = t(key, ...values.map((value) => (typeof value === "function" ? value() : value)));
}

const exampleLabel = ({ id, label }) => (language === "es" ? ES_EXAMPLE_LABELS[id] ?? label : label);
const typeName = (type) => (language === "es" ? ES_TYPE_NAMES : TYPE_NAMES)[type];
const signalMeaning = ({ name, meaning }) => (language === "es" ? ES_SIGNAL_MEANINGS[name] ?? meaning : meaning);
const nextStep = () => t(state.mode === "c" ? "step.compile" : "step.assemble");

// Writes every text of the page in one language: the marked HTML, then what the code wrote.
function applyLanguage(next) {
  language = next;
  document.documentElement.lang = next;
  document.title = t("page.title");
  document.querySelector('meta[name="description"]').content = t("page.description");
  for (const element of document.querySelectorAll("[data-i18n]")) element.textContent = t(element.dataset.i18n);
  for (const element of document.querySelectorAll("[data-i18n-html]")) element.innerHTML = t(element.dataset.i18nHtml);
  for (const element of document.querySelectorAll("[data-i18n-label]")) element.setAttribute("aria-label", t(element.dataset.i18nLabel));
  for (const button of document.querySelectorAll("[data-language]")) {
    button.setAttribute("aria-pressed", String(button.dataset.language === next));
  }

  for (const [element, { key, values }] of liveTexts) {
    if (element.isConnected) setText(element, key, ...values);
    else liveTexts.delete(element); // e.g. an error line that was removed
  }
  fillTargets();
  fillExamples();
  updateButtons();
  if (state.selected >= 0) showSignals(state.rows[state.selected].decoded);
}

for (const button of document.querySelectorAll("[data-language]")) {
  button.addEventListener("click", () => {
    applyLanguage(button.dataset.language);
    try { localStorage.setItem("language", button.dataset.language); } catch { /* private mode: not remembered */ }
  });
}

// What the page remembers. drafts: the text of each mode, so switching C ↔ Assembly loses nothing.
// compiledAsm: assembly of the last successful Compile (null = nothing to assemble yet, or the C
// was edited after compiling). rows: the program in the table; selected: row on the diagram (-1 = none).
// vhdlReady: the VHDL tab holds the program of the editor's current text (false once it is edited).
// simulator: the generated assembly adapted for a web simulator, { text, simulator } (null = none).
const state = {
  mode: "c",
  drafts: { c: "", asm: "" },
  compiledAsm: null,
  vhdlReady: false,
  simulator: null,
  rows: [],
  selected: -1,
};

// ---------- target selector ----------

// Every target is listed; one whose backend does not exist yet is shown but disabled.
// Rebuilt when the language changes, keeping the chosen target.
function fillTargets() {
  const chosen = $("target").value || DEFAULT_TARGET;
  $("target").replaceChildren(...TARGETS.map(({ id, label }) => {
    const ready = hasBackend(id);
    const option = new Option(ready ? label : `${label} — ${t("editor.comingSoon")}`, id);
    option.disabled = !ready;
    return option;
  }));
  $("target").value = chosen;
}

// The assembly on screen belongs to the previous target: compile again for the new one.
$("target").addEventListener("change", () => {
  resetOutput(); // also forgets the compiled assembly, so Assemble is disabled again
  setStatus("status.targetChanged");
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
  resetOutput();

  fillExamples();
  // first visit to a mode: start with its first example; later: give back the draft
  if (example) await loadExample(example);
  else if (state.drafts[mode] === "") await loadExample(examplesFor(mode)[0]);
  else setSource(state.drafts[mode]);
}

// ---------- About: "Try it" ----------

// The example a first-time visitor should start with (the first C example: Sum of an array).
const TRY_IT_EXAMPLE = examplesFor("c")[0];

// Loads that example in C mode and points at ① Compile: the visitor does the steps,
// so each button shows what it adds (a short glow marks where to click).
$("try-it").addEventListener("click", async () => {
  await setMode("c", TRY_IT_EXAMPLE);
  const compile = $("compile");
  compile.scrollIntoView({ behavior: "smooth", block: "center" });
  compile.focus({ preventScroll: true });
  compile.classList.remove("next-step");
  void compile.offsetWidth; // restart the animation if it was already running
  compile.classList.add("next-step");
});

// ---------- examples ----------

// The list of the current mode, in the current language (keeps the selected example).
function fillExamples() {
  const chosen = $("examples").value;
  $("examples").replaceChildren(
    new Option(t("editor.chooseExample"), ""),
    ...examplesFor(state.mode).map((example) => new Option(exampleLabel(example), example.id)),
  );
  $("examples").value = examplesFor(state.mode).some(({ id }) => id === chosen) ? chosen : "";
}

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
    setStatus("status.loaded", () => exampleLabel(example), nextStep);
  } catch (problem) {
    setStatus("status.loadFailed", example.file, problem.message);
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
  setStatus("status.edited", nextStep);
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

// Ctrl + Enter does the next step: Compile if there is nothing compiled yet, then Assemble,
// then Generate VHDL.
document.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    if (state.mode === "c" && state.compiledAsm === null) compileStep();
    else if (state.vhdlReady && $("tab-vhdl").hidden) showVhdl();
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
  showSimulatorButton(forSimulator(compiled.asm, target));
  revealTab("asm");
  // MIPS32 / ARM: compile only, there is no assembler, decoder or datapath for them
  $("riscv-only").hidden = target === DEFAULT_TARGET;
  if (target === DEFAULT_TARGET) {
    state.compiledAsm = compiled.asm;
    setStatus("status.compiled");
  } else {
    const { label } = TARGETS.find(({ id }) => id === target);
    setStatus("status.compileOnly", label);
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
  $("compile").textContent = t("button.compile");
  $("assemble").textContent = t(isC ? "button.assemble" : "button.assembleOnly");
  $("assemble").disabled = isC && state.compiledAsm === null;
  $("generate-vhdl").textContent = t(isC ? "button.vhdl" : "button.vhdlOnly");
  $("generate-vhdl").disabled = !state.vhdlReady; // only for the program of the current text
}

// Step 3: the VHDL file is already built by Assemble (showProgram); this button adds its tab and
// brings the Output card into view (on a narrow screen it sits below the editor).
function showVhdl() {
  if (!state.vhdlReady) return;
  revealTab("vhdl");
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
      setText(link, "errors.line", line);
      link.addEventListener("click", () => selectLine(line));
      item.append(link, ` ${message}`);
    } else if (line !== null) {
      const where = document.createElement("span");
      setText(where, "errors.generatedLine", line);
      item.append(where, ` ${message}`);
    } else {
      item.textContent = message;
    }
    return item;
  }));
  setText($("output-empty"), "empty.errors");
  setStatus("status.errors", errors.length);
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
  setText($("output-empty"), state.mode === "c" ? "empty.c" : "empty.asm");
  if (!keepAssembly) {
    $("asm-output").textContent = "";
    showSimulatorButton(null);
    hideTab("asm");
  }
  // Machine code and VHDL belong to an assembled program: their tabs wait for a new one.
  hideTab("machine");
  hideTab("vhdl");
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
  state.rows = rows;
  $("program-rows").replaceChildren(...rows.map(rowElement));
  $("program-wrap").hidden = false;
  revealTab("machine");
  // The VHDL is built now, but its tab appears only with ③ Generate VHDL.
  $("vhdl-output").textContent = toVhdl(rows, { source: cSource }); // rows carry word, label, text
  state.vhdlReady = true;
  $("generate-vhdl").disabled = false;
  setStatus("status.program", rows.length, rows.length * HARDWARE.PC_INCREMENT);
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
  $("segments").replaceChildren(...decoded.segments.map(segmentElement));
  showSignals(decoded);
  highlight(view);
}

// The type badge and the signals table: the parts of the selected instruction that have words.
function showSignals(decoded) {
  const { signals } = datapath(decoded);
  $("instruction-type").textContent = typeName(decoded.type);
  $("signals").replaceChildren(...CONTROL_SIGNALS.map((info) => signalRow(info, signals)));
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

function signalRow(info, signals) {
  const { name, vhdlName } = info;
  const row = document.createElement("tr");
  row.innerHTML = `<td class="signal mono"></td><td class="vhdl mono"></td>
    <td><span class="value mono"></span></td><td class="meaning"></td>`;
  row.querySelector(".signal").textContent = name;
  row.querySelector(".vhdl").textContent = vhdlName;
  row.querySelector(".meaning").textContent = signalMeaning(info);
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

// Tabs in the order the steps add them. Before ① Compile there is no tab, only a short message.
const TABS = ["asm", "machine", "vhdl"];

// Shows one tab's panel (name = null: no panel, the empty message instead).
function showTab(name) {
  for (const tab of TABS) {
    $(`tab-${tab}`).setAttribute("aria-selected", String(tab === name));
    $(`panel-${tab}`).hidden = tab !== name;
  }
  $("output-empty").hidden = name !== null;
}

// A step produced this tab's content: the tab appears and opens.
function revealTab(name) {
  $(`tab-${name}`).hidden = false;
  showTab(name);
}

// The content is gone: the tab disappears. If it was open, the last tab still visible opens.
function hideTab(name) {
  const wasOpen = !$(`panel-${name}`).hidden;
  $(`tab-${name}`).hidden = true;
  if (wasOpen) showTab(TABS.findLast((tab) => !$(`tab-${tab}`).hidden) ?? null);
}

function setStatus(key, ...values) {
  setText($("status"), key, ...values);
}

// ---------- VHDL: copy or download the instruction memory ----------

$("copy-vhdl").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText($("vhdl-output").textContent);
    setStatus("status.copied");
  } catch {
    // The clipboard needs https or localhost; otherwise the text can still be selected by hand.
    setStatus("status.copyFailed");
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
  setStatus("status.downloaded", FILE_NAME);
});

// ---------- open the generated assembly in a web simulator ----------

// Which help text explains each simulator's steps.
const SIMULATOR_HELP = new Map([["Venus", "simulator.help.venus"], ["CPUlator", "simulator.help.cpulator"]]);

// adapted: the result of forSimulator (null hides the button and its help).
function showSimulatorButton(adapted) {
  state.simulator = adapted;
  $("simulator-actions").hidden = adapted === null;
  $("simulator-help").hidden = true;
  if (adapted !== null) setText($("open-simulator-label"), "simulator.open", adapted.simulator.name);
}

// COPY FIRST, then open: the clipboard only accepts text while this page has the focus, and the new
// tab takes it away (writing after window.open fails with "Document is not focused").
// The click still counts as the user's action for window.open a moment later (after the await).
$("open-simulator").addEventListener("click", async () => {
  if (state.simulator === null) return;
  const { text, simulator } = state.simulator;
  const copied = await copyText(text);
  window.open(simulator.url, "_blank", "noopener");
  if (!copied) return setStatus("status.simulatorCopyFailed", simulator.name);
  const base = `0x${simulator.dataBase.toString(16).toUpperCase()}`;
  setText($("simulator-help"), SIMULATOR_HELP.get(simulator.name), base, simulator.resultRegister);
  $("simulator-help").hidden = false;
});

// true if the text reached the clipboard. Plan B when the modern API is refused: the old way,
// a hidden <textarea> selected and copied with document.execCommand("copy").
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = Object.assign(document.createElement("textarea"), { value: text });
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.append(area);
    area.select();
    const copied = document.execCommand("copy");
    area.remove();
    return copied;
  }
}

// ---------- start ----------

// Links can open a mode, an example, a target and a row:
//   ?mode=asm     ?example=errors-c     ?example=all-instructions&row=29   (row 0 = first)
//   ?example=max-of-array&target=mips&steps=1   (only targets that have a backend)
//   ?example=fibonacci&steps=2&tab=vhdl         (open the VHDL of the assembled program)
//   ?example=all-instructions&row=29&neon=1    (diagram in Neon mode)
//   ?lang=es                                    (Spanish; without it: last choice, else the browser's)
const params = new URLSearchParams(location.search);
let saved = null;
try { saved = localStorage.getItem("language"); } catch { /* storage blocked: use the browser's */ }
applyLanguage(initialLanguage({ linked: params.get("lang"), saved, browser: navigator.language }));
const linked = EXAMPLES.find(({ id }) => id === params.get("example")) ?? null;
await setMode(linked?.mode ?? (params.get("mode") === "asm" ? "asm" : "c"), linked);
if (hasBackend(params.get("target"))) $("target").value = params.get("target");
// A link may also do the steps for the visitor: &steps=1 (only Compile), &steps=2 or &row=N (both).
const steps = params.has("row") ? 2 : Number(params.get("steps") ?? 0);
if (steps >= 1 && state.mode === "c") compileStep();
if (steps >= 2) assembleStep();
if (params.has("row")) selectRow(Number(params.get("row")));
if (params.get("tab") === "vhdl") showVhdl();
if (params.has("neon")) {
  $("neon").checked = true;
  svg.classList.add("neon");
}
