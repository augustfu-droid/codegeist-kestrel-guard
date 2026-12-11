/**
 * Testable business handlers for Kestrel AI Guard (Rovo Agent, Rovo MCP, Jira UI Kit 2 Panel).
 * Accepts an optional injected `jiraClient` so all handlers can be unit-tested offline.
 */
import {
  auditAiRules,
  auditJiraIssue,
  auditMcpConfig,
  buildRemediationAdf,
  buildRemediationChecklist,
} from './core/guard-engine.mjs';

export function handleAuditAiRules(payload = {}) {
  const content = typeof payload?.content === 'string' ? payload.content : '';
  const fileName = typeof payload?.fileName === 'string' && payload.fileName.trim() ? payload.fileName.trim() : 'AGENTS.md';
  return auditAiRules(content, fileName);
}

export function handleAuditMcpConfig(payload = {}) {
  const configJson = payload?.configJson ?? payload?.content ?? '';
  return auditMcpConfig(configJson);
}

export async function handleAuditJiraIssue(payload = {}, context = {}, jiraClient) {
  const issueKey = String(
    payload?.issueKey || context?.extension?.issue?.key || context?.jira?.issueKey || ''
  ).trim();

  if (!issueKey) {
    return {
      error: 'Missing issueKey. Provide a Jira issue key such as DEV-42.',
      status: 'ERROR',
      score: 0,
      findings: [],
    };
  }
  if (!jiraClient || typeof jiraClient.getIssue !== 'function') {
    throw new Error('jiraClient.getIssue is required');
  }

  const issueData = await jiraClient.getIssue(issueKey);
  const fields = issueData?.fields || {};
  const comments = Array.isArray(fields?.comment?.comments) ? fields.comment.comments : [];

  return auditJiraIssue({
    issueKey: issueData?.key || issueKey,
    summary: fields.summary || '',
    description: fields.description || '',
    comments,
  });
}

export function handleGenerateFixPlan(payload = {}) {
  let report = payload?.auditSummaryJson ?? payload;
  if (typeof report === 'string') {
    try {
      report = JSON.parse(report);
    } catch {
      return {
        error: 'Invalid auditSummaryJson string.',
        markdown: 'Unable to parse audit summary JSON.',
      };
    }
  }
  return {
    target: report?.target || 'Target',
    status: report?.status || 'UNKNOWN',
    score: report?.score ?? 0,
    markdown: buildRemediationChecklist(report),
    adf: buildRemediationAdf(report),
  };
}

export async function handlePostJiraAuditComment(payload = {}, context = {}, jiraClient) {
  const issueKey = String(
    payload?.issueKey || context?.extension?.issue?.key || context?.jira?.issueKey || ''
  ).trim();

  if (!issueKey) {
    return { ok: false, error: 'Missing issueKey.' };
  }
  if (!jiraClient || typeof jiraClient.postComment !== 'function') {
    throw new Error('jiraClient.postComment is required');
  }

  let report = payload?.auditSummaryJson ?? payload?.report;
  if (typeof report === 'string') {
    try {
      report = JSON.parse(report);
    } catch {
      return { ok: false, error: 'Invalid auditSummaryJson string.' };
    }
  }

  if (!report && typeof jiraClient.getIssue === 'function') {
    report = await handleAuditJiraIssue({ issueKey }, context, jiraClient);
  }

  const adfBody = buildRemediationAdf(report || { target: issueKey, status: 'CLEAN', score: 100, findings: [] });
  const res = await jiraClient.postComment(issueKey, adfBody);
  return {
    ok: true,
    issueKey,
    commentId: res?.id || null,
    status: report?.status || 'CLEAN',
    score: report?.score ?? 100,
    findingCount: Array.isArray(report?.findings) ? report.findings.length : 0,
  };
}
