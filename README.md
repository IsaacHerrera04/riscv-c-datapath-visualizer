# RISC-V C Datapath Visualizer

> Work in progress — full README coming with the first release.

A web page that compiles a small subset of C to RISC-V RV32I assembly with its own compiler,
assembles it to 32-bit machine code, decodes every field and visualizes the single-cycle datapath
of each instruction (types R, I, L, S, B).

**Live demo:** https://isaacherrera04.github.io/riscv-c-datapath-visualizer/

Run it locally (ES modules do not load from `file://`):

```
python -m http.server 8000      # then open http://localhost:8000
npm test                        # Node 20 or newer
```

See [`docs/DESIGN.md`](docs/DESIGN.md) for the architecture and all design decisions.