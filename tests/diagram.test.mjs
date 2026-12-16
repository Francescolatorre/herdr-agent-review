import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { diagram, imageKey } from "../mods/reviewer/diagram.js";
import { createDiagramCache, LIMIT } from "../mods/reviewer/diagram-cache.js";

const theme = { background: "#101010", foreground: "#eeeeee", accent: "#ff8800", border: "#555555", raised: "#222222", muted: "#999999" };

test("the renderer bundle loads where there is no window, self or document (as in Herdr)", () => {
  for (const name of ["window", "self", "document"]) assert.equal(typeof globalThis[name], "undefined");
  assert.ok(diagram("flowchart LR\n A --> B", {}).width > 0);
});

test("SVG carries the theme's concrete colors, no CSS variables, no style or remote stylesheet", () => {
  const graphic = diagram("flowchart LR\n A[Plan] --> B[Review]", theme);
  assert.ok(graphic.width > 0 && graphic.height > 0);
  assert.match(graphic.svg, /Plan/);
  for (const hex of ["#eeeeee", "#222222", "#555555"]) assert.ok(graphic.svg.includes(hex), hex);
  assert.doesNotMatch(graphic.svg, /@import|var\(|<style|style="[^"]*--/);
});

test("an empty theme falls back to Pele's own defaults, still without variables", () => {
  const graphic = diagram("flowchart LR\n A --> B", {});
  assert.doesNotMatch(graphic.svg, /var\(/);
});

test("the common diagram types render, and so do ones the old renderer skipped", () => {
  for (const source of [
    "sequenceDiagram\n A->>B: hi", "classDiagram\n class A", "stateDiagram-v2\n [*] --> A", "erDiagram\n A ||--o{ B : has",
    "gantt\n title Plan\n dateFormat YYYY-MM-DD\n section S\n T :a1, 2026-01-01, 3d", 'pie title X\n "a": 3\n "b": 5',
  ]) {
    const graphic = diagram(source, theme);
    assert.ok(graphic, source);
    assert.doesNotMatch(graphic.svg, /var\(|<style/, source);
  }
});

test("oversize and empty sources fall back to source; a syntax error throws", () => {
  assert.equal(diagram("flowchart LR\n" + " A --> B\n".repeat(1000), theme), null);
  assert.equal(diagram("flowchart LR\n", theme), null);
  assert.throws(() => diagram("flowchart LR\n A --> ", theme));
});

test("the same diagram has the same key, a different one does not", () => {
  const a = diagram("flowchart LR\n A --> B", theme).svg, b = diagram("flowchart LR\n A --> C", theme).svg;
  assert.equal(imageKey(a), imageKey(a));
  assert.notEqual(imageKey(a), imageKey(b));
});

test("the diagram cache keeps at most LIMIT real files and empties the older ones", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "reviewer-cache-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const dir = join(home, "data/reviewer-mermaid");
  // Like Herdr's writeTextFile: replaces only when the old text still matches; creates folders.
  const host = {
    appHome: () => home,
    readTextFile: async (path) => existsSync(path) ? readFileSync(path, "utf8") : null,
    writeTextFile: async (path, text, expected) => {
      const now = existsSync(path) ? readFileSync(path, "utf8") : null;
      if (now !== expected) throw new Error("stale");
      (await import("node:fs")).mkdirSync(join(path, ".."), { recursive: true });
      writeFileSync(path, text);
    },
  };
  const store = createDiagramCache(host);
  const svg = (n) => `<svg viewBox="0 0 9 9">${"x".repeat(200)}${n}</svg>`;
  const first = await store("k0", svg(0));
  assert.equal(first, "data/reviewer-mermaid/k0.svg");
  await Promise.all(Array.from({ length: LIMIT + 5 }, (_, i) => store(`k${i + 1}`, svg(i + 1))));
  const full = readdirSync(dir).filter((f) => f.endsWith(".svg") && readFileSync(join(dir, f), "utf8").length > 100);
  assert.equal(full.length, LIMIT);
  assert.ok(readFileSync(join(dir, "k0.svg"), "utf8").length < 100, "the oldest file was emptied");
  assert.equal(JSON.parse(readFileSync(join(dir, "index.json"), "utf8")).length, LIMIT);
  await store(`k${LIMIT + 5}`, svg(LIMIT + 5)); // storing a known key again does not grow the index
  assert.equal(JSON.parse(readFileSync(join(dir, "index.json"), "utf8")).length, LIMIT);
});

test("the renderer works where setTimeout throws, as in Herdr's shell", () => {
  const code = `globalThis.setTimeout = () => { throw new Error("setTimeout is not available"); };
    const { diagram } = await import(${JSON.stringify(new URL("../mods/reviewer/diagram.js", import.meta.url).href)});
    const nl = String.fromCharCode(10);
    const first = diagram(["flowchart LR", " A --> B"].join(nl), {}), second = diagram(["stateDiagram-v2", " [*] --> A"].join(nl), {});
    if (!first || !second) throw new Error("no diagram");`;
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", code], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
});
