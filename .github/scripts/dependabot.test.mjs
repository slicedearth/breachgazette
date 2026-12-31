import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CONFIGURATIONS } from "./codeql-baseline.mjs";
import { REPOSITORY } from "./publication-policy.mjs";
import { compare, review } from "./dependabot.mjs";
import { dependencyMerge } from "./dependency-merge.mjs";

const base = "a".repeat(40), head = "b".repeat(40), merge = "c".repeat(40);
const bot = { login: "dependabot[bot]", type: "Bot", id: 49699333 };
const env = {
  NUMBER: "12", HEAD_SHA: head, GITHUB_SHA: base, GITHUB_REPOSITORY: REPOSITORY,
  GITHUB_EVENT_NAME: "schedule", GITHUB_REF: "refs/heads/main",
  GITHUB_WORKFLOW_REF: `${REPOSITORY}/.github/workflows/dependency-maintenance.yml@refs/heads/main`,
};

test("a successful squash requests full CI for the returned commit, never the PR head", () => {
  const calls = [];
  dependencyMerge("merge", env, (...call) => {
    calls.push(call);
    return { merged: true, sha: merge };
  });
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0].slice(0, 2), ["PUT", "pulls/12/merge"]);
  assert.equal(calls[0][2].sha, head);
  assert.equal(calls[0][2].merge_method, "squash");
  assert.deepEqual(calls[1], ["POST", "dispatches", {
    event_type: "dependency-merged", client_payload: { number: "12", revision: merge },
  }]);
  for (const change of [
    { GITHUB_REF: "refs/heads/test" }, { GITHUB_EVENT_NAME: "workflow_dispatch" },
    { NUMBER: "12/merge" }, { GITHUB_WORKFLOW_REF: "" }, { HEAD_SHA: "" },
  ]) {
    assert.throws(() => dependencyMerge("merge", { ...env, ...change }, assert.fail), /Expected/);
  }
  assert.throws(() => dependencyMerge("merge", env, () => ({ merged: false })), /did not complete/);
});

test("only an exact bot merge into main can pass dispatched CI", () => {
  const merged = { ...env, REVISION: merge, GITHUB_SHA: merge,
    GITHUB_ACTOR: "github-actions[bot]", GITHUB_EVENT_NAME: "repository_dispatch" };
  const pr = { ...evidence().pr, merged: true, merged_by: { id: 41898282 } };
  dependencyMerge("verify", merged, (method, path) => {
    assert.deepEqual([method, path], ["GET", "pulls/12"]);
    return pr;
  });
  for (const change of [
    { merged: false }, { merged_by: { id: 1 } }, { merge_commit_sha: head },
    { user: { id: 1 } }, { base: { ref: "staging" } },
  ]) {
    assert.throws(() => dependencyMerge("verify", merged, () => ({ ...pr, ...change })));
  }
  assert.throws(() => dependencyMerge("verify", { ...merged, GITHUB_SHA: head }, assert.fail));
});
const names = ["verify", "browser", "CodeQL / Analyze javascript-typescript", "CodeQL / Analyze python",
  "Analyze python", "Analyze javascript-typescript", "CodeQL"];

function evidence() {
  const pr = {
    number: 12, user: bot, state: "open", draft: false, commits: 1, changed_files: 1,
    base: { ref: "main", repo: { full_name: REPOSITORY }, sha: base },
    head: { ref: "dependabot/uv/test", repo: { full_name: REPOSITORY }, sha: head },
    labels: [{ name: "dependencies" }], mergeable: true, mergeable_state: "clean", merge_commit_sha: merge,
  };
  return {
    pr, fresh: structuredClone(pr),
    branch: { protected: true, name: "main", commit: { sha: base },
      protection: { required_status_checks: { checks: names.slice(0, 4)
        .map(context => ({ context, app_id: 15368 })) } } },
    commit: { sha: head, author: bot, parents: [{ sha: base }], committer: { login: "web-flow", id: 19864447 },
      commit: { verification: { verified: true, reason: "valid" } } },
    files: [{ filename: "uv.lock", status: "modified" }],
    checks: { total_count: names.length, check_runs: names.map(name => ({
      status: "completed", conclusion: "success", name, head_sha: head,
      app: { id: name === "CodeQL" ? 57789 : 15368 },
    })) },
    analyses: [["refs/heads/main", base], ["refs/pull/12/merge", merge]].flatMap(([ref, commit_sha], i) =>
      CONFIGURATIONS.map((config, j) => ({ ...config, ref, commit_sha, id: i * 10 + j,
        error: "", warning: "", results_count: 0, rules_count: 3, tool: { name: "CodeQL" } }))),
  };
}

function inspect(data) {
  let first = true;
  return review(12, base, path => {
    if (path === "pulls/12") {
      if (!first) return data.fresh;
      first = false;
      return data.pr;
    }
    if (path === "branches/main") return data.branch;
    if (path.includes("/check-runs?")) return data.checks;
    if (path.endsWith("/commits")) return [data.commit];
    if (path.includes("/reviews?")) return data.reviews ?? [];
    if (path.includes("/files?")) return data.files;
    if (path === `contents/uv.lock?ref=${head}`) return "lock";
    if (path.startsWith("code-scanning/analyses?")) return data.analyses;
    assert.fail(path);
  }, contents => contents["uv.lock"] === "lock");
}

test("only the validated single head is eligible", () => {
  assert.deepEqual(inspect(evidence()), { number: 12, sha: head });
});

test("reject untrusted commits and unexpected changes", () => {
  for (const mutate of [
    d => d.pr.user = { ...bot, id: 1 }, d => d.pr.draft = true,
    d => d.pr.head.repo.full_name = "fork/project", d => d.pr.commits = 2,
    d => d.commit.parents[0].sha = merge, d => d.commit.commit.verification.verified = false,
    d => d.commit.author = { ...bot, type: "User" }, d => d.commit.committer.id = 1,
    d => d.files[0].status = "renamed", d => d.files[0].filename = ".github/workflows/ci.yml",
    d => d.pr.changed_files = 2, d => d.pr.head.ref = "dependabot/github_actions/actions",
    d => d.pr.labels.push({ name: "hold" }), d => d.reviews = [{ state: "CHANGES_REQUESTED" }],
  ]) {
    const data = evidence();
    mutate(data);
    assert.equal(typeof inspect(data), "string", String(mutate));
  }
});

test("fail closed on review blocks, missing evidence, stale revisions or findings", () => {
  for (const mutate of [
    d => d.checks.check_runs.pop(), d => d.checks.check_runs[0].status = "queued",
    d => d.checks.check_runs[1].conclusion = "skipped", d => d.checks.check_runs[2].head_sha = base,
    d => d.checks.check_runs[3].app.id = 1, d => d.pr.mergeable_state = "blocked",
    d => d.analyses[0].error = "failed", d => d.analyses[1].commit_sha = head,
    d => d.analyses[4].warning = "partial", d => d.analyses[5].results_count = 1,
    d => d.analyses[6].rules_count = 0, d => d.analyses.pop(),
    d => d.fresh.head.sha = base, d => d.fresh.merge_commit_sha = head,
    d => d.fresh.labels.push({ name: "hold" }), d => d.branch.protected = false,
    d => d.branch.commit.sha = merge, d => d.branch.protection.required_status_checks.checks.pop(),
  ]) {
    const data = evidence();
    mutate(data);
    assert.equal(typeof inspect(data), "string", String(mutate));
  }
});

test("inspect real Python dependency declarations as data", () => {
  const manifest = readFileSync("pyproject.toml", "utf8");
  const lock = readFileSync("uv.lock", "utf8");
  const old = manifest.match(/httpx==(\d+\.\d+\.\d+)/)[1];
  const patch = old.replace(/\d+$/, value => Number(value) + 1);
  const update = version => ({
    "pyproject.toml": manifest.replace(`httpx==${old}`, `httpx==${version}`),
    "uv.lock": lock.replace(`name = "httpx"\nversion = "${old}"`, `name = "httpx"\nversion = "${version}"`),
  });
  assert.equal(compare(update(patch)), true);
  assert.equal(compare({ ...update(patch), "uv.lock": lock }), false);
  assert.equal(compare(update("99.0.0")), false);
  assert.equal(compare(update("0.0.1")), false);
  const changed = update(patch);
  changed["pyproject.toml"] += "\n[tool.new-config]\nvalue = 1\n";
  assert.equal(compare(changed), false);
  assert.equal(compare({ "uv.lock": "not a lock" }), false);
});

test("inspect npm lock-only fixes and keep browsers and major upgrades manual", () => {
  const tree = JSON.parse(readFileSync("site/package-lock.json", "utf8"));
  const vite = tree.packages["node_modules/vite"];
  vite.version = vite.version.replace(/\d+$/, n => Number(n) + 1);
  const changed = () => compare({ "site/package-lock.json": JSON.stringify(tree) });
  assert.equal(changed(), true);
  const patch = vite.version;
  vite.version = "99.0.0";
  assert.equal(changed(), false);
  vite.version = "7.0.0-beta.1";
  assert.equal(changed(), false);
  vite.version = patch;
  vite.resolved = "https://example.org/unreviewed.tgz";
  assert.equal(changed(), false);
  const browser = JSON.parse(readFileSync("site/package-lock.json", "utf8"));
  const playwright = browser.packages["node_modules/playwright"];
  playwright.version = playwright.version.replace(/\d+$/, n => Number(n) + 1);
  assert.equal(compare({ "site/package-lock.json": JSON.stringify(browser) }), false);
});
