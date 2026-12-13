import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fixture, readJSON } from "../support/harness.mjs";
import { preview, study } from "../support/study.mjs";

test("all six controls display the matching STEP evidence, section and download links offline", () => {
  const { html, js, element, select } = study();
  assert.match(html, /connect-src 'none'/);
  assert.doesNotMatch(js, /fetch\(|XMLHttpRequest|https?:\/\/|import\(/);
  assert.equal(element("cases").children.length, 6);
  for (const c of readJSON(path.join(fixture, "cases.json")).cases) {
    select(c.id);
    const shown = element("cases").children.filter(btn => btn.getAttribute("aria-pressed") === "true");
    assert.equal(shown.length, 1);
    assert.equal(shown[0].id, c.id);
    assert.equal(element("panel-file").getAttribute("href"), c.panel);
    assert.equal(element("board-file").getAttribute("href"), c.board);
    assert.equal(element("verdict").parentElement.className, c.status);
    assert.equal(Number(element("amount").textContent), Math.abs(c.signed_margin_mm));
    assert.equal(Number(element("offset").value), c.opening_x_mm);
    assert(element("facts").innerHTML.includes(c.overlap_mm3.toFixed(2) + " mm³"));
    assert(element("facts").innerHTML.includes(c.measured_mm.toFixed(2) + " mm"));
    assert(element("section").innerHTML.includes(c.opening_width_mm.toFixed(2) + " mm"));
    assert.doesNotMatch(element("model").innerHTML + element("section").innerHTML, /NaN|undefined|Infinity/);
    element("next").trigger();
  }
  assert.equal(element("cases").children[0].getAttribute("aria-pressed"), "true");
});

test("slider keeps the saved record, changes projection and honors the vertical clearance limit", () => {
  const { element, select, move } = study();
  select("shifted");
  assert.match(element("section").innerHTML, /0.50 mm overlap/);
  const record = element("facts").innerHTML;
  const original = element("model").innerHTML;
  element("front").trigger();
  assert.match(element("model").innerHTML, /front projection/);
  element("assembly").trigger();
  assert.equal(element("model").innerHTML, original);
  for (const [x, gap, decision] of [[0.5, 0, "fail"], [0.95, 0.45, "fail"], [1, 0.5, "pass"], [2, 1.5, "pass"]]) {
    move(x);
    assert.match(element("verdict").textContent, /Preview/);
    assert.equal(element("verdict").parentElement.className, decision);
    assert.equal(Number(element("amount").textContent), gap);
    assert.equal(element("facts").innerHTML, record);
    assert.equal(element("panel-file").getAttribute("href"), "step/panel-a.step");
  }
  element("reset").trigger();
  assert.equal(element("model").innerHTML, original);
  select("wide");
  move(2);
  assert.equal(element("amount").textContent, "2.00");
  assert.match(element("decision").textContent, /top and bottom/);
  assert.match(element("section").innerHTML, /3.00 mm gap/);
  element("next").trigger();
  assert.equal(Number(element("offset").value), 0);
});

test("the packaged Markdown preview is generated from the same two interactive cases", () => {
  assert.equal(fs.readFileSync(path.join(fixture, "overview.svg"), "utf8"), preview());
});
