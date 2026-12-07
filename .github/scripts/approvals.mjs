import { createGitHub } from "./github.mjs";

const reviewers = ["Taha-Mahmoodi", "wafa-khairi-1020"];
const lower = (login) => String(login ?? "").toLowerCase();
const decisive = new Set(["APPROVED", "CHANGES_REQUESTED", "DISMISSED"]);

export function evaluate({ pr, reviews, commits, repository }) {
  const required = reviewers.filter((login) => lower(login) !== lower(pr.user.login));
  const reasons = [];
  if (pr.draft) reasons.push("PR is still a draft");
  if (pr.base.ref === "prod") {
    if (pr.head.ref !== "dev" || pr.head.repo?.full_name !== repository || pr.user.login !== reviewers[0]) {
      reasons.push("Only an owner-opened dev promotion may target prod");
    }
  } else if (pr.base.ref !== "dev") {
    reasons.push("Feature PRs must target dev");
  } else if (pr.user.login !== "dependabot[bot]" && !/^(feat|fix|ci|docs|chore|test|refactor|perf|security)\/[a-z0-9]+(?:-[a-z0-9]+)*$/.test(pr.head.ref)) {
    reasons.push("Use type/short-topic for feature branches");
  }
  if (commits.length !== pr.commits) reasons.push("Incomplete patch authorship history");
  const authors = new Set(commits.flatMap((commit) => [lower(commit.author?.login), lower(commit.committer?.login)]));
  for (const commit of commits) {
    for (const match of (commit.commit?.message ?? "").matchAll(/^Co-Authored-By:.*<((?:\d+\+)?([^<>@\s]+)@users\.noreply\.github\.com)>[ \t]*$/gim)) {
      authors.add(lower(match[2]));
    }
  }
  const states = new Map();
  for (const review of reviews) {
    const login = lower(review.user?.login);
    if (login && decisive.has(review.state) && (!states.has(login) || review.id > states.get(login).id)) {
      states.set(login, review);
    }
  }
  for (const login of required) {
    const review = states.get(lower(login));
    if (authors.has(lower(login))) reasons.push(`@${login} contributed patch commits and cannot independently approve`);
    if (review?.state !== "APPROVED" || review.commit_id !== pr.head.sha || review.user.type !== "User") {
      reasons.push(`@${login} must approve the current head`);
    }
  }
  return { ok: reasons.length === 0, required, reasons };
}

export async function runApprovals(github, number, repository, runUrl) {
  const path = `/pulls/${number}`;
  const pr = await github.api(path);
  if (pr.state !== "open") return;
  const context = `required-approvals/${pr.base.ref === "prod" ? "prod" : "dev"}`;
  const report = (state, description) => github.api(`/statuses/${pr.head.sha}`, {
    method: "POST", body: { state, context, description, target_url: runUrl },
  });
  await report("pending", "Evaluating live-head independent reviews");
  try {
    const reviews = await github.allPages(`${path}/reviews`);
    const commits = await github.allPages(`${path}/commits`);
    const result = evaluate({ pr, reviews, commits, repository });
    const live = await github.api(path);
    if (live.head.sha !== pr.head.sha || live.base.ref !== pr.base.ref || live.state !== "open") {
      throw new Error("PR changed during review evaluation; re-evaluate the live PR");
    }
    await report(result.ok ? "success" : "failure", result.ok ? "Independent named reviewers approved this head" : "Independent current-head approvals or PR policy missing");
    console.log(JSON.stringify({ head: pr.head.sha, ...result }));
    return result;
  } catch (error) {
    await report("failure", "Review evaluation failed; no approval established");
    throw error;
  }
}

if (import.meta.main) {
  const repository = process.env.GITHUB_REPOSITORY;
  const github = createGitHub(repository, process.env.GITHUB_TOKEN);
  const result = await runApprovals(github, process.env.PR_NUMBER, repository,
    `https://github.com/${repository}/actions/runs/${process.env.GITHUB_RUN_ID}`);
  if (result && !result.ok) process.exitCode = 1;
}
