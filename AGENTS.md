# Repository workflow

- Node 24, pnpm 11.13.1. Install with `pnpm install --frozen-lockfile --ignore-scripts`; run `pnpm check` and `pnpm audit --audit-level high`.
- `apps/web` owns the future application; `packages/eslint-config` supplies the shared lint configuration. No website framework or implementation has been selected.
- Branch from `dev` as `<type>/<short-topic>` (feat, fix, ci, docs, chore, test, refactor, perf, security). All changes land through reviewed PRs, including policy changes.
- Use Conventional Commits, truthful human authorship and an accurate agent co-author trailer. Preserve original commits: merge commits only, no squash, rebase, force push or bypass.
- `dev` is the default integration branch. `prod` receives only owner-opened, independently reviewed promotion PRs from this repository's `dev`. Promotion requires explicit owner authorization; repository setup does not authorize promotion or deployment.
- Promote by fast-forwarding the reviewed `dev` head with its open promotion PR, never the release merge button; keep `prod` an ancestor of `dev`. A promotion does not authorize deployment.
- PRs explain Problem, Change, Evidence and Not covered; link actual check results. File issues for bugs and deferred work, not merely to give a PR a number.
- Required reviewers: Taha-Mahmoodi and wafa-khairi-1020, excluding the PR author. Every remaining reviewer must approve the exact live head and must not have authored or committed any patch commit. A conflicting patch-author reviewer blocks the PR; do not borrow credentials or fabricate approval. Comments are not approvals. Re-request review after pushing.
- Merge only with every configured check successful on the current head and with the base current. Native CODEOWNERS review and the trusted named-review gate both apply; no admin bypass. Review workflow changes as security-sensitive code.
- Cleanup deletes only unchanged, merged feature tips after verifying their two-parent merge and ancestry, with no dependent open PR. Keep `dev` and `prod`. Do not reuse or push to a merged source branch during cleanup: GitHub ref deletion has no expected-SHA condition.
- Actions use GitHub-hosted ephemeral runners, read-only defaults, pinned actions and no deployment secrets. Trusted approval/cleanup workflows execute only `dev` scripts, never PR code or artifacts. Only the approval job may write commit statuses; only guarded cleanup may delete refs. Neither may write PR approvals.
- Never publish credentials, environment files, user profiles, private data, backups or unrelated project history. No deployment, Pages, provider setup or license grant is implied by public visibility.
