import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { reconcile } from "./codeql-baseline.mjs";
import { REPOSITORY } from "./publication-policy.mjs";

const SHA = /^[0-9a-f]{40}$/;
const REQUIRED = ["verify", "browser", "CodeQL / Analyze python", "CodeQL / Analyze javascript-typescript"];
const CHECKS = [...REQUIRED, "Analyze python", "Analyze javascript-typescript", "CodeQL"];
const BOT = "dependabot[bot]";
const isBot = user => user?.login === BOT && user.id === 49699333 && user.type === "Bot";

export function protectedBase(branch, sha) {
  const checks = branch.protection?.required_status_checks?.checks;
  return SHA.test(sha) && branch.name === "main" && branch.protected === true &&
    branch.commit?.sha === sha && Array.isArray(checks) && REQUIRED.every(name =>
      checks.some(check => check.context === name && check.app_id === 15368));
}

export function candidate(pr, base) {
  return Number.isSafeInteger(pr.number) && pr.number > 0 && isBot(pr.user) &&
    pr.state === "open" && pr.draft === false && pr.commits === 1 &&
    pr.base?.repo?.full_name === REPOSITORY && pr.base.ref === "main" && pr.base.sha === base &&
    pr.head?.repo?.full_name === REPOSITORY && SHA.test(pr.head.sha) &&
    /^dependabot\/(uv\/|npm_and_yarn\/site\/)/.test(pr.head.ref) &&
    pr.changed_files >= 1 && pr.changed_files <= 2 && Array.isArray(pr.labels) &&
    pr.labels.every(label => ["dependencies", "python", "uv", "javascript"].includes(label.name));
}

export function signedChanges(pr, commits, files) {
  const [commit] = commits;
  if (commits.length !== 1 || commit.sha !== pr.head.sha || !isBot(commit.author) ||
      commit.committer?.id !== 19864447 || commit.committer.login !== "web-flow" ||
      commit.commit?.verification?.verified !== true || commit.commit.verification.reason !== "valid" ||
      commit.parents?.length !== 1 || commit.parents[0].sha !== pr.base.sha ||
      files.length !== pr.changed_files) return false;
  const [lock, manifest] = pr.head.ref.startsWith("dependabot/uv/") ?
    ["uv.lock", "pyproject.toml"] : ["site/package-lock.json", "site/package.json"];
  return files.some(file => file.filename === lock) && files.every(file =>
    file.status === "modified" && [lock, manifest].includes(file.filename));
}

export function greenChecks(evidence, sha) {
  const runs = evidence.check_runs;
  return Array.isArray(runs) && runs.length === evidence.total_count &&
    runs.every(run => run.head_sha === sha && run.status === "completed" && run.conclusion === "success") &&
    CHECKS.every(name => runs.some(run =>
      run.name === name && run.app?.id === (name === "CodeQL" ? 57789 : 15368)));
}

export function cleanAnalyses(analyses, ref, sha) {
  return reconcile(analyses, ref, sha).every(item => {
    const analysis = analyses.find(entry => entry.id === item.analysis_id);
    return item.status === "current" && analysis?.results_count === 0 &&
      analysis.rules_count > 0 && analysis.warning === "";
  });
}

const ready = pr => pr.mergeable === true && pr.mergeable_state === "clean" && SHA.test(pr.merge_commit_sha);

export function review(number, base, api, compare) {
  const path = `pulls/${number}`;
  const pr = api(path);
  if (pr.number !== number || !candidate(pr, base)) return "manual review";
  if (!greenChecks(api(`commits/${pr.head.sha}/check-runs?per_page=100`), pr.head.sha)) {
    return "checks pending or failed";
  }
  if (!ready(pr)) return "not mergeable";
  const reviews = api(`${path}/reviews?per_page=100`);
  if (reviews.length >= 100 || reviews.some(review => review.state === "CHANGES_REQUESTED")) {
    return "review requested changes";
  }
  const files = api(`${path}/files?per_page=100`);
  if (!signedChanges(pr, api(`${path}/commits`), files)) return "unverified change";
  const contents = Object.fromEntries(files.map(({ filename }) =>
    [filename, api(`contents/${filename}?ref=${pr.head.sha}`, true)]));
  if (!compare(contents)) return "dependency change requires review";
  for (const [ref, sha] of [["refs/heads/main", base], [`refs/pull/${number}/merge`, pr.merge_commit_sha]]) {
    const analyses = api(`code-scanning/analyses?ref=${encodeURIComponent(ref)}&tool_name=CodeQL&per_page=100`);
    if (!cleanAnalyses(analyses, ref, sha)) return "CodeQL not clear";
  }
  const fresh = api(path);
  if (fresh.number !== number || !candidate(fresh, base) || !ready(fresh) ||
      fresh.head.sha !== pr.head.sha || fresh.merge_commit_sha !== pr.merge_commit_sha ||
      !protectedBase(api("branches/main"), base)) return "revision or protection changed";
  return { number, sha: pr.head.sha };
}

function read(path, raw = false) {
  const args = ["api", `repos/${REPOSITORY}/${path}`];
  if (raw) args.push("-H", "Accept: application/vnd.github.raw+json");
  const response = execFileSync("gh", args, { encoding: "utf8", timeout: 30_000, maxBuffer: 2_000_000 });
  return raw ? response : JSON.parse(response);
}

export function compare(contents) {
  const result = spawnSync("python3", ["-I", ".github/scripts/dependency_changes.py"], {
    input: JSON.stringify(contents), timeout: 15_000, env: { PATH: process.env.PATH },
  });
  if (![0, 1].includes(result.status) || result.stderr?.length) {
    throw new Error("Could not inspect dependency changes.");
  }
  return result.status === 0;
}

function main() {
  const base = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  if (!protectedBase(read("branches/main"), base)) throw new Error("Expected protected main.");
  const pulls = read("pulls?state=open&base=main&per_page=100&sort=created&direction=asc");
  for (const { user, number } of pulls) {
    if (!isBot(user) || !Number.isSafeInteger(number)) continue;
    const result = review(number, base, read, compare);
    const message = `#${number}: ${typeof result === "string" ? result : "eligible"}`;
    console.log(message);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, message + "\n\n");
    if (typeof result === "object") {
      if (process.env.GITHUB_OUTPUT) {
        appendFileSync(process.env.GITHUB_OUTPUT, `number=${number}\nsha=${result.sha}\n`);
      }
      break;
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
