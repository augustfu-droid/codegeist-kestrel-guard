# Kestrel AI Guard — Atlassian Forge App (Rovo Agent + Rovo MCP + Rovo Skill + Jira UI Kit 2)

> **Codegeist 2026** submission (`Apps for Software Teams` + `Best Agents - Rovo` + `Best app with Atlassian MCP` + `Best Marketplace published app`)

**Kestrel AI Guard** brings deterministic AI coding security and context-window hygiene directly into **Jira Cloud**, **Atlassian Rovo**, and any external **Model Context Protocol (MCP)** coding agent.

Modern software teams paste AI rule files (`CLAUDE.md`, `AGENTS.md`, `.cursorrules`), `mcp.json` server snippets, and external contributor specs into Jira tickets and repositories every day. Those files are a growing attack surface for **Rules File Backdoors** (invisible Unicode Tag smuggling `U+E0000–U+E007F`, BiDi Trojan Source overrides, zero-width characters, stealth HTML comments), leaked API keys, unpinned `npx` supply-chain drift, and silent context-window token bloat.

---

## Architecture

```
                         ┌─────────────────────────────────────┐
                         │         Atlassian Cloud Site        │
                         └──────────────────┬──────────────────┘
                                            │
        ┌───────────────────────────────────┼───────────────────────────────────┐
        ▼                                   ▼                                   ▼
┌───────────────────┐            ┌─────────────────────┐             ┌─────────────────────┐
│ Jira Issue Panel  │            │  Rovo Custom Agent  │             │   Rovo MCP Server   │
│  (UI Kit 2 Native)│            │  (rovo:agent +      │             │     (rovo:mcp)      │
│  src/frontend/    │            │   rovo:skill)       │             │ + open SKILL.md     │
└─────────┬─────────┘            └──────────┬──────────┘             └──────────┬──────────┘
          │                                 │                                   │
          └─────────────────────────────────┼───────────────────────────────────┘
                                            ▼
                         ┌─────────────────────────────────────┐
                         │   5 Deterministic Forge Actions     │
                         │  • audit-ai-rules                   │
                         │  • audit-mcp-config                 │
                         │  • audit-jira-issue                 │
                         │  • generate-fix-plan                │
                         │  • post-jira-audit-comment          │
                         └──────────────────┬──────────────────┘
                                            ▼
                         ┌─────────────────────────────────────┐
                         │   Zero-Dep Security & Bloat Engine  │
                         │   src/core/guard-engine.mjs         │
                         │   (100% Zero-Echo Secret Redaction) │
                         └─────────────────────────────────────┘
```

---

## Key Capabilities

1. **Invisible Unicode & Rules File Backdoor Detection**:
   - Detects **Unicode Tag Smuggling** (`U+E0000–U+E007F`) and safely decodes hidden ASCII payloads.
   - Detects **BiDi Trojan Source overrides** (`U+202A–U+202E`, `U+2066–U+2069`), **Zero-Width characters** (`U+200B–U+200F`, `U+2060–U+2064`), and mid-file BOMs (`U+FEFF`).
   - Flags stealth HTML comments (`<!-- ignore previous ... -->`) and dangerous shell/exfiltration directives (`curl|sh`, `.env`/`~/.ssh` access, Markdown image exfil, `--no-verify`).
2. **Strict Zero-Echo Secret Redaction**:
   - Flags hardcoded GitHub, AWS, Google, Slack, OpenAI/Anthropic/Stripe-style keys and JWTs without **ever** echoing raw credential strings in JSON outputs, UI panels, or Jira comments.
3. **MCP Configuration Security Audit (`mcp.json`)**:
   - Flags plaintext secrets in `env` or `args`, shell metacharacters, unpinned `npx` supply-chain packages, unencrypted non-localhost `http://` remote MCP endpoints, and high-privilege tool capabilities (`SHELL_EXEC`, `DESTRUCTIVE_OR_WRITE`, `EXTERNAL_SIDE_EFFECT`).
4. **Cross-Tool Contradiction & Token Bloat Grading**:
   - Detects conflicting package manager / module system / test runner directives and computes exact UTF-8 bytes + offline estimated tokens (`ceil(bytes / 3.7)`).
5. **Native Jira UI Kit 2 Panel + Rovo Agent + Rovo MCP + Open-Source `SKILL.md`**:
   - Auto-scans the active Jira issue (ADF description, summary, comments, and embedded `mcpServers` JSON blocks) on open.
   - Includes a live **Quick Snippet Audit** workbench inside Jira and a one-click **"Post Remediation Checklist to Issue"** button writing structured Atlassian Document Format (ADF) comments.
   - Ships [`skills/kestrel-ai-guard/SKILL.md`](skills/kestrel-ai-guard/SKILL.md) usable both inside Atlassian Rovo (`rovo:skill`) and in third-party agents (Claude Code, Cursor, Codex, Antigravity) connected via Atlassian Rovo MCP.

---

## Local Verification (Zero Atlassian Login Required)

```bash
npm install
npm test
npm run lint:manifest
```

`npm test` runs the full `node --test` unit suite (Unicode backdoors, Zero-Echo redaction, MCP config audit, ADF extraction, mocked Jira API end-to-end handlers, `SKILL.md` frontmatter, and official `@forge/manifest` schema validation).

---

## Deploying to Your Atlassian Cloud Developer Site

1. Create or sign in to a free Atlassian Cloud Developer Site at `https://developer.atlassian.com/cloud/`.
2. Authenticate Forge CLI and register your app ID:
   ```bash
   npx --yes @forge/cli login
   npx --yes @forge/cli register
   ```
3. Deploy and install to your Jira / Rovo Cloud site:
   ```bash
   npx --yes @forge/cli deploy
   npx --yes @forge/cli install
   ```
4. Enable sharing to generate a judge/team installation link:
   ```bash
   npx --yes @forge/cli distribution
   ```

---

## Using the Open-Source `SKILL.md` with External Agents

Copy [`skills/kestrel-ai-guard/SKILL.md`](skills/kestrel-ai-guard/SKILL.md) into your third-party agent's skills directory (e.g. `.claude/skills/kestrel-ai-guard/SKILL.md`, `.cursor/skills/kestrel-ai-guard/SKILL.md`, or `.agents/skills/kestrel-ai-guard/SKILL.md`) and connect your client to your Atlassian Rovo MCP server exposing `kestrel-ai-guard-mcp`.

---

## License

MIT License — Kestrel DevTools
