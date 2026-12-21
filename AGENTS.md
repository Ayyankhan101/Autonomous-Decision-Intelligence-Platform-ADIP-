# ADIP agent instructions

Before resuming ADIP/JevCity verification, read [docs/jevcity/AGENT_HANDOFF.md](docs/jevcity/AGENT_HANDOFF.md) and inspect current remote PR/CI status. Treat its results as a dated snapshot, not current proof. Preserve other agents' work and use separate branches/worktrees. Do not bypass tests, branch protection, human review, or scientific gates. Keep live observations, inferred incidents and simulated dispatch distinct. Follow the handoff acceptance checklist and existing repository conventions.

For JevCity incident-response and demo work, follow
[`docs/jevcity/FOCUSED_DEMO_SCOPE.md`](docs/jevcity/FOCUSED_DEMO_SCOPE.md).
Keep the focused backend flow and the broader repository features separate in
scope and presentation. Use a separate branch/worktree for Codex implementation
when Claude or the PR #68 frontend preview is active; preserve their edits.
