# Setup (not active)
1. Create a Notion internal integration and share only DevOS task database and relevant spec pages. Add NOTION_TOKEN as Actions secret.
2. Configure scoped GitHub App token or fine-grained token for this repo only; issue and PR write, contents write, checks read. Add DEVOS_GITHUB_TOKEN as secret. Never expose it to Claude.
3. Add ANTHROPIC_API_KEY as secret; configure Claude Code runner with an explicitly pinned version, budget and timeout. Do not use subscription credentials without checking supported automation terms.
4. Protect main: require CI and independent review, no direct pushes or force pushes, no bypass for agent. Enable auto-merge only after testing. Hybrid policy initially permits only explicitly approved documentation-only PRs, with CI and independent review; all other changes require human merge.
5. Run DevOS dry-run manually. Verify task count and no mutations. DEV-001 through DEV-006 are bootstrap tasks, completed manually with evidence, not dispatched to the agent. Never mark them Done just because files exist.
6. Live dispatch and reconciliation require integration smoke tests. Keep DEVOS_ENABLED unset until verified. No production deployment.
