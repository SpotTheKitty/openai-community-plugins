// Run only on an opted-in Windows desktop. No injected runner or saved fit input.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  diagnostic, fresh, jsonFile, newId, packageRoot, parseJSON, read, requireThat,
  sha256, subdir, write, writeJSON,
} from "../../../plugins/siemens-nx/runtime/files.mjs";
import { Native } from "../../../plugins/siemens-nx/runtime/native.mjs";
import { registry, version } from "../../../plugins/siemens-nx/runtime/tools.mjs";

const near = (x, y, tolerance = 0.001) => Number.isFinite(x) && Math.abs(x - y) <= tolerance;
const match = (actual, expected) => actual.length === expected.length && expected.every((v, i) => near(actual[i], v));
const example = path.join(packageRoot, "examples", "port-shift");
const compareScript = fileURLToPath(new URL("../test_native_step.py", import.meta.url));
const native = new Native();
const tools = registry(native);

function checkPanel(snapshot, center) {
  assert.equal(snapshot.body_count, 1);
  assert.equal(snapshot.feature_count, 7);
  assert.ok(match(snapshot.bounds_mm, [-24, 0, -10, 24, 2, 10]), "Unexpected panel envelope");
  const expression = snapshot.expressions.find(e => e.name === "port_center_x");
  assert.equal(expression?.editable, true);
  assert.equal(expression.value_mm, center);
  const left = center - 6.5, right = center + 6.5;
  const walls = [
    ["x", [left, 0, -4, left, 2, 4]], ["x", [right, 0, -4, right, 2, 4]],
    ["z", [left, 0, -4, right, 2, -4]], ["z", [left, 0, 4, right, 2, 4]],
  ];
  for (const [axis, box] of walls) {
    assert.ok(snapshot.planar_faces.some(f => f.axis === axis && match(f.bounds_mm, box)),
      "The reopened aperture differs from its required position or size");
  }
  const surfaces = [[-12, 6, 1, 0, 2]];
  for (const x of [-19, 19]) surfaces.push([x, 0, 1.6, 0.6, 2], [x, 0, 2.8, 0, 0.6]);
  for (const x of [-21, 21]) for (const z of [-7, 7]) surfaces.push([x, z, 3, 0, 2]);
  for (const [x, z, r, low, high] of surfaces) {
    assert.ok(snapshot.protected_cylinders.some(c => match(c.axis, [0, 1, 0])
      && match(c.center_mm, [x, 0, z]) && near(c.radius_mm, r) && match(c.span_mm, [low, high])),
    "The reopened bores, counterbores, datum or corner rounds differ from the drawing");
  }
}

function getManifest(operation, center) {
  assert.equal(operation.state, "completed");
  const folder = operation.folder;
  const file = path.join(folder, "nx-manifest.json");
  const manifest = jsonFile(file);
  assert.equal(sha256(read(file)), operation.manifest_sha256);
  assert.equal(sha256(read(path.join(folder, "candidate.prt"))), operation.candidate_sha256);
  assert.equal(sha256(read(path.join(folder, "enclosure.step"))), operation.step_sha256);
  assert.equal(manifest.operation_id, operation.operation_id);
  assert.equal(manifest.native_reopened, true);
  assert.equal(manifest.candidate_sha256, operation.candidate_sha256);
  assert.equal(manifest.step_sha256, operation.step_sha256);
  checkPanel(manifest.snapshot, center);
  return manifest;
}

async function measure(operation, board, center) {
  const review = await tools.call("nx_prepare_handoff", { operation_id: operation.operation_id,
    ...board, board_revision: "B", board_solids: 17, minimum_mm: 0.5, placed: true });
  assert.equal(review.status, "unknown");
  const keys = { review_id: review.review_id, request_sha256: review.request_sha256 };
  const fit = await tools.call("nx_check_fit", keys);
  const check = await tools.call("nx_verify_handoff", keys);
  assert.equal(check.status, fit.status);
  assert.deepEqual(check.expected_solids, [1, 17]);
  assert.equal(check.minimum_mm, 0.5);
  assert.equal(check.status, center === 0 ? "fail" : "pass");
  assert.equal(check.overlap_count, center === 0 ? 1 : 0);
  assert.ok(near(check.pairwise_overlap_mm3, center === 0 ? 4 : 0, 0.01), "Unexpected common volume");
  assert.ok(near(check.measured_mm, center === 0 ? 0 : 1.5), "Unexpected installed gap");

  const panel = path.join(review.folder, "exchange", "enclosure.step");
  const comparison = spawnSync(native.env.SIEMENS_NX_FIT_PYTHON,
    ["-I", "-B", compareScript, "--compare", panel, String(center)],
    { shell: false, cwd: packageRoot, windowsHide: true, timeout: 300000 });
  assert.equal(comparison.status, 0, "The independent STEP comparison could not finish");
  const shape = parseJSON(comparison.stdout);
  assert.equal(shape.actual_sha256, operation.step_sha256);
  assert.equal(shape.matches, true, "NX STEP differs from the required placed panel");
  return { ...keys, ...check, shape, operation_id: operation.operation_id,
    fit_sha256: sha256(read(path.join(review.folder, "fit", "fit.json"))) };
}

async function qualify() {
  requireThat(process.env.NX_REQUIRE_LIVE === "1" && process.platform === "win32",
    "Live qualification requires NX_REQUIRE_LIVE=1 on a licensed Windows desktop.");
  const status = await tools.call("nx_status", {});
  requireThat(status.runner_verified && status.workspace_configured && status.native_edits_enabled
    && status.fit_interpreter_configured, "Configure the licensed runner, workspace, edit opt-in and fit interpreter.");
  const root = native.root(), runId = newId();
  const output = fresh(path.join(subdir(root, "qualification", true), runId));
  const record = (name, data) => writeJSON(path.join(output, name + ".json"), data);
  const part = "qualification-" + runId + ".prt", board = "qualification-" + runId + ".step";
  const start = { run_id: runId, plugin_version: version, node: process.version, windows: os.release(),
    runner_sha256: native.env.SIEMENS_NX_RUNNER_SHA256.toLowerCase(),
    journal_sha256: sha256(read(path.join(packageRoot, "runtime", "nx_journal.py"))),
    started_at: new Date().toISOString(), part, board };
  record("started", start);
  console.log("Retaining qualification evidence in", output);

  let phase = "fixture";
  try {
    const inputs = subdir(root, "inputs", true);
    const sourcePath = path.join(inputs, part), boardPath = path.join(inputs, board);
    const boardBytes = read(path.join(example, "step", "board-b.step"));
    const boardHash = sha256(boardBytes);
    const boardRecord = jsonFile(path.join(example, "cases.json")).files["step/board-b.step"];
    assert.equal(boardHash, boardRecord.sha256);
    assert.equal(boardRecord.solid_count, 17);
    const fixture = await tools.call("nx_create_fixture", {});
    record("fixture", fixture);
    const before = getManifest(fixture, 0);
    const pristine = read(path.join(fixture.folder, "candidate.prt"));
    write(sourcePath, pristine);
    write(boardPath, boardBytes);
    const unchanged = () => {
      assert.ok(read(sourcePath).equals(pristine), "Original native input changed");
      assert.ok(read(boardPath).equals(boardBytes), "Board input changed");
      assert.ok(read(path.join(fixture.folder, "candidate.prt")).equals(pristine), "Original fixture changed");
    };
    phase = "inspect";
    const inspected = await native.inspect(part);
    assert.equal(inspected.source_sha256, fixture.candidate_sha256);
    assert.deepEqual(inspected.snapshot, before.snapshot);
    const pair = { board, board_sha256: boardHash };
    const change = { part, expression: "port_center_x", expected_mm: 0, value_mm: 2 };
    await assert.rejects(tools.call("nx_plan_change", { ...change, expected_mm: -1 }),
      /Unexpected old expression value/);
    unchanged();
    record("inspection", { ...inspected, stale_value_rejected: true });
    phase = "original-fit";
    const initial = await measure(fixture, pair, 0);
    record("original-fit", initial);

    phase = "operator-refusal";
    const first = await tools.call("nx_plan_change", change);
    record("decline-plan", first);
    console.log("First prompt — choose No. Check the operation and original SHA-256.", first);
    await assert.rejects(tools.call("nx_apply_change", { operation_id: first.operation_id }),
      /confirmation_declined/);
    const refused = await tools.call("nx_operation_status", { operation_id: first.operation_id });
    assert.equal(refused.state, "failed");
    assert.match(refused.reason, /confirmation_declined/);
    unchanged();
    record("declined", refused);

    phase = "authorized-change";
    const plan = await tools.call("nx_plan_change", change);
    record("edit-plan", plan);
    console.log("Second prompt — verify the plan below and choose Yes for the isolated fixture.", plan);
    const result = await tools.call("nx_apply_change", { operation_id: plan.operation_id });
    record("edit", result);
    const after = getManifest(result, 2);
    assert.equal(after.source_sha256, fixture.candidate_sha256);
    assert.notEqual(after.candidate_sha256, after.source_sha256);
    assert.equal(after.nx_version, before.nx_version);
    assert.deepEqual(after.snapshot.protected_cylinders, before.snapshot.protected_cylinders);
    await assert.rejects(tools.call("nx_apply_change", { operation_id: plan.operation_id }), /already consumed/);
    unchanged();

    phase = "corrected-fit";
    const corrected = await measure(result, pair, 2);
    record("corrected-fit", corrected);
    unchanged();
    const outcome = { ...start, finished_at: new Date().toISOString(), nx_version: after.nx_version,
      result: "pass", original_unchanged: true, stale_value_rejected: true, declined_edit_rejected: true,
      replay_rejected: true, before: initial, after: corrected,
      scope: "One editable synthetic panel on this NX build, with the placed board B and a 0.5 mm minimum." };
    record("completed", outcome);
    console.log("Licensed panel test passed. Retained receipts and geometry in", output);
  } catch (error) {
    record("failed", { phase, at: new Date().toISOString(),
      reason: error instanceof assert.AssertionError ? error.message.slice(0, 500) : diagnostic(error) });
    throw error;
  }
}

try {
  await qualify();
} catch (error) {
  console.error(error instanceof assert.AssertionError ? error.message : diagnostic(error));
  process.exitCode = 1;
}
