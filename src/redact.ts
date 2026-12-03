export const SENSITIVE_ENV_KEYS: ReadonlySet<string> = new Set([
  'JIRA_API_TOKEN',
  'JIRA_EMAIL',
  'DEEPSEEK_API_KEY',
  'OPENAI_API_KEY',
  'ANTHROPIC_API_KEY',
  'GITHUB_TOKEN',
  'GH_TOKEN',
  'AWS_SECRET_ACCESS_KEY',
  'AWS_SESSION_TOKEN',
  'NPM_TOKEN',
  'GITLAB_TOKEN',
]);

export const SENSITIVE_ENV_NAME_RE =
  /(_TOKEN|_SECRET|_API_KEY|_PRIVATE_KEY|_PASSWORD|API_KEY|SECRET_KEY)$/i;

const PRIVATE_KEY_RE =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g;
const ATLASSIAN_TOKEN_RE = /\bATATT[A-Za-z0-9_\-=]{16,}\b/g;
const GITHUB_TOKEN_RE = /\b(?:gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g;
const SK_KEY_RE = /\bsk-(?:proj-|ant-)?[A-Za-z0-9_\-]{20,}\b/g;
const AWS_ACCESS_KEY_RE = /\bAKIA[0-9A-Z]{16}\b/g;
const AUTH_HEADER_RE = /(\bAuthorization\s*:\s*(?:Bearer|Basic)\s+)[^\s'"]+/gi;

/**
 * Return a shallow copy of `baseEnv` with sensitive credential variables stripped.
 */
export function sanitizeChildEnv(baseEnv: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const sanitized: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(baseEnv)) {
    if (value === undefined) {
      continue;
    }
    if (SENSITIVE_ENV_KEYS.has(key) || SENSITIVE_ENV_NAME_RE.test(key)) {
      continue;
    }
    sanitized[key] = value;
  }
  return sanitized;
}

/**
 * Collect unique runtime secret values (length >= 6) from config and environment variables.
 */
export function collectRuntimeSecrets(
  config?: { jiraApiToken?: string },
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  const secrets = new Set<string>();
  const addIfSecret = (raw: string | undefined) => {
    const trimmed = raw?.trim();
    if (trimmed && trimmed.length >= 6) {
      secrets.add(trimmed);
    }
  };

  addIfSecret(config?.jiraApiToken);
  for (const [key, value] of Object.entries(env)) {
    if (key === 'JIRA_EMAIL') {
      continue;
    }
    if (SENSITIVE_ENV_KEYS.has(key) || SENSITIVE_ENV_NAME_RE.test(key)) {
      addIfSecret(value);
    }
  }
  return [...secrets];
}

/**
 * Scrub known runtime secrets and common credential/token patterns from text.
 */
export function redactSecrets(text: string, extraSecrets: readonly string[] = []): string {
  if (!text) {
    return text;
  }

  let result = text;
  const uniqueExtras = [...new Set(extraSecrets.map((s) => s.trim()).filter((s) => s.length >= 6))];
  uniqueExtras.sort((a, b) => b.length - a.length);

  for (const secret of uniqueExtras) {
    result = result.split(secret).join('[REDACTED]');
  }

  result = result
    .replace(PRIVATE_KEY_RE, '[REDACTED]')
    .replace(ATLASSIAN_TOKEN_RE, '[REDACTED]')
    .replace(GITHUB_TOKEN_RE, '[REDACTED]')
    .replace(SK_KEY_RE, '[REDACTED]')
    .replace(AWS_ACCESS_KEY_RE, '[REDACTED]')
    .replace(AUTH_HEADER_RE, '$1[REDACTED]');

  return result;
}
