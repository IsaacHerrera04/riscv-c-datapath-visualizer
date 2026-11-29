// The page: the only file that connects the modules (compile → assemble → decode → datapath).
//
// Step 7.1 (this version): the editor works — C / Assembly switch, target selector, examples,
// line numbers, output tabs. Step 7.2 adds run(): it calls the modules and fills the panels.

import { TARGETS, DEFAULT_TARGET } from "../shared/targets.js";
import { examplesFor } from "./examples.js";

const $ = (id) => document.getElementById(id);

// What the page remembers. drafts: the text of each mode, so switching C ↔ Assembly loses nothing.
const state = {
  mode: "c",
  drafts: { c: "", asm: "" },
};

// ---------- target selector (RISC-V only until stage 8) ----------

for (const { id, label } of TARGETS) {
  const option = new Option(id === DEFAULT_TARGET ? label : `${label} — coming soon`, id);
  option.disabled = id !== DEFAULT_TARGET;
  $("target").append(option);
}
$("target").value = DEFAULT_TARGET;

// ---------- C / Assembly switch ----------

for (const button of document.querySelectorAll("[data-mode]")) {
  button.addEventListener("click", () => setMode(button.dataset.mode));
}

async function setMode(mode) {
  state.drafts[state.mode] = $("source").value; // keep what was written in the other mode
  state.mode = mode;
  for (const button of document.querySelectorAll("[data-mode]")) {
    button.setAttribute("aria-pressed", String(button.dataset.mode === mode));
  }
  $("target-field").hidden = mode !== "c"; // assembly is already RISC-V
  $("tab-asm").hidden = mode !== "c"; // only C produces a generated assembly
  if (mode !== "c") showTab("machine");
  $("run").textContent = mode === "c" ? "Compile" : "Assemble";

  $("examples").replaceChildren(
    new Option("Choose an example…", ""),
    ...examplesFor(mode).map(({ id, label }) => new Option(label, id)),
  );
  // first visit to a mode: start with its first example; later: give back the draft
  if (state.drafts[mode] === "") await loadExample(examplesFor(mode)[0]);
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
    setStatus(`Loaded “${example.label}”`);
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

$("source").addEventListener("input", updateGutter);
$("source").addEventListener("scroll", () => { $("gutter").scrollTop = $("source").scrollTop; });

// Tab inserts spaces instead of leaving the editor.
$("source").addEventListener("keydown", (event) => {
  if (event.key === "Tab" && !event.shiftKey) {
    event.preventDefault();
    $("source").setRangeText("    ", $("source").selectionStart, $("source").selectionEnd, "end");
    updateGutter();
  }
});

// ---------- run (connected in step 7.2) ----------

$("run").addEventListener("click", run);
document.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    run();
  }
});

function run() {
  setStatus("Compiling arrives in step 7.2.");
}

// ---------- output tabs ----------

$("tab-machine").addEventListener("click", () => showTab("machine"));
$("tab-asm").addEventListener("click", () => showTab("asm"));

function showTab(name) {
  for (const tab of ["machine", "asm"]) {
    $(`tab-${tab}`).setAttribute("aria-selected", String(tab === name));
    $(`panel-${tab}`).hidden = tab !== name;
  }
}

function setStatus(text) {
  $("status").textContent = text;
}

// ---------- start ----------

// ?mode=asm opens the page in assembly mode (handy for sharing a link)
setMode(new URLSearchParams(location.search).get("mode") === "asm" ? "asm" : "c");
