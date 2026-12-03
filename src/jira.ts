import type { ResolvedHarnessConfig } from './config.ts';
import { collectRuntimeSecrets, redactSecrets } from './redact.ts';

export const JIRA_KEY_RE = /^[A-Z][A-Z0-9_]*-[0-9]+$/;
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
