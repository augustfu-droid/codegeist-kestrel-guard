---
name: kestrel-ai-guard
description: Audit AI coding rule files (CLAUDE.md, AGENTS.md, .cursorrules), MCP configs (mcp.json), and Jira issues for invisible Unicode backdoors, prompt injection, hardcoded secrets, cross-tool rule conflicts, and context-window token bloat.
---

# Kestrel AI Guard Skill

Use this skill whenever an engineering team reviews Jira issues, pull requests, AI coding rule files (`CLAUDE.md`, `AGENTS.md`, `.cursorrules`, `.cursor/rules/*.mdc`, `copilot-instructions.md`), or Model Context Protocol (`mcp.json`) configurations.

## When to Invoke
- Before onboarding or cloning a repository with AI rule files.
- When a Jira issue includes pasted agent prompts, `mcp.json` snippets, or external contributor specs that could carry prompt injection or leaked credentials.
- Before adding a new MCP server to a team workspace, to check for hardcoded secrets, unpinned `npx` packages, unencrypted `http://` endpoints, or high-risk shell/write tools.
- When teams complain about high LLM context bills or conflicting coding-agent instructions.

## Workflow
1. **Audit Jira Issue (`audit-jira-issue`)**: Pass the Jira `issueKey` (e.g., `DEV-42`) to scan the issue summary, ADF description, comments, and any embedded `mcpServers` JSON blocks.
2. **Audit AI Rule Files (`audit-ai-rules`)**: Pass the raw text of `CLAUDE.md`, `AGENTS.md`, or `.cursorrules` with its `fileName` to detect Unicode Tag Smuggling (`U+E0000–U+E007F`), BiDi Trojan Source overrides (`U+202A–U+202E`, `U+2066–U+2069`), zero-width characters, stealth HTML comments, dangerous shell/exfiltration directives, plaintext secrets (zero-echo), rule contradictions, and token bloat (`bytes / 3.7`).
3. **Audit MCP Configuration (`audit-mcp-config`)**: Pass the `mcp.json` text to flag plaintext secrets in `env`/`args`, shell metacharacters, unpinned `npx` packages, non-localhost `http://` URLs, and risky tool capability hints.
4. **Generate Remediation Checklist (`generate-fix-plan`)**: Pass the JSON summary from any audit tool to produce a prioritized, zero-PII Markdown remediation plan.
5. **Post to Jira (`post-jira-audit-comment`)**: When the user explicitly asks to document findings on a ticket, post the structured remediation checklist back to the Jira issue as an ADF comment.

## Security & Privacy Invariants
- **Zero-Echo Redaction**: Never echo raw API keys, tokens, JWTs, or personal credentials in responses or Jira comments.
- **Deterministic First**: Always rely on tool output scores (`0–100`), grades (`A–F`), and exact line/code findings rather than guessing.
- **Third-Party Agent Compatibility**: External MCP clients (Claude Code, Cursor, Codex, Antigravity) can pair this `SKILL.md` directly with the Atlassian Rovo MCP server exposed by `kestrel-ai-guard-mcp`.
