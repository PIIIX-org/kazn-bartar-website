import assert from "node:assert/strict";
import test from "node:test";
import { createGitHub } from "./github.mjs";
import { evaluate, runApprovals } from "./approvals.mjs";
import { cleanup } from "./cleanup.mjs";

const repository = "PIIIX-org/kazn-bartar-website";
const owner = "Taha-Mahmoodi";
const reviewer = "wafa-khairi-1020";
const head = "a".repeat(40);
const merge = "b".repeat(40);
const pr = (author = owner) => ({
  state: "open", user: { login: author }, draft: false, commits: 1,
  base: { ref: "dev" }, head: { sha: head, ref: "chore/bootstrap", repo: { full_name: repository } },
  merged: true, merge_commit_sha: merge,
});
const approval = (login = reviewer, id = 1, state = "APPROVED", sha = head) => ({
  id, user: { login, type: "User" }, state, commit_id: sha,
});
const commit = (author = owner) => ({ author: { login: author }, committer: { login: author } });
const judge = (changes = {}) => evaluate({ pr: pr(), reviews: [approval()], commits: [commit()], repository, ...changes });

test("owner and reviewer PRs each require the other actual account", () => {
  assert.equal(judge().ok, true);
  const result = judge({ pr: pr(reviewer), reviews: [approval(owner)], commits: [commit(reviewer)] });
  assert.equal(result.ok, true);
  assert.deepEqual(result.required, [owner]);
});
test("outside contributors need both named reviewers, not a fixed native count", () => {
  assert.equal(judge({ pr: pr("contributor"), commits: [commit("contributor")] }).ok, false);
  assert.equal(judge({ pr: pr("contributor"), commits: [commit("contributor")], reviews: [approval(), approval(owner, 2)] }).ok, true);
});
test("self approval and unrelated reviewer cannot replace the designated reviewer", () => {
  assert.equal(judge({ reviews: [approval(owner), approval("other")] }).ok, false);
});
test("stale approvals and bot identities do not approve the current head", () => {
  assert.equal(judge({ reviews: [approval(reviewer, 1, "APPROVED", merge)] }).ok, false);
  const bot = approval(); bot.user.type = "Bot";
  assert.equal(judge({ reviews: [bot] }).ok, false);
});
test("new decisive requests and dismissals revoke approval, ordinary comments do not", () => {
  for (const state of ["CHANGES_REQUESTED", "DISMISSED"]) {
    assert.equal(judge({ reviews: [approval(), approval(reviewer, 2, state)] }).ok, false);
  }
  assert.equal(judge({ reviews: [approval(reviewer, 2, "COMMENTED"), approval()] }).ok, true);
  assert.equal(judge({ reviews: [approval(reviewer, 3), approval(reviewer, 2, "CHANGES_REQUESTED")] }).ok, true);
});
test("a patch author or committer cannot serve as the independent reviewer", () => {
  assert.equal(judge({ commits: [commit(reviewer)] }).ok, false);
  assert.equal(judge({ commits: [{ author: { login: owner }, committer: { login: reviewer } }] }).ok, false);
  const coauthored = commit();
  coauthored.commit = { message: `Change\n\nCo-Authored-By: Wafa <123+${reviewer}@users.noreply.github.com>` };
  assert.equal(judge({ commits: [coauthored] }).ok, false);
});
test("incomplete commit history and drafts fail closed", () => {
  assert.equal(judge({ commits: [] }).ok, false);
  const draft = pr(); draft.draft = true;
  assert.equal(judge({ pr: draft }).ok, false);
});
test("only owner-opened same-repo dev promotions target prod", () => {
  const promotion = pr(); promotion.base.ref = "prod"; promotion.head.ref = "dev";
  assert.equal(judge({ pr: promotion }).ok, true);
  for (const mutate of [
    (p) => { p.user.login = "contributor"; },
    (p) => { p.head.repo.full_name = "fork/repo"; },
    (p) => { p.head.ref = "feat/unreleased"; },
  ]) {
    const invalid = structuredClone(promotion); mutate(invalid);
    assert.equal(judge({ pr: invalid }).ok, false);
  }
});
test("feature base and branch names follow the established convention", () => {
  const invalid = pr(); invalid.base.ref = "main";
  assert.equal(judge({ pr: invalid }).ok, false);
  invalid.base.ref = "dev"; invalid.head.ref = "anything";
  assert.equal(judge({ pr: invalid }).ok, false);
  invalid.user.login = "dependabot[bot]";
  assert.equal(judge({ pr: invalid, commits: [commit("dependabot[bot]")], reviews: [approval(owner), approval(reviewer, 2)] }).ok, true);
});

function fixture({ live = pr(), reviews = [approval()], commits = [commit()] } = {}) {
  const statuses = [];
  let reads = 0;
  return {
    statuses,
    async api(path, options) {
      if (path === "/pulls/1") return reads++ === 0 ? pr() : live;
      if (path === "/statuses/" + head) { statuses.push(options.body); return {}; }
      throw new Error("Unexpected API call " + path);
    },
    async allPages(path) {
      if (path.endsWith("/reviews")) return reviews;
      if (path.endsWith("/commits")) return commits;
      throw new Error("Unexpected list " + path);
    },
  };
}
test("live consumer posts approval on the exact head and base-specific context", async () => {
  const github = fixture();
  const result = await runApprovals(github, 1, repository, "https://github.com/run");
  assert.equal(result.ok, true);
  assert.deepEqual(github.statuses.map((s) => [s.state, s.context]), [["pending", "required-approvals/dev"], ["success", "required-approvals/dev"]]);
});
test("consumer refuses a head or base that moved while reviews were read", async () => {
  for (const change of [(p) => { p.head.sha = merge; }, (p) => { p.base.ref = "prod"; }]) {
    const live = pr(); change(live); const github = fixture({ live });
    await assert.rejects(runApprovals(github, 1, repository, "https://github.com/run"), /PR changed/);
    assert.equal(github.statuses.at(-1).state, "failure");
  }
});
test("consumer publishes failure rather than success on review API failure", async () => {
  const github = fixture(); github.allPages = async () => { throw new Error("unavailable"); };
  await assert.rejects(runApprovals(github, 1, repository, "https://github.com/run"), /unavailable/);
  assert.equal(github.statuses.at(-1).state, "failure");
});
test("sixth review page can revoke approval and page errors cannot establish partial approval", async () => {
  const many = [approval(), ...Array.from({ length: 499 }, (_, i) => approval(reviewer, i + 2, "COMMENTED")), approval(reviewer, 501, "CHANGES_REQUESTED")];
  for (const fails of [false, true]) {
    const github = createGitHub(repository, "not-a-credential", async (url) => {
      const page = Number(new URL(url).searchParams.get("page"));
      if (fails && page === 6) return { ok: false, status: 503 };
      return { ok: true, status: 200, json: async () => many.slice((page - 1) * 100, page * 100) };
    });
    if (fails) await assert.rejects(github.allPages("/pulls/1/reviews"), /503/);
    else assert.equal(judge({ reviews: await github.allPages("/pulls/1/reviews") }).ok, false);
  }
});

function cleanupFixture({ changePr, parents = [merge, head], comparison = "ahead", tip = head, open = [] } = {}) {
  const value = pr(); if (changePr) changePr(value);
  const deleted = [];
  return {
    deleted,
    async api(path, options) {
      if (options?.method === "DELETE") { deleted.push(path); return; }
      if (path === "/pulls/1") return value;
      if (path === "/commits/" + merge) return { parents: parents.map((sha) => ({ sha })) };
      if (path.startsWith("/compare/")) return { status: comparison };
      if (path.startsWith("/git/ref/heads/")) return { object: { sha: tip } };
      throw new Error("Unexpected cleanup call " + path);
    },
    async allPages(path) { assert.equal(path, "/pulls"); return open; },
  };
}
test("cleanup deletes only the unchanged preserved merged feature tip", async () => {
  const github = cleanupFixture();
  assert.equal((await cleanup(github, 1, repository)).deleted, true);
  assert.deepEqual(github.deleted, ["/git/refs/heads/chore%2Fbootstrap"]);
});
test("cleanup keeps unmerged, fork and protected branches", async () => {
  for (const changePr of [
    (p) => { p.merged = false; },
    (p) => { p.head.repo.full_name = "fork/repo"; },
    ...["dev", "prod", "main", "master"].map((branch) => (p) => { p.head.ref = branch; }),
  ]) {
    const github = cleanupFixture({ changePr });
    assert.equal((await cleanup(github, 1, repository)).deleted, false);
    assert.deepEqual(github.deleted, []);
  }
});
test("cleanup retains rewritten, unreachable, advanced and dependent source branches", async () => {
  for (const options of [
    { parents: [head] }, { parents: [merge, merge] }, { comparison: "diverged" }, { tip: merge },
    { open: [{ base: { ref: "chore/bootstrap" }, head: { ref: "feat/dependent" } }] },
    { open: [{ base: { ref: "dev" }, head: { ref: "chore/bootstrap", repo: { full_name: repository } } }] },
  ]) {
    const github = cleanupFixture(options);
    assert.equal((await cleanup(github, 1, repository)).deleted, false);
    assert.deepEqual(github.deleted, []);
  }
});
test("cleanup aborts on incomplete open-PR history", async () => {
  const github = cleanupFixture(); github.allPages = async () => { throw new Error("page unavailable"); };
  await assert.rejects(cleanup(github, 1, repository), /page unavailable/);
  assert.deepEqual(github.deleted, []);
});
