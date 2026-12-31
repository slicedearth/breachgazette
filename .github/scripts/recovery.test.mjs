import assert from "node:assert/strict";
import test from "node:test";
import { retryCollection } from "./recovery.mjs";

const current = { run_number: 7, head_sha: "abc", created_at: "2026-10-13T17:23:00Z" };
const previous = {
  ...current, run_number: 6, id: 11, run_attempt: 1,
  event: "schedule", head_branch: "main", created_at: "2026-10-12T17:23:00Z",
  status: "completed", conclusion: "failure",
};
const steps = [
  { name: "Record temporary source outage", conclusion: "success" },
  { name: "Fail incomplete update after preserving health report", conclusion: "failure" },
];

test("only a confirmed source outage can start a recovery cycle", () => {
  const run = (steps) => retryCollection([previous, current], current, (id, attempt) => {
    assert.deepEqual([id, attempt], [11, 1]);
    return [{ name: "update", conclusion: "failure", steps }];
  });
  assert.equal(run(steps), true);
  assert.equal(run(steps.slice(1)), false);
  assert.equal(run(steps.slice(0, 1)), false);
  assert.equal(run([{ ...steps[0], conclusion: "skipped" }, steps[1]]), false);
});

test("never retry a different revision, an old run, a manual attempt or a successful update", () => {
  for (const change of [
    { event: "workflow_dispatch" }, { head_sha: "def" }, { run_number: 5 },
    { created_at: "2026-10-06T17:23:00Z" }, { conclusion: "success" },
    { conclusion: "cancelled" }, { status: "in_progress" }, { head_branch: "other" },
  ]) {
    assert.equal(retryCollection([{ ...previous, ...change }], current, assert.fail), false);
  }
});
