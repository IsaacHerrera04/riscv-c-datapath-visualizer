// The page is served by GitHub Pages under a sub-path (/riscv-c-datapath-visualizer/), on a
// case-sensitive server. These tests catch the paths that work locally but break there.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";

import { EXAMPLES } from "../../src/ui/examples.js";

// Local file paths an HTML or JS file asks for: src/href attributes, and imports.
function localPaths(text, pattern) {
  return [...text.matchAll(pattern)].map((match) => match[1]).filter((path) => !/^(https?:|#|mailto:)/.test(path));
}

// Like existsSync, but also checks the exact upper/lower case of every part of the path.
function existsExactly(path) {
  let folder = ".";
  for (const part of path.split("/")) {
    if (part === ".") continue;
    if (part === "..") { folder = join(folder, ".."); continue; }
    if (!readdirSync(folder).includes(part)) return false;
    folder = join(folder, part);
  }
  return true;
}

test("index.html: every local file is relative and exists with that exact case", () => {
  const paths = localPaths(readFileSync("index.html", "utf8"), /(?:src|href)="([^"]+)"/g);
  assert.ok(paths.length >= 2, "the stylesheet and main.js are referenced");
  for (const path of paths) {
    assert.ok(!path.startsWith("/"), `${path}: a leading / points outside the Pages sub-path`);
    assert.ok(existsExactly(path), `${path} does not exist (check upper/lower case)`);
  }
});

test("src/ui: every import is relative and exists with that exact case", () => {
  for (const file of readdirSync("src/ui").filter((name) => name.endsWith(".js"))) {
    const text = readFileSync(join("src/ui", file), "utf8");
    for (const path of localPaths(text, /from\s+"([^"]+)"/g)) {
      assert.ok(path.startsWith("."), `${file}: "${path}" must start with ./ or ../ in the browser`);
      assert.ok(existsExactly(join("src/ui", path)), `${file}: ${path} does not exist`);
    }
  }
});

test("examples are fetched with relative paths", () => {
  for (const { id, file } of EXAMPLES) {
    assert.ok(!file.startsWith("/"), `${id}: ${file} must be relative`);
    assert.ok(existsExactly(file), `${id}: ${file} does not exist (check upper/lower case)`);
  }
});

test(".nojekyll exists: GitHub Pages serves the files as they are", () => {
  assert.ok(existsSync(".nojekyll"));
});
