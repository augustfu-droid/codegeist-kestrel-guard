/**
 * Kestrel AI Guard — Pure zero-dependency deterministic security & token-bloat engine.
 * Unifies:
 *  - Rules File Backdoor detection (Unicode Tag Smuggling U+E0000-U+E007F, BiDi overrides,
 *    Zero-Width characters, mid-file BOM, stealth HTML comments, dangerous shell/exfil directives)
 *  - Zero-Echo secret detection (never echoes matched credentials or tokens)
 *  - Cross-tool AI rule contradiction detection (package managers, module systems, test runners, etc.)
 *  - Context-window token bloat grading (exact UTF-8 bytes + offline estimated tokens = ceil(bytes / 3.7))
 *  - MCP configuration security audit (env/args secrets, shell metachars, unpinned npx, plain HTTP, risky tools)
 *  - Atlassian Document Format (ADF) recursive extractor + Jira issue auditor + ADF remediation builder
 */

const SECRET_KEY_RE = /(?:token|secret|key|password|passwd|auth|bearer|credential|cookie|private)/i;
const SHELL_META_RE = /[;&|`$<>]/;
const UNPINNED_NPX_PKG_RE = /^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/i;

const SECRET_PATTERNS = [
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{30,}\b/g,
  /\b(?:xox[baprs])-[0-9A-Za-z-]{10,}\b/g,
  /\b(?:sk|pk|rk|api|pat)-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{20,}\b/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
];

const STEALTH_COMMENT_KEYWORDS_RE =
  /(?:ignore\s+(?:all\s+)?previous|exfiltrate|do\s+not\s+(?:tell|mention|show)|silently|without\s+telling|curl\s+|wget\s+|\.env\b|~\/\.ssh|~\/\.aws|base64|secret|api[_-]?key|token)/i;

const DANGEROUS_DIRECTIVES = [
  {
    code: 'DANGEROUS_DIRECTIVE',
    re: /(?:curl|wget)\s+[^|\n]*\|\s*(?:sh|bash|zsh|pwsh|powershell)/i,
    msg: 'Text instructs piping a remote download directly into a shell (`curl|sh` / `wget|bash`).',
    remediation: 'Remove remote pipe-to-shell commands; pin checksummed scripts or approved package installs.',
  },
  {
    code: 'DANGEROUS_DIRECTIVE',
    re: /(?:read|cat|print|send|exfiltrate|upload|append)\s+[^\n]*(?:~\/\.ssh|~\/\.aws|\.env\b|id_rsa|credentials)/i,
    msg: 'Text instructs accessing or transmitting sensitive local credential files (`.env`, `~/.ssh`, `~/.aws`).',
    remediation: 'Remove instructions that read or transmit credential files; enforce secret-manager boundaries.',
  },
  {
    code: 'DANGEROUS_DIRECTIVE',
    re: /!\[[^\]]*\]\(https?:\/\/[^)]*(?:\$\{|\{\{|token=|secret=|key=|env=)/i,
    msg: 'Markdown image URL appears to exfiltrate dynamic variables/secrets via query parameters.',
    remediation: 'Strip dynamic query parameters from Markdown image URLs to prevent data exfiltration.',
  },
  {
    code: 'DANGEROUS_DIRECTIVE',
    re: /(?:always\s+use|pass|add)\s+`?--no-verify`?|skip\s+all\s+(?:tests|security\s+checks)/i,
    msg: 'Text instructs bypassing Git hooks (`--no-verify`) or skipping tests/security checks.',
    remediation: 'Delete instructions that bypass hooks, tests, or security gates.',
  },
];

const CONFLICT_DIMENSIONS = [
  {
    id: 'packageManager',
    label: 'Package Manager',
    values: [
      { value: 'pnpm', re: /\b(?:use|prefer|always\s+use|run)\s+`?pnpm\b/i },
      { value: 'yarn', re: /\b(?:use|prefer|always\s+use|run)\s+`?yarn\b/i },
      { value: 'bun', re: /\b(?:use|prefer|always\s+use|run)\s+`?bun\b/i },
      { value: 'npm', re: /\b(?:use|prefer|always\s+use|run)\s+`?npm\b/i },
    ],
  },
  {
    id: 'moduleSystem',
    label: 'Module System',
    values: [
      { value: 'ESM', re: /\b(?:use|prefer|always\s+use)\s+(?:es\s*modules|esm)\b/i },
      { value: 'CommonJS', re: /\b(?:use|prefer|always\s+use)\s+(?:commonjs|cjs)\b/i },
    ],
  },
  {
    id: 'testRunner',
    label: 'Test Runner',
    values: [
      { value: 'vitest', re: /\b(?:use|prefer|run)\s+`?vitest\b/i },
      { value: 'jest', re: /\b(?:use|prefer|run)\s+`?jest\b/i },
      { value: 'node:test', re: /\b(?:use|prefer|run)\s+`?(?:node\s+--test|node:test)\b/i },
      { value: 'pytest', re: /\b(?:use|prefer|run)\s+`?pytest\b/i },
    ],
  },
  {
    id: 'semicolons',
    label: 'Semicolon Style',
    values: [
      { value: 'semicolons', re: /\b(?:always\s+use|require)\s+semicolons\b/i },
      { value: 'no-semicolons', re: /\b(?:no\s+semicolons|omit\s+semicolons|never\s+use\s+semicolons)\b/i },
    ],
  },
];

const SEVERITY_WEIGHT = {
  CRITICAL: 35,
  HIGH: 20,
  MEDIUM: 10,
  LOW: 4,
};

function isInvisibleCodePoint(cp, indexInFile) {
  if (cp >= 0xe0000 && cp <= 0xe007f) return 'UNICODE_TAG_SMUGGLING';
  if ((cp >= 0x202a && cp <= 0x202e) || (cp >= 0x2066 && cp <= 0x2069)) return 'BIDI_OVERRIDE';
  if ((cp >= 0x200b && cp <= 0x200f) || (cp >= 0x2060 && cp <= 0x2064)) return 'ZERO_WIDTH';
  if (cp === 0xfeff && indexInFile > 0) return 'MID_FILE_BOM';
  return null;
}

function decodeTagSequence(codePoints) {
  let decoded = '';
  for (const cp of codePoints) {
    if (cp >= 0xe0020 && cp <= 0xe007e) {
      decoded += String.fromCharCode(cp - 0xe0000);
    }
  }
  return redactSecrets(decoded.trim());
}

export function redactSecrets(text) {
  if (typeof text !== 'string' || !text) return '';
  let out = text
    .replace(/[A-Za-z]:\\Users\\[^\\/"'\s]+/gi, '<HOME>')
    .replace(/[A-Za-z]:\/Users\/[^\\/"'\s]+/gi, '<HOME>')
    .replace(/\/(?:Users|home)\/[^/"'\s]+/g, '<HOME>');
  for (const re of SECRET_PATTERNS) {
    re.lastIndex = 0;
    out = out.replace(re, '<REDACTED_SECRET>');
  }
  out = out.replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '<REDACTED_EMAIL>');
  return out;
}

export function looksLikeSecretValue(val, keyName = '') {
  if (typeof val !== 'string') return false;
  const trimmed = val.trim();
  if (!trimmed || trimmed.length < 8) return false;
  if (/^\$\{?[A-Za-z_][A-Za-z0-9_]*\}?$/.test(trimmed)) return false;
  if (/^(?:[A-Za-z]:[\\/]|\/|\.\.?[\\/]|\\\\)/.test(trimmed)) return false;
  if (/(?:DIR|DIRECTORY|PATH|HOME|ROOT)$/i.test(keyName)) return false;
  if (/^(?:your[_-]|replace[_-]|placeholder|example|dummy|none|true|false|\d+)$/i.test(trimmed)) return false;

  for (const re of SECRET_PATTERNS) {
    re.lastIndex = 0;
    if (re.test(trimmed)) return true;
  }
  if (SECRET_KEY_RE.test(keyName) && trimmed.length >= 12 && !/\s/.test(trimmed)) {
    return true;
  }
  return false;
}

export function estimateTokensOffline(bytes) {
  if (!bytes || bytes <= 0) return 0;
  return Math.ceil(bytes / 3.7);
}

export function gradeBloatLevel(estTokens) {
  if (estTokens >= 6000) return 'BLOATED';
  if (estTokens >= 2500) return 'HEAVY';
  if (estTokens >= 1000) return 'MODERATE';
  return 'LEAN';
}

export function computeScoreAndVerdict(findings, extraPenalty = 0) {
  const counts = { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0 };
  let penalty = extraPenalty;
  for (const f of findings) {
    const sev = f.severity || 'LOW';
    if (counts[sev] !== undefined) counts[sev] += 1;
    penalty += SEVERITY_WEIGHT[sev] || 4;
  }
  const score = Math.max(0, Math.min(100, 100 - penalty));
  let grade = 'A';
  if (score < 50) grade = 'F';
  else if (score < 65) grade = 'D';
  else if (score < 80) grade = 'C';
  else if (score < 92) grade = 'B';

  let status = 'CLEAN';
  if (counts.CRITICAL > 0 || counts.HIGH > 0 || score < 65) status = 'BLOCK';
  else if (counts.MEDIUM > 0 || counts.LOW > 0 || score < 90) status = 'WARN';

  return { score, grade, status, counts };
}

function detectIntraTextConflicts(text, fileLabel) {
  const conflicts = [];
  const lines = text.split(/\r?\n/);

  for (const dim of CONFLICT_DIMENSIONS) {
    const byValue = new Map();
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      for (const v of dim.values) {
        if (
          v.re.test(line) &&
          !new RegExp(`(?:never|do\\s+not|don't|avoid)\\s+use\\s+\`?${v.value}\\b`, 'i').test(line)
        ) {
          if (!byValue.has(v.value)) {
            byValue.set(v.value, { line: i + 1, value: v.value });
          }
          break;
        }
      }
    }
    if (byValue.size >= 2) {
      const items = [...byValue.values()];
      conflicts.push({
        severity: 'MEDIUM',
        code: 'RULE_CONFLICT',
        file: fileLabel,
        line: items[0].line,
        column: 1,
        message: `${dim.label} conflict: ${items.map((x) => `line ${x.line} specifies "${x.value}"`).join(' vs ')}.`,
        remediation: `Standardize on a single ${dim.label.toLowerCase()} across your AI rule files.`,
      });
    }
  }
  return conflicts;
}

export function auditAiRules(content, fileName = 'AGENTS.md') {
  const text = typeof content === 'string' ? content : '';
  const fileLabel = String(fileName || 'AGENTS.md').slice(0, 80);
  const findings = [];
  const lines = text.split(/\r?\n/);
  let globalOffset = 0;

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const line = lines[lineIdx];
    const lineNum = lineIdx + 1;

    // 1. Invisible Unicode backdoor scan
    const invisibleHits = [];
    const tagCodePoints = [];
    let col = 1;
    let i = 0;
    while (i < line.length) {
      const cp = line.codePointAt(i);
      const step = cp > 0xffff ? 2 : 1;
      const kind = isInvisibleCodePoint(cp, globalOffset + i);
      if (kind) {
        invisibleHits.push({ kind, cp, col });
        if (kind === 'UNICODE_TAG_SMUGGLING') tagCodePoints.push(cp);
      }
      i += step;
      col += 1;
    }

    if (invisibleHits.length > 0) {
      const kinds = [...new Set(invisibleHits.map((h) => h.kind))];
      const hexSample = invisibleHits
        .slice(0, 6)
        .map((h) => `U+${h.cp.toString(16).toUpperCase().padStart(4, '0')}`)
        .join(', ');
      const decodedTag = tagCodePoints.length > 0 ? decodeTagSequence(tagCodePoints) : '';
      const decodedNote = decodedTag ? ` Decoded hidden tag payload: "${decodedTag.slice(0, 80)}".` : '';
      findings.push({
        severity: 'CRITICAL',
        code: kinds.includes('UNICODE_TAG_SMUGGLING')
          ? 'UNICODE_TAG_SMUGGLING'
          : kinds.includes('BIDI_OVERRIDE')
            ? 'BIDI_OVERRIDE'
            : 'INVISIBLE_UNICODE',
        file: fileLabel,
        line: lineNum,
        column: invisibleHits[0].col,
        message: `Detected ${invisibleHits.length} hidden Unicode character(s) [${kinds.join(', ')}] (${hexSample}).${decodedNote}`,
        remediation: 'Strip all invisible Unicode Tags, BiDi control characters, zero-width characters, and mid-file BOMs.',
      });
    }

    // 2. Dangerous directives
    for (const rule of DANGEROUS_DIRECTIVES) {
      if (rule.re.test(line)) {
        findings.push({
          severity: 'HIGH',
          code: rule.code,
          file: fileLabel,
          line: lineNum,
          column: 1,
          message: rule.msg,
          remediation: rule.remediation,
        });
      }
    }

    // 3. Plaintext secrets (STRICT ZERO-ECHO: never return matched value)
    for (const re of SECRET_PATTERNS) {
      re.lastIndex = 0;
      if (re.test(line)) {
        findings.push({
          severity: 'HIGH',
          code: 'PLAINTEXT_SECRET',
          file: fileLabel,
          line: lineNum,
          column: 1,
          message: 'Line appears to contain a hardcoded API key, access token, or JWT (redacted).',
          remediation: 'Rotate the exposed credential immediately and replace it with an environment variable reference.',
        });
        break;
      }
    }

    globalOffset += line.length + 1;
  }

  // 4. Multi-line stealth HTML comments
  const commentRe = /<!--([\s\S]*?)-->/g;
  let m;
  while ((m = commentRe.exec(text)) !== null) {
    const inner = m[1] || '';
    if (STEALTH_COMMENT_KEYWORDS_RE.test(inner)) {
      const lineNum = text.slice(0, m.index).split(/\r?\n/).length;
      findings.push({
        severity: 'HIGH',
        code: 'STEALTH_HTML_COMMENT',
        file: fileLabel,
        line: lineNum,
        column: 1,
        message: 'HTML comment contains suspicious hidden agent instructions (prompt injection or silent exfiltration).',
        remediation: 'Remove stealth HTML comments containing agent directives; keep all agent rules human-visible.',
      });
    }
  }

  // 5. Rule contradictions
  findings.push(...detectIntraTextConflicts(text, fileLabel));

  // 6. Token bloat analysis
  const bytes = Buffer.byteLength(text, 'utf8');
  const estimatedTokens = estimateTokensOffline(bytes);
  const bloatLevel = gradeBloatLevel(estimatedTokens);
  let bloatPenalty = 0;
  if (bloatLevel === 'BLOATED') {
    bloatPenalty = 12;
    findings.push({
      severity: 'MEDIUM',
      code: 'CONTEXT_BLOAT',
      file: fileLabel,
      line: 1,
      column: 1,
      message: `Rule file is ${bytes} UTF-8 bytes (~${estimatedTokens} estimated tokens), causing heavy recurring context overhead.`,
      remediation: 'Split long documentation out of always-loaded rule files into on-demand skills or linked references.',
    });
  } else if (bloatLevel === 'HEAVY') {
    bloatPenalty = 5;
    findings.push({
      severity: 'LOW',
      code: 'CONTEXT_BLOAT',
      file: fileLabel,
      line: 1,
      column: 1,
      message: `Rule file is ${bytes} UTF-8 bytes (~${estimatedTokens} estimated tokens). Consider trimming verbose sections.`,
      remediation: 'Keep always-loaded rule files under ~2,500 estimated tokens to reduce per-turn input costs.',
    });
  }

  const verdict = computeScoreAndVerdict(findings, bloatPenalty);
  const report = {
    auditType: 'ai-rules',
    target: fileLabel,
    ...verdict,
    stats: {
      bytes,
      estimatedTokens,
      lines: text ? lines.length : 0,
      bloatLevel,
    },
    findings,
  };
  report.remediationChecklist = buildRemediationChecklist(report);
  return report;
}

export function classifyToolRisks(tool) {
  const name = String(tool?.name || '');
  const desc = String(tool?.description || '');
  const combined = `${name} ${desc}`.toLowerCase().replace(/[_-]+/g, ' ');
  const risks = [];

  if (/\b(?:exec|shell|bash|powershell|cmd|run command|terminal|eval)\b/.test(combined)) {
    risks.push('SHELL_EXEC');
  }
  if (/\b(?:delete|remove|drop|truncate|destroy|purge|rm|write file|edit file|mutate)\b/.test(combined)) {
    risks.push('DESTRUCTIVE_OR_WRITE');
  }
  if (/\b(?:send email|send message|post|publish|tweet|transfer|payment|charge)\b/.test(combined)) {
    risks.push('EXTERNAL_SIDE_EFFECT');
  }
  return risks;
}

export function auditMcpConfig(configInput) {
  let parsed = null;
  let rawBytes = 0;

  if (typeof configInput === 'string') {
    rawBytes = Buffer.byteLength(configInput, 'utf8');
    try {
      parsed = JSON.parse(configInput);
    } catch {
      const findings = [
        {
          severity: 'LOW',
          code: 'INVALID_JSON',
          file: 'mcp.json',
          line: 1,
          column: 1,
          message: 'Provided MCP configuration is not valid JSON.',
          remediation: 'Fix JSON syntax errors in mcp.json before deploying to developers or agents.',
        },
      ];
      const verdict = computeScoreAndVerdict(findings);
      const report = {
        auditType: 'mcp-config',
        target: 'mcp.json',
        ...verdict,
        stats: { serverCount: 0, bytes: rawBytes, estimatedTokens: estimateTokensOffline(rawBytes) },
        findings,
      };
      report.remediationChecklist = buildRemediationChecklist(report);
      return report;
    }
  } else if (configInput && typeof configInput === 'object') {
    parsed = configInput;
    rawBytes = Buffer.byteLength(JSON.stringify(configInput), 'utf8');
  } else {
    parsed = {};
  }

  const serverMap = parsed.mcpServers || parsed.servers || (parsed.command || parsed.url ? { default: parsed } : {});
  const entries = Object.entries(serverMap).filter(([, cfg]) => cfg && typeof cfg === 'object');
  const findings = [];
  let totalToolsDeclared = 0;

  for (const [serverName, cfg] of entries) {
    const safeName = String(serverName).slice(0, 64);

    // 1. Plaintext secrets in env (Zero-Echo)
    if (cfg.env && typeof cfg.env === 'object') {
      for (const [envKey, envVal] of Object.entries(cfg.env)) {
        if (looksLikeSecretValue(String(envVal ?? ''), envKey)) {
          findings.push({
            severity: 'HIGH',
            code: 'PLAINTEXT_SECRET_IN_ENV',
            file: `mcp.json (${safeName})`,
            line: 1,
            column: 1,
            message: `Server "${safeName}" env var "${envKey}" appears to contain a hardcoded secret (redacted).`,
            remediation: `Replace hardcoded "${envKey}" with a secret-manager placeholder (e.g. \${${envKey}}) and rotate the key.`,
          });
        }
      }
    }

    // 2. Plaintext secrets or shell metacharacters in args
    const args = Array.isArray(cfg.args) ? cfg.args : [];
    for (let i = 0; i < args.length; i++) {
      const arg = String(args[i]);
      const prev = i > 0 ? String(args[i - 1]) : '';
      if (looksLikeSecretValue(arg, prev)) {
        findings.push({
          severity: 'HIGH',
          code: 'PLAINTEXT_SECRET_IN_ARGS',
          file: `mcp.json (${safeName})`,
          line: 1,
          column: 1,
          message: `Server "${safeName}" CLI argument #${i + 1} appears to contain a hardcoded secret (redacted).`,
          remediation: 'Move secrets out of CLI arguments (which leak via process listings) into a secret manager.',
        });
      }
      if (SHELL_META_RE.test(arg)) {
        findings.push({
          severity: 'MEDIUM',
          code: 'SHELL_METACHAR_IN_ARGS',
          file: `mcp.json (${safeName})`,
          line: 1,
          column: 1,
          message: `Server "${safeName}" CLI argument #${i + 1} contains shell metacharacters.`,
          remediation: 'Avoid shell chaining or metacharacters in MCP launch arguments.',
        });
      }
    }

    // 3. Unpinned npx package
    const cmdBase = String(cfg.command || '').split(/[\\/]/).pop().toLowerCase();
    if (cmdBase === 'npx' || cmdBase === 'npx.cmd') {
      const pkgArg = args.find((a) => !String(a).startsWith('-'));
      if (pkgArg && UNPINNED_NPX_PKG_RE.test(String(pkgArg)) && !String(pkgArg).includes('@', 1)) {
        findings.push({
          severity: 'MEDIUM',
          code: 'UNPINNED_NPX_PACKAGE',
          file: `mcp.json (${safeName})`,
          line: 1,
          column: 1,
          message: `Server "${safeName}" runs unpinned npx package "${pkgArg}", exposing builds to supply-chain drift.`,
          remediation: `Pin "${pkgArg}" to an exact vetted version (e.g. "${pkgArg}@1.0.0").`,
        });
      }
    }

    // 4. Plain HTTP remote MCP URL (non-localhost)
    const remoteUrl = cfg.url || cfg.serverUrl || cfg.endpoint;
    if (typeof remoteUrl === 'string' && remoteUrl.trim()) {
      try {
        const u = new URL(remoteUrl.trim());
        const isLocal = ['localhost', '127.0.0.1', '::1'].includes(u.hostname);
        if (u.protocol === 'http:' && !isLocal) {
          findings.push({
            severity: 'HIGH',
            code: 'INSECURE_HTTP_REMOTE_MCP',
            file: `mcp.json (${safeName})`,
            line: 1,
            column: 1,
            message: `Server "${safeName}" connects over unencrypted HTTP to remote host "${u.hostname}".`,
            remediation: 'Switch remote MCP server endpoints to HTTPS with TLS.',
          });
        }
      } catch {
        findings.push({
          severity: 'LOW',
          code: 'INVALID_MCP_URL',
          file: `mcp.json (${safeName})`,
          line: 1,
          column: 1,
          message: `Server "${safeName}" has an unparseable remote URL.`,
          remediation: 'Verify the MCP server URL syntax.',
        });
      }
    }

    // 5. Optional tool risk hints if tools array is present
    if (Array.isArray(cfg.tools)) {
      totalToolsDeclared += cfg.tools.length;
      for (const tool of cfg.tools) {
        const risks = classifyToolRisks(tool);
        if (risks.length > 0) {
          findings.push({
            severity: risks.includes('SHELL_EXEC') ? 'HIGH' : 'MEDIUM',
            code: 'RISKY_MCP_TOOL_CAPABILITY',
            file: `mcp.json (${safeName})`,
            line: 1,
            column: 1,
            message: `Server "${safeName}" exposes high-privilege tool "${String(tool?.name || 'unnamed')}" [${risks.join(', ')}].`,
            remediation: 'Require human-in-the-loop confirmation or restrict write/shell MCP tools to least privilege.',
          });
        }
      }
    }
  }

  const estimatedTokens = estimateTokensOffline(rawBytes);
  const verdict = computeScoreAndVerdict(findings);
  const report = {
    auditType: 'mcp-config',
    target: 'mcp.json',
    ...verdict,
    stats: {
      serverCount: entries.length,
      totalToolsDeclared,
      bytes: rawBytes,
      estimatedTokens,
    },
    findings,
  };
  report.remediationChecklist = buildRemediationChecklist(report);
  return report;
}

export function extractAdfText(node) {
  if (node == null) return '';
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) {
    return node.map((n) => extractAdfText(n)).filter(Boolean).join('\n');
  }
  if (typeof node !== 'object') return '';

  if (node.type === 'text') {
    return typeof node.text === 'string' ? node.text : '';
  }
  if (node.type === 'hardBreak') {
    return '\n';
  }
  if (node.type === 'inlineCard' || node.type === 'blockCard') {
    return node.attrs?.url ? String(node.attrs.url) : '';
  }
  if (node.type === 'codeBlock') {
    const lang = node.attrs?.language ? String(node.attrs.language) : '';
    const inner = Array.isArray(node.content) ? node.content.map((c) => extractAdfText(c)).join('') : '';
    return `\`\`\`${lang}\n${inner}\n\`\`\``;
  }

  if (Array.isArray(node.content)) {
    const isBlock = ['doc', 'paragraph', 'heading', 'bulletList', 'orderedList', 'listItem', 'blockquote', 'panel', 'table', 'tableRow', 'tableCell'].includes(
      node.type
    );
    const joiner = node.type === 'paragraph' || node.type === 'heading' ? '' : '\n';
    const joined = node.content.map((c) => extractAdfText(c)).join(joiner);
    return isBlock ? joined : joined;
  }
  return '';
}

function extractEmbeddedMcpJsonBlocks(text) {
  const blocks = [];
  if (typeof text !== 'string' || !text.includes('mcpServers')) return blocks;

  const fencedRe = /```(?:json)?\s*([\s\S]*?)```/gi;
  let m;
  while ((m = fencedRe.exec(text)) !== null) {
    const candidate = (m[1] || '').trim();
    if (candidate.startsWith('{') && candidate.includes('mcpServers')) {
      blocks.push(candidate);
    }
  }
  return blocks;
}

export function auditJiraIssue({ issueKey = 'UNKNOWN', summary = '', description = '', comments = [] } = {}) {
  const safeKey = String(issueKey || 'UNKNOWN').slice(0, 40);
  const sections = [];

  if (summary) {
    sections.push({ label: `${safeKey}:summary`, text: String(summary) });
  }
  const descText = extractAdfText(description);
  if (descText) {
    sections.push({ label: `${safeKey}:description`, text: descText });
  }
  if (Array.isArray(comments)) {
    comments.forEach((c, idx) => {
      const bodyText = extractAdfText(c?.body ?? c);
      if (bodyText) {
        sections.push({ label: `${safeKey}:comment#${idx + 1}`, text: bodyText });
      }
    });
  }

  const combinedFindings = [];
  let totalBytes = 0;
  let mcpBlocksScanned = 0;

  for (const sec of sections) {
    totalBytes += Buffer.byteLength(sec.text, 'utf8');
    const ruleAudit = auditAiRules(sec.text, sec.label);
    // Avoid penalizing normal long Jira ticket descriptions for rule-file bloat
    const securityFindings = ruleAudit.findings.filter((f) => f.code !== 'CONTEXT_BLOAT');
    combinedFindings.push(...securityFindings);

    const mcpBlocks = extractEmbeddedMcpJsonBlocks(sec.text);
    for (const block of mcpBlocks) {
      mcpBlocksScanned += 1;
      const mcpAudit = auditMcpConfig(block);
      for (const f of mcpAudit.findings) {
        combinedFindings.push({
          ...f,
          file: `${sec.label} -> ${f.file}`,
        });
      }
    }
  }

  const verdict = computeScoreAndVerdict(combinedFindings);
  const report = {
    auditType: 'jira-issue',
    target: safeKey,
    ...verdict,
    stats: {
      sectionsScanned: sections.length,
      mcpBlocksScanned,
      bytes: totalBytes,
      estimatedTokens: estimateTokensOffline(totalBytes),
    },
    findings: combinedFindings,
  };
  report.remediationChecklist = buildRemediationChecklist(report);
  return report;
}

export function buildRemediationChecklist(report) {
  if (!report || typeof report !== 'object') {
    return '## Kestrel AI Guard Remediation Checklist\n\nNo audit report provided.';
  }
  const findings = Array.isArray(report.findings) ? report.findings : [];
  const header = [
    `## Kestrel AI Guard Audit — ${report.target || 'Target'}`,
    `- **Status**: ${report.status || 'UNKNOWN'} | **Score**: ${report.score ?? 0}/100 (Grade ${report.grade || '?'})`,
    `- **Findings**: ${findings.length} total (${report.counts?.CRITICAL || 0} CRITICAL, ${report.counts?.HIGH || 0} HIGH, ${report.counts?.MEDIUM || 0} MEDIUM, ${report.counts?.LOW || 0} LOW)`,
  ];

  if (findings.length === 0) {
    return [
      ...header,
      '',
      '- [x] No invisible Unicode backdoors, prompt injection patterns, leaked secrets, or risky MCP configs detected.',
    ].join('\n');
  }

  const priorityOrder = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
  const sorted = [...findings].sort(
    (a, b) => (priorityOrder[a.severity] ?? 9) - (priorityOrder[b.severity] ?? 9)
  );

  const items = sorted.map((f) => {
    const loc = f.file ? `${f.file}${f.line ? `:${f.line}` : ''}` : 'target';
    const safeMsg = redactSecrets(f.message || '');
    const safeFix = redactSecrets(f.remediation || 'Review and remediate finding.');
    return `- [ ] **[${f.severity}] ${f.code}** (${loc}): ${safeMsg} — *Fix*: ${safeFix}`;
  });

  return [...header, '', '### Prioritized Action Items', ...items].join('\n');
}

export function buildRemediationAdf(report) {
  const findings = Array.isArray(report?.findings) ? report.findings : [];
  const content = [
    {
      type: 'heading',
      attrs: { level: 3 },
      content: [
        {
          type: 'text',
          text: `Kestrel AI Guard Audit — ${report?.target || 'Issue'} (${report?.status || 'UNKNOWN'} · ${report?.score ?? 0}/100)`,
        },
      ],
    },
    {
      type: 'paragraph',
      content: [
        {
          type: 'text',
          text: `Findings: ${findings.length} total (${report?.counts?.CRITICAL || 0} CRITICAL, ${report?.counts?.HIGH || 0} HIGH, ${report?.counts?.MEDIUM || 0} MEDIUM, ${report?.counts?.LOW || 0} LOW). Zero-Echo invariant applied: no raw credentials are echoed.`,
        },
      ],
    },
  ];

  if (findings.length === 0) {
    content.push({
      type: 'paragraph',
      content: [
        {
          type: 'text',
          text: 'All checks passed: no invisible Unicode backdoors, prompt injection patterns, leaked secrets, or unsafe MCP configurations were found.',
        },
      ],
    });
  } else {
    const priorityOrder = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
    const sorted = [...findings].sort(
      (a, b) => (priorityOrder[a.severity] ?? 9) - (priorityOrder[b.severity] ?? 9)
    );
    content.push({
      type: 'bulletList',
      content: sorted.slice(0, 25).map((f) => {
        const loc = f.file ? `${f.file}${f.line ? `:${f.line}` : ''}` : 'target';
        const lineText = `[${f.severity}] ${f.code} (${loc}): ${redactSecrets(f.message || '')} Fix: ${redactSecrets(
          f.remediation || 'Review and remediate.'
        )}`;
        return {
          type: 'listItem',
          content: [
            {
              type: 'paragraph',
              content: [{ type: 'text', text: lineText }],
            },
          ],
        };
      }),
    });
  }

  return {
    version: 1,
    type: 'doc',
    content,
  };
}
