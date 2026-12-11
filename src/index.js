import Resolver from '@forge/resolver';
import api, { route } from '@forge/api';
import {
  handleAuditAiRules,
  handleAuditJiraIssue,
  handleAuditMcpConfig,
  handleGenerateFixPlan,
  handlePostJiraAuditComment,
} from './handlers.mjs';

function createForgeJiraClient() {
  return {
    async getIssue(issueKey) {
      const response = await api
        .asUser()
        .requestJira(route`/rest/api/3/issue/${issueKey}?fields=summary,description,comment`, {
          headers: { Accept: 'application/json' },
        });
      if (!response.ok) {
        const errText = await response.text();
        throw new Error(`Jira API GET issue ${issueKey} failed (${response.status}): ${errText.slice(0, 200)}`);
      }
      return response.json();
    },

    async postComment(issueKey, adfBody) {
      const response = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ body: adfBody }),
      });
      if (!response.ok) {
        const errText = await response.text();
        throw new Error(`Jira API POST comment ${issueKey} failed (${response.status}): ${errText.slice(0, 200)}`);
      }
      return response.json();
    },
  };
}

const resolver = new Resolver();
const jiraClient = createForgeJiraClient();

resolver.define('scanCurrentIssue', async ({ context }) => {
  return handleAuditJiraIssue({}, context, jiraClient);
});

resolver.define('auditCustomSnippet', async ({ payload }) => {
  const mode = payload?.mode === 'mcp' ? 'mcp' : 'rules';
  if (mode === 'mcp') {
    return handleAuditMcpConfig({ configJson: payload?.content || '' });
  }
  return handleAuditAiRules({
    content: payload?.content || '',
    fileName: payload?.fileName || 'CLAUDE.md',
  });
});

resolver.define('postAuditComment', async ({ payload, context }) => {
  return handlePostJiraAuditComment(payload || {}, context, jiraClient);
});

export const panelHandler = resolver.getDefinitions();

export async function auditRulesAction(payload) {
  return handleAuditAiRules(payload);
}

export async function auditMcpAction(payload) {
  return handleAuditMcpConfig(payload);
}

export async function auditJiraIssueAction(payload, context) {
  return handleAuditJiraIssue(payload, context, jiraClient);
}

export async function fixPlanAction(payload) {
  return handleGenerateFixPlan(payload);
}

export async function postCommentAction(payload, context) {
  return handlePostJiraAuditComment(payload, context, jiraClient);
}
