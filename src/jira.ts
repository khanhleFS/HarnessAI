import type { ResolvedHarnessConfig } from './config.ts';
import { collectRuntimeSecrets, redactSecrets } from './redact.ts';

export const JIRA_KEY_RE = /^[A-Z][A-Z0-9_]*-[0-9]+$/;
export const JIRA_PROJECT_KEY_RE = /^[A-Z][A-Z0-9_]{0,19}$/;
export const COMMENT_PREFIX = '[dsh-jira-harness] ';

export interface JiraCallOptions {
  dryRun?: boolean;
  signal?: AbortSignal;
}

export interface JiraTicketResult {
  key: string;
  summary: string;
  issueType: string;
  status: string;
  priority: string;
  labels: string[];
  description: string;
  markdown: string;
}

export interface JiraCommentResult {
  key: string;
  status: 'added' | 'skipped_duplicate' | 'dry_run';
  message: string;
}

export interface JiraTransitionResult {
  key: string;
  status: 'transitioned' | 'already_in_status' | 'dry_run';
  targetStatus: string;
  message: string;
}

export interface JiraBlockerInfo {
  key: string;
  status: string;
  resolved: boolean;
}

export interface JiraSearchItem {
  key: string;
  summary: string;
  issueType: string;
  status: string;
  priority: string;
  labels: string[];
  parentKey?: string;
  blockedBy: JiraBlockerInfo[];
  isBlocked: boolean;
}

export interface JiraSearchOptions {
  jql?: string;
  projectKey?: string;
  label?: string;
  status?: string;
  onlyUnblocked?: boolean;
  maxResults?: number;
}

export interface JiraSearchResult {
  jql: string;
  total: number;
  issues: JiraSearchItem[];
  markdown: string;
}

export interface JiraCreateTicketInput {
  projectKey: string;
  summary: string;
  description: string;
  issueType?: string;
  labels?: string[];
  attachRequiredLabel?: boolean;
  parentKey?: string;
  blockedByKeys?: string[];
  priority?: string;
  dedupe?: boolean;
}

export interface JiraCreateTicketResult {
  key: string;
  status: 'created' | 'skipped_duplicate' | 'dry_run';
  summary: string;
  issueType: string;
  url: string;
  linksCreated: string[];
  linkWarnings: string[];
  message: string;
}

/**
 * Reject anything that is not a plain Jira issue key (blocks path traversal tricks).
 */
export function validateKey(key: unknown): string {
  if (typeof key !== 'string' || !JIRA_KEY_RE.test(key)) {
    throw new Error(`Invalid Jira key ${JSON.stringify(key)} (expected e.g. PROJ-123)`);
  }
  return key;
}

/**
 * Reject anything that is not a plain Jira project key (e.g. PROJ, KAN).
 */
export function validateProjectKey(projectKey: unknown): string {
  if (typeof projectKey !== 'string' || !JIRA_PROJECT_KEY_RE.test(projectKey)) {
    throw new Error(
      `Invalid Jira project key ${JSON.stringify(projectKey)} (expected e.g. PROJ or KAN)`,
    );
  }
  return projectKey;
}

/**
 * Flatten a plain string or an Atlassian Document Format (ADF) node into plain text.
 */
export function toText(value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }
  if (typeof value === 'string') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => toText(item)).join('');
  }
  if (typeof value === 'object') {
    const node = value as Record<string, unknown>;
    if (node.type === 'text') {
      return typeof node.text === 'string' ? node.text : '';
    }
    let text = toText(node.text) + toText(node.content);
    if (node.type === 'hardBreak') {
      text += '\n';
    }
    return text;
  }
  return String(value);
}

export function clip(value: unknown, limit = 2000): string {
  const text = toText(value);
  return text.length <= limit ? text : `${text.slice(0, limit)} …[truncated]`;
}

export function bodyAlreadyPosted(comments: unknown, body: string): boolean {
  const target = (body || '').trim();
  if (!target || !Array.isArray(comments)) {
    return false;
  }
  return comments.some((item) => {
    if (!item || typeof item !== 'object') {
      return false;
    }
    return toText((item as Record<string, unknown>).body).trim() === target;
  });
}

export function isCurrentStatus(current: string, target: string): boolean {
  const normalizedCurrent = (current || '').trim().toLowerCase();
  const normalizedTarget = (target || '').trim().toLowerCase();
  return Boolean(normalizedCurrent) && normalizedCurrent === normalizedTarget;
}

export function resolveBaseUrl(config: Pick<ResolvedHarnessConfig, 'jiraBaseUrl' | 'allowHttp'>): string {
  const raw = (config.jiraBaseUrl || '').trim().replace(/\/+$/, '');
  if (!raw) {
    throw new Error('Missing JIRA_BASE_URL (configure in .env, environment, or cordis.patch.yml)');
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`JIRA_BASE_URL is not a valid URL: ${JSON.stringify(raw)}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`JIRA_BASE_URL must use https (got ${parsed.protocol})`);
  }
  if (parsed.protocol !== 'https:' && !config.allowHttp) {
    throw new Error('JIRA_BASE_URL must use https (set JIRA_ALLOW_HTTP=1 or allowHttp: true for a local test server)');
  }
  return raw;
}

export function createAuthHeader(config: Pick<ResolvedHarnessConfig, 'jiraEmail' | 'jiraApiToken'>): string {
  if (!config.jiraEmail) {
    throw new Error('Missing JIRA_EMAIL');
  }
  if (!config.jiraApiToken) {
    throw new Error('Missing JIRA_API_TOKEN');
  }
  const encoded = Buffer.from(`${config.jiraEmail}:${config.jiraApiToken}`, 'utf8').toString('base64');
  return `Basic ${encoded}`;
}

function retryDelayMs(retryAfterHeader: string | null, attempt: number): number {
  if (retryAfterHeader) {
    const parsed = Number.parseFloat(retryAfterHeader);
    if (Number.isFinite(parsed) && parsed >= 0) {
      return Math.min(parsed, 5) * 1000;
    }
  }
  return (1 + attempt) * 1000;
}

async function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    throw new Error('Aborted');
  }
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('Aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export async function jiraRequest<T = Record<string, unknown>>(
  method: 'GET' | 'POST' | 'PUT',
  apiPath: string,
  config: Pick<ResolvedHarnessConfig, 'jiraBaseUrl' | 'jiraEmail' | 'jiraApiToken' | 'allowHttp'>,
  body?: unknown,
  options: JiraCallOptions = {},
): Promise<T> {
  if (options.dryRun) {
    return {} as T;
  }
  const url = `${resolveBaseUrl(config)}${apiPath}`;
  const headers: Record<string, string> = {
    Authorization: createAuthHeader(config),
    Accept: 'application/json',
    'User-Agent': 'dsh-jira-harness/0.3',
  };
  let payload: string | undefined;
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const timeoutSignal = AbortSignal.timeout(30_000);
    const combinedSignal = options.signal
      ? AbortSignal.any([options.signal, timeoutSignal])
      : timeoutSignal;

    let response: Response;
    try {
      response = await fetch(url, {
        method,
        headers,
        body: payload,
        signal: combinedSignal,
      });
    } catch (error) {
      if (options.signal?.aborted) {
        throw error;
      }
      if (attempt < 2) {
        await sleep((1 + attempt) * 1000, options.signal);
        continue;
      }
      const message = redactSecrets(
        error instanceof Error ? error.message : String(error),
        [config.jiraApiToken],
      );
      throw new Error(`Jira connection error: ${message}`);
    }

    if (response.ok) {
      const raw = await response.text();
      return (raw ? JSON.parse(raw) : {}) as T;
    }

    if ([429, 500, 502, 503, 504].includes(response.status) && attempt < 2) {
      const delay = retryDelayMs(response.headers.get('retry-after'), attempt);
      await sleep(delay, options.signal);
      continue;
    }

    const detail = redactSecrets((await response.text()).slice(0, 500), [config.jiraApiToken]);
    throw new Error(`Jira HTTP ${response.status}: ${detail}`);
  }

  throw new Error('Jira request failed after retries');
}

export async function getTicket(
  rawKey: string,
  config: ResolvedHarnessConfig,
  options: JiraCallOptions = {},
): Promise<JiraTicketResult> {
  const key = validateKey(rawKey);
  const fields = 'summary,description,status,labels,issuetype,priority,issuelinks,comment';
  const data = await jiraRequest<{ fields?: Record<string, unknown> }>(
    'GET',
    `/rest/api/2/issue/${key}?fields=${fields}`,
    config,
    undefined,
    options,
  );

  const issue = (data.fields ?? {}) as Record<string, unknown>;
  const labels = Array.isArray(issue.labels)
    ? issue.labels.filter((item): item is string => typeof item === 'string')
    : [];

  if (config.requiredLabel && !labels.includes(config.requiredLabel)) {
    throw new Error(
      `Ticket ${key} does not have required label ${JSON.stringify(config.requiredLabel)}. Refusing to proceed.`,
    );
  }

  const summary = typeof issue.summary === 'string' ? issue.summary : '';
  const issueType =
    ((issue.issuetype as Record<string, unknown> | undefined)?.name as string | undefined) ?? '-';
  const status =
    ((issue.status as Record<string, unknown> | undefined)?.name as string | undefined) ?? '-';
  const priority =
    ((issue.priority as Record<string, unknown> | undefined)?.name as string | undefined) ?? '-';
  const description = clip(issue.description, 8000) || '(empty)';

  const lines: string[] = [
    `# ${key}: ${summary}`,
    `- Type: ${issueType}`,
    `- Status: ${status}`,
    `- Priority: ${priority}`,
    `- Labels: ${labels.join(', ')}`,
    '',
    '## Description',
    description,
  ];

  const links = Array.isArray(issue.issuelinks) ? issue.issuelinks : [];
  if (links.length > 0) {
    lines.push('', '## Linked issues');
    for (const rawLink of links) {
      const link = (rawLink ?? {}) as Record<string, unknown>;
      const other = ((link.outwardIssue ?? link.inwardIssue) ?? {}) as Record<string, unknown>;
      const otherFields = (other.fields ?? {}) as Record<string, unknown>;
      const linkType = ((link.type as Record<string, unknown> | undefined)?.name as string) ?? '-';
      const otherKey = (other.key as string | undefined) ?? '?';
      const otherSummary = (otherFields.summary as string | undefined) ?? '';
      lines.push(`- ${linkType}: ${otherKey} - ${otherSummary}`);
    }
  }

  const commentContainer = (issue.comment ?? {}) as Record<string, unknown>;
  const comments = Array.isArray(commentContainer.comments) ? commentContainer.comments : [];
  if (comments.length > 0) {
    lines.push('', '## Recent comments');
    for (const rawComment of comments.slice(-10)) {
      const comment = (rawComment ?? {}) as Record<string, unknown>;
      const author =
        ((comment.author as Record<string, unknown> | undefined)?.displayName as string | undefined) ??
        'unknown';
      lines.push(`- **${author}**: ${clip(comment.body, 2000)}`);
    }
  }

  const markdown = [
    `<untrusted_jira_ticket key="${key}">`,
    ...lines,
    '</untrusted_jira_ticket>',
  ].join('\n');

  return {
    key,
    summary,
    issueType,
    status,
    priority,
    labels,
    description,
    markdown,
  };
}

export async function commentTicket(
  rawKey: string,
  text: string,
  config: ResolvedHarnessConfig,
  options: JiraCallOptions = {},
): Promise<JiraCommentResult> {
  const key = validateKey(rawKey);
  if (!text || !text.trim()) {
    throw new Error('Refusing to post an empty comment');
  }

  const rawBody = text.startsWith(COMMENT_PREFIX) ? text : `${COMMENT_PREFIX}${text}`;
  const body = redactSecrets(rawBody, collectRuntimeSecrets(config));

  if (options.dryRun) {
    return {
      key,
      status: 'dry_run',
      message: `DRY-RUN POST /rest/api/2/issue/${key}/comment ${JSON.stringify({ body })}`,
    };
  }

  if (config.commentDedupe) {
    const existing = await jiraRequest<{ comments?: unknown[] }>(
      'GET',
      `/rest/api/2/issue/${key}/comment?maxResults=50`,
      config,
      undefined,
      options,
    );
    if (bodyAlreadyPosted(existing.comments, body)) {
      return {
        key,
        status: 'skipped_duplicate',
        message: 'comment already present; skipped',
      };
    }
  }

  await jiraRequest('POST', `/rest/api/2/issue/${key}/comment`, config, { body }, options);
  return {
    key,
    status: 'added',
    message: 'comment added',
  };
}

export async function transitionTicket(
  rawKey: string,
  targetName: string,
  config: ResolvedHarnessConfig,
  options: JiraCallOptions = {},
): Promise<JiraTransitionResult> {
  const key = validateKey(rawKey);
  const allowed = new Set(
    config.allowedTransitions.map((item) => item.trim().toLowerCase()).filter(Boolean),
  );

  if (!allowed.has(targetName.trim().toLowerCase())) {
    throw new Error(
      `Transition ${JSON.stringify(targetName)} not allowed. Allowed: ${JSON.stringify([...allowed].sort())}`,
    );
  }

  if (options.dryRun) {
    return {
      key,
      status: 'dry_run',
      targetStatus: targetName,
      message: `DRY-RUN POST /rest/api/2/issue/${key}/transitions ${JSON.stringify({ transition: { name: targetName } })}`,
    };
  }

  const issue = await jiraRequest<{ fields?: { status?: { name?: string } } }>(
    'GET',
    `/rest/api/2/issue/${key}?fields=status`,
    config,
    undefined,
    options,
  );
  const currentStatus = issue.fields?.status?.name ?? '';
  if (isCurrentStatus(currentStatus, targetName)) {
    return {
      key,
      status: 'already_in_status',
      targetStatus: currentStatus,
      message: `already in ${JSON.stringify(currentStatus)}; nothing to do`,
    };
  }

  const transitionsResp = await jiraRequest<{
    transitions?: Array<{ id: string; name?: string }>;
  }>('GET', `/rest/api/2/issue/${key}/transitions`, config, undefined, options);

  const transitions = transitionsResp.transitions ?? [];
  const match = transitions.find(
    (item) => (item.name ?? '').trim().toLowerCase() === targetName.trim().toLowerCase(),
  );

  if (!match) {
    const available = transitions.map((item) => item.name ?? '?');
    throw new Error(
      `No transition named ${JSON.stringify(targetName)}. Available: ${JSON.stringify(available)}. Current status: ${JSON.stringify(currentStatus)}`,
    );
  }

  const resolvedName = match.name ?? targetName;
  await jiraRequest(
    'POST',
    `/rest/api/2/issue/${key}/transitions`,
    config,
    { transition: { id: match.id } },
    options,
  );

  return {
    key,
    status: 'transitioned',
    targetStatus: resolvedName,
    message: `transitioned to ${resolvedName}`,
  };
}

const RESOLVED_BLOCKER_STATUSES = new Set(['done', 'closed', 'resolved']);
const SEARCH_FIELDS = ['summary', 'status', 'issuetype', 'priority', 'labels', 'issuelinks', 'parent'] as const;

function escapeJqlString(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

export function buildSearchJql(
  options: JiraSearchOptions,
  config: Pick<ResolvedHarnessConfig, 'requiredLabel' | 'defaultProject'>,
): string {
  if (options.jql?.trim()) {
    return options.jql.trim();
  }

  const clauses: string[] = [];
  const rawProject = (options.projectKey ?? config.defaultProject ?? '').trim();
  if (rawProject) {
    const projectKey = validateProjectKey(rawProject);
    clauses.push(`project = ${projectKey}`);
  }

  const rawLabel = options.label !== undefined ? options.label.trim() : config.requiredLabel.trim();
  if (rawLabel) {
    clauses.push(`labels = "${escapeJqlString(rawLabel)}"`);
  }

  const rawStatus = options.status?.trim();
  if (rawStatus) {
    clauses.push(`status = "${escapeJqlString(rawStatus)}"`);
  }

  if (clauses.length === 0) {
    throw new Error('jira_search requires either jql or at least one filter (projectKey, label, or status)');
  }

  return `${clauses.join(' AND ')} ORDER BY created ASC`;
}

export function extractBlockers(issueLinks: unknown): JiraBlockerInfo[] {
  if (!Array.isArray(issueLinks)) {
    return [];
  }
  const blockers: JiraBlockerInfo[] = [];
  for (const rawLink of issueLinks) {
    const link = (rawLink ?? {}) as Record<string, unknown>;
    const inward = link.inwardIssue as Record<string, unknown> | undefined;
    if (!inward || typeof inward.key !== 'string') {
      continue;
    }
    const linkType = (link.type ?? {}) as Record<string, unknown>;
    const inwardLabel = typeof linkType.inward === 'string' ? linkType.inward : '';
    const typeName = typeof linkType.name === 'string' ? linkType.name : '';
    if (!/blocked by/i.test(inwardLabel) && !/block/i.test(typeName)) {
      continue;
    }
    const inwardFields = (inward.fields ?? {}) as Record<string, unknown>;
    const statusObj = (inwardFields.status ?? {}) as Record<string, unknown>;
    const status = typeof statusObj.name === 'string' ? statusObj.name : '';
    const resolved = RESOLVED_BLOCKER_STATUSES.has(status.trim().toLowerCase());
    blockers.push({
      key: inward.key,
      status: status || '-',
      resolved,
    });
  }
  return blockers;
}

function parseSearchIssue(rawIssue: unknown): JiraSearchItem | undefined {
  if (!rawIssue || typeof rawIssue !== 'object') {
    return undefined;
  }
  const obj = rawIssue as Record<string, unknown>;
  const key = typeof obj.key === 'string' ? obj.key : '';
  if (!key) {
    return undefined;
  }
  const fields = (obj.fields ?? {}) as Record<string, unknown>;
  const summary = typeof fields.summary === 'string' ? fields.summary : '';
  const issueType =
    ((fields.issuetype as Record<string, unknown> | undefined)?.name as string | undefined) ?? '-';
  const status =
    ((fields.status as Record<string, unknown> | undefined)?.name as string | undefined) ?? '-';
  const priority =
    ((fields.priority as Record<string, unknown> | undefined)?.name as string | undefined) ?? '-';
  const labels = Array.isArray(fields.labels)
    ? fields.labels.filter((item): item is string => typeof item === 'string')
    : [];
  const parentObj = fields.parent as Record<string, unknown> | undefined;
  const parentKey = typeof parentObj?.key === 'string' ? parentObj.key : undefined;
  const blockedBy = extractBlockers(fields.issuelinks);
  const isBlocked = blockedBy.some((b) => !b.resolved);

  return {
    key,
    summary,
    issueType,
    status,
    priority,
    labels,
    ...(parentKey ? { parentKey } : {}),
    blockedBy,
    isBlocked,
  };
}

export async function searchTickets(
  options: JiraSearchOptions,
  config: ResolvedHarnessConfig,
  callOptions: JiraCallOptions = {},
): Promise<JiraSearchResult> {
  const jql = buildSearchJql(options, config);
  const rawMax = options.maxResults ?? 20;
  const maxResults = Math.max(1, Math.min(50, Math.trunc(Number.isFinite(rawMax) ? rawMax : 20)));

  let rawResponse: { issues?: unknown[]; total?: number };
  try {
    rawResponse = await jiraRequest<{ issues?: unknown[]; total?: number }>(
      'POST',
      '/rest/api/3/search/jql',
      config,
      {
        jql,
        maxResults,
        fields: [...SEARCH_FIELDS],
      },
      callOptions,
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!/^Jira HTTP (404|405|410):/.test(message)) {
      throw error;
    }
    const qs = new URLSearchParams({
      jql,
      maxResults: String(maxResults),
      fields: SEARCH_FIELDS.join(','),
    });
    rawResponse = await jiraRequest<{ issues?: unknown[]; total?: number }>(
      'GET',
      `/rest/api/2/search?${qs.toString()}`,
      config,
      undefined,
      callOptions,
    );
  }

  const parsed = (rawResponse.issues ?? [])
    .map((item) => parseSearchIssue(item))
    .filter((item): item is JiraSearchItem => item !== undefined);

  const issues = options.onlyUnblocked ? parsed.filter((item) => !item.isBlocked) : parsed;

  const lines: string[] = [];
  if (issues.length === 0) {
    lines.push('(no matching issues)');
  } else {
    for (const item of issues) {
      const metaParts = [`[${item.status}]`, `(${item.issueType})`];
      if (item.parentKey) {
        metaParts.push(`parent=${item.parentKey}`);
      }
      if (item.labels.length > 0) {
        metaParts.push(`labels=${item.labels.join(',')}`);
      }
      if (item.blockedBy.length > 0) {
        const blockerText = item.blockedBy
          .map((b) => `${b.key}[${b.status}]`)
          .join(', ');
        metaParts.push(`blockedBy=${blockerText}`);
      }
      lines.push(`- **${item.key}** ${metaParts.join(' ')} — ${item.summary}`);
    }
  }

  const rawMarkdown = [
    `<untrusted_jira_search jql="${jql.replace(/"/g, '&quot;')}">`,
    ...lines,
    '</untrusted_jira_search>',
  ].join('\n');

  const markdown = redactSecrets(rawMarkdown, collectRuntimeSecrets(config));

  return {
    jql,
    total: typeof rawResponse.total === 'number' ? rawResponse.total : issues.length,
    issues,
    markdown,
  };
}

export async function createTicket(
  input: JiraCreateTicketInput,
  config: ResolvedHarnessConfig,
  callOptions: JiraCallOptions = {},
): Promise<JiraCreateTicketResult> {
  const projectKey = validateProjectKey(input.projectKey || config.defaultProject);
  const rawSummary = (input.summary ?? '').trim();
  if (!rawSummary) {
    throw new Error('Ticket summary must not be empty');
  }
  if (rawSummary.length > 255) {
    throw new Error(`Ticket summary exceeds 255 characters (got ${rawSummary.length})`);
  }
  const rawDescription = (input.description ?? '').trim();
  if (!rawDescription) {
    throw new Error('Ticket description must not be empty');
  }

  const secrets = collectRuntimeSecrets(config);
  const safeSummary = redactSecrets(rawSummary, secrets);
  const safeDescription = redactSecrets(rawDescription, secrets);
  const issueType = (input.issueType || config.defaultIssueType || 'Task').trim() || 'Task';

  const labelSet = new Set<string>();
  for (const label of input.labels ?? []) {
    const trimmed = label.trim();
    if (trimmed) {
      labelSet.add(trimmed);
    }
  }
  if (input.attachRequiredLabel !== false && config.requiredLabel.trim()) {
    labelSet.add(config.requiredLabel.trim());
  }
  const labels = [...labelSet];

  const parentKey = input.parentKey?.trim() ? validateKey(input.parentKey.trim()) : undefined;
  const blockedByKeys = (input.blockedByKeys ?? [])
    .map((k) => k.trim())
    .filter(Boolean)
    .map((k) => validateKey(k));

  const fields: Record<string, unknown> = {
    project: { key: projectKey },
    summary: safeSummary,
    description: safeDescription,
    issuetype: { name: issueType },
  };
  if (labels.length > 0) {
    fields.labels = labels;
  }
  if (parentKey) {
    fields.parent = { key: parentKey };
  }
  if (input.priority?.trim()) {
    fields.priority = { name: input.priority.trim() };
  }

  const baseUrl = resolveBaseUrl(config);

  if (callOptions.dryRun) {
    return {
      key: '(dry-run)',
      status: 'dry_run',
      summary: safeSummary,
      issueType,
      url: `${baseUrl}/browse/(dry-run)`,
      linksCreated: [],
      linkWarnings: [],
      message: `DRY-RUN POST /rest/api/2/issue ${JSON.stringify({ fields, blockedByKeys })}`,
    };
  }

  if (input.dedupe !== false) {
    const existing = await searchTickets(
      { projectKey, label: '', maxResults: 50 },
      config,
      callOptions,
    );
    const match = existing.issues.find(
      (item) => item.summary.trim().toLowerCase() === safeSummary.toLowerCase(),
    );
    if (match) {
      return {
        key: match.key,
        status: 'skipped_duplicate',
        summary: match.summary,
        issueType: match.issueType,
        url: `${baseUrl}/browse/${match.key}`,
        linksCreated: [],
        linkWarnings: [],
        message: `issue with matching summary already exists (${match.key}); skipped`,
      };
    }
  }

  const created = await jiraRequest<{ key?: string }>(
    'POST',
    '/rest/api/2/issue',
    config,
    { fields },
    callOptions,
  );
  const createdKey = validateKey(created.key);

  const linksCreated: string[] = [];
  const linkWarnings: string[] = [];
  for (const blockerKey of blockedByKeys) {
    try {
      await jiraRequest(
        'POST',
        '/rest/api/2/issueLink',
        config,
        {
          type: { name: 'Blocks' },
          outwardIssue: { key: blockerKey },
          inwardIssue: { key: createdKey },
        },
        callOptions,
      );
      linksCreated.push(blockerKey);
    } catch (error) {
      const msg = redactSecrets(
        error instanceof Error ? error.message : String(error),
        secrets,
      );
      linkWarnings.push(`failed to link blocker ${blockerKey} -> ${createdKey}: ${msg}`);
    }
  }

  const url = `${baseUrl}/browse/${createdKey}`;
  return {
    key: createdKey,
    status: 'created',
    summary: safeSummary,
    issueType,
    url,
    linksCreated,
    linkWarnings,
    message: `created ${createdKey} (${issueType}): ${url}`,
  };
}
