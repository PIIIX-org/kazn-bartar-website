import { readFileSync } from "node:fs";
import { createGitHub } from "./github.mjs";

export async function cleanup(github, number, repository) {
  const pr = await github.api(`/pulls/${number}`);
  const branch = pr.head.ref;
  const keep = (reason) => ({ deleted: false, reason });
  if (!pr.merged || pr.base.ref !== "dev" || pr.head.repo?.full_name !== repository || ["dev", "prod", "main", "master"].includes(branch)) {
    return keep("Not a merged same-repository feature branch");
  }
  const merge = await github.api(`/commits/${pr.merge_commit_sha}`);
  if (merge.parents.length !== 2 || merge.parents[1].sha !== pr.head.sha) return keep("Original head is not the second merge parent");
  for (const sha of [pr.head.sha, pr.merge_commit_sha]) {
    const comparison = await github.api(`/compare/${sha}...dev`);
    if (!["ahead", "identical"].includes(comparison.status)) return keep("Merge history is not reachable from dev");
  }
  const open = await github.allPages("/pulls");
  if (open.some((other) => other.base.ref === branch || (other.head.ref === branch && other.head.repo?.full_name === repository))) {
    return keep("Open PR depends on source branch");
  }
  const branchPath = `heads/${encodeURIComponent(branch)}`;
  const live = await github.api(`/git/ref/${branchPath}`);
  if (live.object.sha !== pr.head.sha) return keep("Source branch gained newer work");
  await github.api(`/git/refs/${branchPath}`, { method: "DELETE" });
  return { deleted: true, branch };
}

if (import.meta.main) {
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
  const github = createGitHub(process.env.GITHUB_REPOSITORY, process.env.GITHUB_TOKEN);
  console.log(JSON.stringify(await cleanup(github, event.pull_request.number, process.env.GITHUB_REPOSITORY)));
}
