import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Badge,
  Box,
  Button,
  Code,
  Heading,
  Inline,
  Lozenge,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Strong,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Text,
  TextArea,
  useProductContext,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const MODE_OPTIONS = [
  { label: 'AI Rule File (CLAUDE.md / AGENTS.md / .cursorrules)', value: 'rules' },
  { label: 'MCP Configuration (mcp.json)', value: 'mcp' },
];

function statusAppearance(status) {
  if (status === 'CLEAN') return 'success';
  if (status === 'WARN') return 'moved';
  return 'removed';
}

function severityAppearance(severity) {
  if (severity === 'CRITICAL' || severity === 'HIGH') return 'removed';
  if (severity === 'MEDIUM') return 'moved';
  return 'default';
}

function FindingsList({ findings }) {
  if (!Array.isArray(findings) || findings.length === 0) {
    return (
      <SectionMessage appearance="success" title="No security or AI-hygiene issues found">
        <Text>
          Zero invisible Unicode backdoors, prompt injection patterns, leaked credentials, or risky MCP settings detected.
        </Text>
      </SectionMessage>
    );
  }

  return (
    <Stack space="space.100">
      {findings.slice(0, 20).map((item, idx) => (
        <Box key={`${item.code}-${idx}`} padding="space.100">
          <Stack space="space.050">
            <Inline space="space.100" alignBlock="center">
              <Lozenge appearance={severityAppearance(item.severity)}>{item.severity}</Lozenge>
              <Code>{item.code}</Code>
              {item.file ? (
                <Text>
                  {item.file}
                  {item.line ? `:${item.line}` : ''}
                </Text>
              ) : null}
            </Inline>
            <Text>{item.message}</Text>
            {item.remediation ? (
              <Text>
                <Strong>Fix:</Strong> {item.remediation}
              </Text>
            ) : null}
          </Stack>
        </Box>
      ))}
    </Stack>
  );
}

const App = () => {
  const context = useProductContext();
  const issueKey = context?.extension?.issue?.key || '';

  const [issueReport, setIssueReport] = useState(null);
  const [loadingIssue, setLoadingIssue] = useState(true);
  const [issueError, setIssueError] = useState('');

  const [postingComment, setPostingComment] = useState(false);
  const [commentNotice, setCommentNotice] = useState('');

  const [snippetMode, setSnippetMode] = useState(MODE_OPTIONS[0]);
  const [snippetText, setSnippetText] = useState('');
  const [snippetReport, setSnippetReport] = useState(null);
  const [auditingSnippet, setAuditingSnippet] = useState(false);

  const runIssueScan = async () => {
    setLoadingIssue(true);
    setIssueError('');
    setCommentNotice('');
    try {
      const result = await invoke('scanCurrentIssue');
      if (result?.error) {
        setIssueError(result.error);
      } else {
        setIssueReport(result);
      }
    } catch (err) {
      setIssueError(err?.message || 'Unable to scan this Jira issue.');
    } finally {
      setLoadingIssue(false);
    }
  };

  useEffect(() => {
    runIssueScan();
  }, [issueKey]);

  const handlePostChecklist = async () => {
    if (!issueReport) return;
    setPostingComment(true);
    setCommentNotice('');
    try {
      const res = await invoke('postAuditComment', {
        issueKey: issueReport.target || issueKey,
        report: issueReport,
      });
      if (res?.ok) {
        setCommentNotice(`Posted Zero-Echo remediation checklist to ${res.issueKey} (${res.findingCount} finding(s)).`);
      } else {
        setIssueError(res?.error || 'Failed to post Jira comment.');
      }
    } catch (err) {
      setIssueError(err?.message || 'Failed to post Jira comment.');
    } finally {
      setPostingComment(false);
    }
  };

  const handleAuditSnippet = async () => {
    if (!snippetText.trim()) return;
    setAuditingSnippet(true);
    try {
      const modeVal = snippetMode?.value || 'rules';
      const res = await invoke('auditCustomSnippet', {
        mode: modeVal,
        content: snippetText,
        fileName: modeVal === 'mcp' ? 'mcp.json' : 'CLAUDE.md',
      });
      setSnippetReport(res);
    } catch (err) {
      setIssueError(err?.message || 'Snippet audit failed.');
    } finally {
      setAuditingSnippet(false);
    }
  };

  return (
    <Stack space="space.200">
      <Inline spread="space-between" alignBlock="center">
        <Heading as="h3">Kestrel AI Guard</Heading>
        {issueReport ? (
          <Inline space="space.100" alignBlock="center">
            <Lozenge appearance={statusAppearance(issueReport.status)}>
              {issueReport.status}
            </Lozenge>
            <Badge appearance={issueReport.score >= 90 ? 'added' : 'important'}>
              {issueReport.score}/100 ({issueReport.grade})
            </Badge>
          </Inline>
        ) : null}
      </Inline>

      <Tabs id="kestrel-guard-tabs">
        <TabList>
          <Tab>Jira Issue Audit</Tab>
          <Tab>Quick Snippet Audit</Tab>
        </TabList>

        <TabPanel>
          <Box paddingBlockStart="space.150">
            <Stack space="space.150">
              {loadingIssue ? (
                <Inline space="space.100" alignBlock="center">
                  <Spinner size="small" />
                  <Text>Scanning Jira summary, ADF description, comments, and embedded mcp.json blocks...</Text>
                </Inline>
              ) : null}

              {issueError ? (
                <SectionMessage appearance="error" title="Audit Error">
                  <Text>{issueError}</Text>
                </SectionMessage>
              ) : null}

              {commentNotice ? (
                <SectionMessage appearance="confirmation" title="Checklist Posted">
                  <Text>{commentNotice}</Text>
                </SectionMessage>
              ) : null}

              {issueReport && !loadingIssue ? (
                <Stack space="space.150">
                  <Inline space="space.150">
                    <Text>
                      <Strong>Issue:</Strong> {issueReport.target}
                    </Text>
                    <Text>
                      <Strong>Sections:</Strong> {issueReport.stats?.sectionsScanned ?? 0}
                    </Text>
                    <Text>
                      <Strong>MCP Blocks:</Strong> {issueReport.stats?.mcpBlocksScanned ?? 0}
                    </Text>
                    <Text>
                      <Strong>Est. Tokens:</Strong> ~{issueReport.stats?.estimatedTokens ?? 0}
                    </Text>
                  </Inline>

                  <Inline space="space.100">
                    <Button appearance="default" onClick={runIssueScan}>
                      Re-scan Issue
                    </Button>
                    <Button
                      appearance="primary"
                      isDisabled={postingComment}
                      onClick={handlePostChecklist}
                    >
                      {postingComment ? 'Posting...' : 'Post Remediation Checklist to Issue'}
                    </Button>
                  </Inline>

                  <FindingsList findings={issueReport.findings} />
                </Stack>
              ) : null}
            </Stack>
          </Box>
        </TabPanel>

        <TabPanel>
          <Box paddingBlockStart="space.150">
            <Stack space="space.150">
              <Text>
                Paste any <Code>CLAUDE.md</Code>, <Code>AGENTS.md</Code>, <Code>.cursorrules</Code>, or{' '}
                <Code>mcp.json</Code> snippet for instant Zero-Echo auditing inside Jira.
              </Text>
              <Select
                inputId="snippet-mode"
                options={MODE_OPTIONS}
                value={snippetMode}
                onChange={(opt) => setSnippetMode(opt)}
              />
              <TextArea
                id="snippet-input"
                placeholder="Paste AI rule file or mcp.json content here..."
                minimumRows={5}
                value={snippetText}
                onChange={(e) => setSnippetText(e?.target?.value ?? '')}
              />
              <Inline space="space.100">
                <Button
                  appearance="primary"
                  isDisabled={auditingSnippet || !snippetText.trim()}
                  onClick={handleAuditSnippet}
                >
                  {auditingSnippet ? 'Auditing...' : 'Run Deterministic Audit'}
                </Button>
              </Inline>

              {snippetReport ? (
                <Stack space="space.100">
                  <Inline space="space.100" alignBlock="center">
                    <Lozenge appearance={statusAppearance(snippetReport.status)}>
                      {snippetReport.status}
                    </Lozenge>
                    <Text>
                      <Strong>Score:</Strong> {snippetReport.score}/100 (Grade {snippetReport.grade}) ·{' '}
                      ~{snippetReport.stats?.estimatedTokens ?? 0} est. tokens
                    </Text>
                  </Inline>
                  <FindingsList findings={snippetReport.findings} />
                </Stack>
              ) : null}
            </Stack>
          </Box>
        </TabPanel>
      </Tabs>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
