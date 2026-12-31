import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { REPOSITORY } from "./publication-policy.mjs";

export function retryCollection(runs, current, getJobs) {
  const last = runs.filter(run => run.run_number < current.run_number)
    .sort((a, b) => b.run_number - a.run_number)[0];
  if (!last || last.status !== "completed" || last.conclusion !== "failure" ||
      last.run_number !== current.run_number - 1 || last.event !== "schedule" ||
      last.head_branch !== "main" || last.head_sha !== current.head_sha ||
      !Number.isSafeInteger(last.id) || !Number.isSafeInteger(last.run_attempt)) return false;
  const age = Date.parse(current.created_at) - Date.parse(last.created_at);
  if (!(age > 0 && age < 36 * 3600_000)) return false;

  const jobs = getJobs(last.id, last.run_attempt);
  const job = jobs.find(job => job.name === "update");
  return job?.conclusion === "failure" && job.steps.some(step =>
    step.name === "Record temporary source outage" && step.conclusion === "success"
  ) && job.steps.some(step =>
    step.name === "Fail incomplete update after preserving health report" &&
      step.conclusion === "failure"
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const api = path => JSON.parse(execFileSync("gh", ["api", `repos/${REPOSITORY}/actions/${path}`],
    { encoding: "utf8", timeout: 30_000 }));
  const runs = api("workflows/scheduled-private-update.yml/runs?branch=main&per_page=10").workflow_runs;
  const current = runs.find(run => run.id === Number(process.env.GITHUB_RUN_ID));
  if (!current || current.event !== "schedule" || current.run_attempt !== 1 ||
      runs.some(run => run.run_number > current.run_number)) {
    throw new Error("Cannot verify the current recovery window.");
  }
  const retry = retryCollection(runs, current,
    (id, attempt) => api(`runs/${id}/attempts/${attempt}/jobs`).jobs);
  appendFileSync(process.env.GITHUB_OUTPUT, `retry=${retry}\n`);
  console.log(retry ? "Previous cycle reported a temporary outage." : "No retry due.");
}
