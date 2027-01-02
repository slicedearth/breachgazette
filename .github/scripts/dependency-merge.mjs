import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { REPOSITORY } from "./publication-policy.mjs";

const SHA = /^[a-f0-9]{40}$/;

function request(method, path, payload) {
  const result = execFileSync("gh", ["api", "--method", method, `repos/${REPOSITORY}/${path}`,
    ...(payload ? ["--input", "-"] : [])], {
    input: payload ? JSON.stringify(payload) : undefined, encoding: "utf8", timeout: 30_000,
  });
  return result ? JSON.parse(result) : null;
}

export function dependencyMerge(mode, env, api = request) {
  const { NUMBER: number, HEAD_SHA: head, REVISION: revision } = env;
  if (!/^[1-9][0-9]{0,8}$/.test(number) || env.GITHUB_REPOSITORY !== REPOSITORY ||
      env.GITHUB_REF !== "refs/heads/main" || !SHA.test(env.GITHUB_SHA)) {
    throw new Error("Expected the protected main branch and a pull request number.");
  }
  if (mode === "verify") {
    if (env.GITHUB_EVENT_NAME !== "repository_dispatch" || env.GITHUB_ACTOR !== "github-actions[bot]" ||
        env.GITHUB_SHA !== revision) throw new Error("Unexpected post-merge revision or actor.");
    const pr = api("GET", `pulls/${number}`);
    if (!pr.merged || pr.merge_commit_sha !== revision || pr.merged_by?.id !== 41898282 ||
        pr.user?.id !== 49699333 || pr.base?.ref !== "main" || pr.base.repo?.full_name !== REPOSITORY) {
      throw new Error("Expected an automated dependency merge into main.");
    }
    return;
  }
  if (mode !== "merge" || env.GITHUB_EVENT_NAME !== "schedule" || !SHA.test(head) ||
      env.GITHUB_WORKFLOW_REF !== `${REPOSITORY}/.github/workflows/dependency-maintenance.yml@refs/heads/main`) {
    throw new Error("Expected scheduled dependency maintenance.");
  }
  const result = api("PUT", `pulls/${number}/merge`, {
    sha: head, merge_method: "squash", commit_title: `Update locked dependencies (#${number})`,
    commit_message: `Apply the verified dependency changes from #${number} at ${head}. The lockfile and package versions passed the compatibility checks, browser suite and both CodeQL configurations.`,
  });
  if (result?.merged !== true || !SHA.test(result.sha)) throw new Error("Merge did not complete.");
  console.log(`Merged #${number} at ${result.sha}. Requesting full main checks.`);
  // A GITHUB_TOKEN merge doesn't generate a push workflow. One event starts
  // both CI configurations at the default branch; CI checks the returned SHA.
  api("POST", "dispatches", {
    event_type: "dependency-merged", client_payload: { number, revision: result.sha },
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  dependencyMerge(process.argv[2], process.env);
}
