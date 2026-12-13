// Texts of the page in English and Spanish. Only the page (src/ui) uses this file.
//
//   TEXTS.es["button.compile"]      → "① Compilar"
//   TEXTS.es["status.loaded"]("Fibonacci", "Compilar")  → a function when the text has values
//
// In index.html an element marked data-i18n="key" gets TEXTS[language][key] as its text;
// data-i18n-html="key" as HTML (only for our own texts that contain <strong>, <code>…);
// data-i18n-label="key" as its aria-label. main.js applies them when the language changes.
//
// What is NOT translated, on purpose: compiler and assembler error messages, the generated
// assembly and VHDL, and the hardware names in the diagram (Register File, ALU…): they are the
// names of the VHDL design. Both dictionaries must have exactly the same keys (tests check it).

export const LANGUAGES = Object.freeze(["en", "es"]);
export const DEFAULT_LANGUAGE = "en";

const EN = {
  "page.title": "RISC-V Datapath Visualizer",
  "page.description": "Compile a subset of C to RISC-V RV32I, see the machine code, and follow each instruction through a single-cycle datapath.",
  "header.tagline": "C <span>→</span> assembly <span>→</span> machine code <span>→</span> single-cycle datapath",
  "header.repo": "View on GitHub",
  "header.language": "Language",

  "about.title": "About this project",
  "about.what.title": "What is this?",
  "about.what.body": `<p>A page that follows a C program all the way down to the hardware. It was built for a
    Computer Architecture course around a <strong>single-cycle RISC-V (RV32I) processor designed in
    VHDL</strong> (Active-HDL): the same 33 instructions, the same components and the same control
    signals.</p>
    <p>The compiler, the assembler and the diagram are written from scratch in JavaScript and run
    entirely in your browser.</p>`,
  "about.how.title": "How to use it",
  "about.how.body": `<li>Write a C program or pick an <strong>Example</strong>.</li>
    <li><strong>① Compile</strong>: the C becomes RISC-V assembly (<em>Generated assembly</em> tab).</li>
    <li><strong>② Assemble</strong>: each instruction becomes its 32-bit machine code.</li>
    <li><strong>Click a row</strong> of the table: the <strong>Datapath</strong> below shows the path that
      instruction takes and the value of every control signal (use ↑ ↓ to move).</li>
    <li><strong>③ Generate VHDL</strong>: copy or download the program as an instruction memory and run it
      on the processor in Active-HDL or ISE.</li>`,
  "about.notes.title": "Good to know",
  "about.notes.body": `<li><strong>Assembly</strong> mode skips the compiler: write RISC-V directly.</li>
    <li>The <strong>Target</strong> selector also compiles to MIPS32 or ARM, as text only: the machine code
      and the diagram exist only for RISC-V.</li>
    <li>Supported C: <code>int</code>, <code>short</code>, <code>char</code> (and unsigned), arrays,
      <code>if</code>, <code>while</code>, <code>for</code>. No <code>*</code>, <code>/</code> or
      <code>%</code>: the processor has no multiply or divide.</li>
    <li>Error messages of the compiler and the assembler are in English.</li>
    <li>The colours of the diagram are explained right above it.</li>`,

  "editor.title": "Program",
  "editor.modes": "Input language",
  "editor.assembly": "Assembly",
  "editor.target": "Target",
  "editor.example": "Example",
  "editor.source": "Source code",
  "editor.chooseExample": "Choose an example…",
  "editor.comingSoon": "coming soon",
  "button.compile": "① Compile",
  "button.assemble": "② Assemble",
  "button.assembleOnly": "Assemble",
  "button.vhdl": "③ Generate VHDL",
  "button.vhdlOnly": "Generate VHDL",
  "editor.hint": "<kbd>Ctrl</kbd> + <kbd>Enter</kbd> = next step",
  "errors.title": "Errors",
  "errors.line": (line) => `Line ${line}`,
  "errors.generatedLine": (line) => `Generated assembly, line ${line}:`,

  "output.title": "Output",
  "output.tabs": "Output views",
  "tab.asm": "Generated assembly",
  "tab.machine": "Machine code",
  "column.address": "Address",
  "column.assembly": "Assembly",
  "column.hex": "Hex",
  "column.binary": "Binary",
  "column.type": "Type",
  "empty.c": "Press Compile, then Assemble, to see each instruction as its 32 bits.",
  "empty.asm": "Press Assemble to see each instruction as its 32 bits.",
  "empty.compiled": "Press Assemble to turn this assembly into machine code.",
  "empty.riscvOnly": "Machine code and datapath exist only for RISC-V.",
  "empty.errors": "Fix the errors to continue.",
  "vhdl.note": "Instruction memory with this program loaded, for Active-HDL or ISE.",
  "vhdl.copy": "Copy",
  "vhdl.download": "Download .vhd",
  "simulator.note": "Run this program in a web simulator (a copy with the data moved away from the code).",
  "simulator.open": (name) => `Open in ${name} ↗`,
  "simulator.ready": "ready to paste",
  "simulator.help.venus": (base, register) =>
    `Copied ✓ In Venus: Editor tab → paste with Ctrl+V → Simulator tab → Run.\n` +
    `Result: the returned value is in ${register}; each variable is at ${base} + its address in the memory map (Memory tab).`,
  "simulator.help.cpulator": (base, register) =>
    `Copied ✓ In CPUlator: paste with Ctrl+V into the Editor → Compile and Load (F5) → Continue (F3).\n` +
    `Result: the returned value is in ${register}; each variable is at ${base} + its address in the memory map (Memory panel).`,

  "datapath.title": "Single-cycle datapath",
  "datapath.note": "one instruction per clock cycle",
  "datapath.previous": "Previous instruction",
  "datapath.next": "Next instruction",
  "datapath.empty": "Select an instruction of the program to follow it through the hardware.",
  "datapath.replay": "▶ Replay",
  "legend.data": "data used ·",
  "legend.branch": "depends on the branch ·",
  "legend.control": "control signal at 1 ·",
  "legend.arrows": "arrows point into the receiving block",
  "signals.title": "Control signals",
  "signals.signal": "Signal",
  "signals.value": "Value",
  "signals.meaning": "Meaning",

  "footer": "Static view of a single-cycle RV32I processor designed in VHDL (Active-HDL) · 33 instructions · 1 KB data memory · 256 instructions",

  "status.targetChanged": "Target changed: press Compile",
  "status.loaded": (label, next) => `Loaded “${label}”: press ${next}`,
  "status.loadFailed": (file, reason) => `Could not load ${file} (${reason}). Open the page through a web server.`,
  "status.edited": (next) => `Edited: press ${next} again`,
  "status.compiled": "Compiled ✓ next: Assemble",
  "status.compileOnly": (label) => `${label} assembly generated (compile only)`,
  "status.errors": (count) => `${count} error${count === 1 ? "" : "s"}`,
  "status.program": (count, bytes) => `${count} instructions · ${bytes} bytes`,
  "status.copied": "VHDL copied ✓ paste it into Active-HDL or ISE",
  "status.copyFailed": "Could not copy: select the VHDL text and copy it by hand",
  "status.downloaded": (file) => `Downloaded ${file}`,
  "status.simulatorCopyFailed": (name) => `Could not copy for ${name}: this page needs https or localhost`,
  "step.compile": "Compile",
  "step.assemble": "Assemble",
};

const ES = {
  "page.title": "Visualizador del datapath RISC-V",
  "page.description": "Compila un subconjunto de C a RISC-V RV32I, ve el código máquina y sigue cada instrucción por un camino de datos monociclo.",
  "header.tagline": "C <span>→</span> ensamblador <span>→</span> código máquina <span>→</span> camino de datos monociclo",
  "header.repo": "Ver en GitHub",
  "header.language": "Idioma",

  "about.title": "Acerca de este proyecto",
  "about.what.title": "¿Qué es esto?",
  "about.what.body": `<p>Una página que sigue un programa en C hasta llegar al hardware. Se hizo para un curso de
    Arquitectura de Computadoras, alrededor de un <strong>procesador RISC-V (RV32I) monociclo diseñado en
    VHDL</strong> (Active-HDL): las mismas 33 instrucciones, los mismos componentes y las mismas señales
    de control.</p>
    <p>El compilador, el ensamblador y el diagrama están escritos desde cero en JavaScript y se ejecutan
    completamente en tu navegador.</p>`,
  "about.how.title": "Cómo se usa",
  "about.how.body": `<li>Escribe un programa en C o elige un <strong>Ejemplo</strong>.</li>
    <li><strong>① Compilar</strong>: el C se convierte en ensamblador RISC-V (pestaña <em>Ensamblador generado</em>).</li>
    <li><strong>② Ensamblar</strong>: cada instrucción se convierte en su código máquina de 32 bits.</li>
    <li><strong>Haz clic en una fila</strong> de la tabla: el <strong>camino de datos</strong> de abajo muestra
      el recorrido de esa instrucción y el valor de cada señal de control (muévete con ↑ ↓).</li>
    <li><strong>③ Generar VHDL</strong>: copia o descarga el programa como memoria de instrucciones y
      ejecútalo en el procesador en Active-HDL o ISE.</li>`,
  "about.notes.title": "Para tener en cuenta",
  "about.notes.body": `<li>El modo <strong>Ensamblador</strong> se salta el compilador: escribe RISC-V directamente.</li>
    <li>El selector de <strong>Arquitectura</strong> también compila a MIPS32 o ARM, solo como texto: el
      código máquina y el diagrama existen solo para RISC-V.</li>
    <li>C soportado: <code>int</code>, <code>short</code>, <code>char</code> (y unsigned), arreglos,
      <code>if</code>, <code>while</code>, <code>for</code>. Sin <code>*</code>, <code>/</code> ni
      <code>%</code>: el procesador no multiplica ni divide.</li>
    <li>Los mensajes de error del compilador y del ensamblador están en inglés.</li>
    <li>Los colores del diagrama se explican justo arriba de él.</li>`,

  "editor.title": "Programa",
  "editor.modes": "Lenguaje de entrada",
  "editor.assembly": "Ensamblador",
  "editor.target": "Arquitectura",
  "editor.example": "Ejemplo",
  "editor.source": "Código fuente",
  "editor.chooseExample": "Elige un ejemplo…",
  "editor.comingSoon": "próximamente",
  "button.compile": "① Compilar",
  "button.assemble": "② Ensamblar",
  "button.assembleOnly": "Ensamblar",
  "button.vhdl": "③ Generar VHDL",
  "button.vhdlOnly": "Generar VHDL",
  "editor.hint": "<kbd>Ctrl</kbd> + <kbd>Enter</kbd> = siguiente paso",
  "errors.title": "Errores",
  "errors.line": (line) => `Línea ${line}`,
  "errors.generatedLine": (line) => `Ensamblador generado, línea ${line}:`,

  "output.title": "Salida",
  "output.tabs": "Vistas de la salida",
  "tab.asm": "Ensamblador generado",
  "tab.machine": "Código máquina",
  "column.address": "Dirección",
  "column.assembly": "Ensamblador",
  "column.hex": "Hex",
  "column.binary": "Binario",
  "column.type": "Tipo",
  "empty.c": "Presiona Compilar y luego Ensamblar para ver cada instrucción como sus 32 bits.",
  "empty.asm": "Presiona Ensamblar para ver cada instrucción como sus 32 bits.",
  "empty.compiled": "Presiona Ensamblar para convertir este ensamblador en código máquina.",
  "empty.riscvOnly": "El código máquina y el camino de datos existen solo para RISC-V.",
  "empty.errors": "Corrige los errores para continuar.",
  "vhdl.note": "Memoria de instrucciones con este programa cargado, para Active-HDL o ISE.",
  "vhdl.copy": "Copiar",
  "vhdl.download": "Descargar .vhd",
  "simulator.note": "Ejecuta este programa en un simulador web (una copia con los datos lejos del código).",
  "simulator.open": (name) => `Abrir en ${name} ↗`,
  "simulator.ready": "listo para pegar",
  "simulator.help.venus": (base, register) =>
    `Copiado ✓ En Venus: pestaña Editor → pega con Ctrl+V → pestaña Simulator → Run.\n` +
    `Resultado: el valor de return queda en ${register}; cada variable está en ${base} + su dirección del mapa de memoria (pestaña Memory).`,
  "simulator.help.cpulator": (base, register) =>
    `Copiado ✓ En CPUlator: pega con Ctrl+V en el Editor → Compile and Load (F5) → Continue (F3).\n` +
    `Resultado: el valor de return queda en ${register}; cada variable está en ${base} + su dirección del mapa de memoria (panel Memory).`,

  "datapath.title": "Camino de datos monociclo",
  "datapath.note": "una instrucción por ciclo de reloj",
  "datapath.previous": "Instrucción anterior",
  "datapath.next": "Instrucción siguiente",
  "datapath.empty": "Selecciona una instrucción del programa para seguirla por el hardware.",
  "datapath.replay": "▶ Repetir",
  "legend.data": "dato usado ·",
  "legend.branch": "depende del salto ·",
  "legend.control": "señal de control en 1 ·",
  "legend.arrows": "las flechas apuntan al bloque que recibe",
  "signals.title": "Señales de control",
  "signals.signal": "Señal",
  "signals.value": "Valor",
  "signals.meaning": "Significado",

  "footer": "Vista estática de un procesador RV32I monociclo diseñado en VHDL (Active-HDL) · 33 instrucciones · 1 KB de memoria de datos · 256 instrucciones",

  "status.targetChanged": "Arquitectura cambiada: presiona Compilar",
  "status.loaded": (label, next) => `Cargado «${label}»: presiona ${next}`,
  "status.loadFailed": (file, reason) => `No se pudo cargar ${file} (${reason}). Abre la página desde un servidor web.`,
  "status.edited": (next) => `Editado: presiona ${next} otra vez`,
  "status.compiled": "Compilado ✓ siguiente: Ensamblar",
  "status.compileOnly": (label) => `Ensamblador ${label} generado (solo compilación)`,
  "status.errors": (count) => `${count} error${count === 1 ? "" : "es"}`,
  "status.program": (count, bytes) => `${count} instrucciones · ${bytes} bytes`,
  "status.copied": "VHDL copiado ✓ pégalo en Active-HDL o ISE",
  "status.copyFailed": "No se pudo copiar: selecciona el texto VHDL y cópialo a mano",
  "status.downloaded": (file) => `Descargado ${file}`,
  "status.simulatorCopyFailed": (name) => `No se pudo copiar para ${name}: la página necesita https o localhost`,
  "step.compile": "Compilar",
  "step.assemble": "Ensamblar",
};

export const TEXTS = Object.freeze({ en: Object.freeze(EN), es: Object.freeze(ES) });

// Spanish names for data that lives in other files in English (examples.js, format.js and the
// datapath's CONTROL_SIGNALS). In English the page uses those files directly.
export const ES_EXAMPLE_LABELS = Object.freeze({
  "sum-array": "Suma de un arreglo",
  "fibonacci": "Números de Fibonacci",
  "max-of-array": "Elemento mayor (con negativos)",
  "count-bits": "Contar los bits en 1",
  "all-types": "Todos los tipos de C (usa las 33 instrucciones)",
  "pipeline-forwarding": "Segmentado 1: adelantamiento (riesgos de datos)",
  "pipeline-load-use": "Segmentado 2: stall por load-use",
  "pipeline-branches": "Segmentado 3: saltos y flush (riesgos de control)",
  "errors-c": "Errores: lo que reporta el compilador",
  "all-instructions": "Cada una de las 33 instrucciones",
  "hardware-test": "Programa de prueba del diseño VHDL",
  "hardware-test-labels": "La misma prueba, escrita con etiquetas",
  "errors-asm": "Errores: lo que reporta el ensamblador",
});

export const ES_TYPE_NAMES = Object.freeze({
  R: "R · registro", I: "I · inmediato", L: "L · carga", S: "S · almacenamiento", B: "B · salto",
});

export const ES_SIGNAL_MEANINGS = Object.freeze({
  regWrite: "Escribe el resultado en el registro rd",
  memWrite: "Escribe en la memoria de datos",
  aluSrc: "Entrada B de la ALU: 0 = rs2, 1 = inmediato",
  memToReg: "Valor para rd: 0 = resultado de la ALU, 1 = dato leído",
  immSrc: "Bits del inmediato: 0 = tipo I (31..20), 1 = tipo S (31..25, 11..7)",
  aluControl: "Operación que hace la ALU (4 bits)",
  branch: "La instrucción es un salto",
  branchInvert: "Invierte el bit de la condición (bne, bge, bgeu)",
});

// The language to start with: the one in the link (?lang=es), else the one chosen last time,
// else the browser's language. Anything unknown → English.
export function initialLanguage({ linked = null, saved = null, browser = "" } = {}) {
  for (const candidate of [linked, saved]) {
    if (LANGUAGES.includes(candidate)) return candidate;
  }
  return browser.toLowerCase().startsWith("es") ? "es" : DEFAULT_LANGUAGE;
}
