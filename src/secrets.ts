import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const DSH_CREDENTIAL_KEY = 'dsh-jira-harness/jira-token';

interface DshCredentialRecord {
  kind?: string;
  key?: string;
}

interface DshCredentialsService {
  readRecord?(id: string): Promise<DshCredentialRecord | undefined>;
  modifyRecord?(
    id: string,
    mutate: (prev: DshCredentialRecord | undefined) => Promise<DshCredentialRecord>,
  ): Promise<void>;
  deleteRecord?(id: string): Promise<void>;
}

export interface HarnessSecretsStore {
  /** Read Jira API token from DSH encrypted vault (or in-memory cache). */
  getToken(): Promise<string>;
  /** Synchronously read last cached vault token (warmed on startup and updates). */
  getCachedToken(): string;
  /** Whether a token is stored in the DSH encrypted vault. */
  hasVaultToken(): Promise<boolean>;
  /** Save token to DSH encrypted vault if available; returns `{ savedToVault: boolean }`. */
  setToken(token: string): Promise<{ savedToVault: boolean }>;
  /** Remove token from DSH encrypted vault and memory cache. */
  clearToken(): Promise<{ clearedFromVault: boolean }>;
}

export function resolveHarnessHomeDir(overrideDir?: string, env: NodeJS.ProcessEnv = process.env): string {
  if (overrideDir?.trim()) {
    return path.resolve(overrideDir.trim());
  }
  if (env.HARNESS_HOME_DIR?.trim()) {
    return path.resolve(env.HARNESS_HOME_DIR.trim());
  }
  return path.join(os.homedir(), '.dsh-jira-harness');
}

export function resolveUserEnvPath(overridePath?: string, env: NodeJS.ProcessEnv = process.env): string {
  if (overridePath?.trim()) {
    return path.resolve(overridePath.trim());
  }
  if (env.HARNESS_USER_ENV_FILE?.trim()) {
    return path.resolve(env.HARNESS_USER_ENV_FILE.trim());
  }
  return path.join(resolveHarnessHomeDir(undefined, env), '.env');
}

/**
 * Connect to DeepSeek Harness's encrypted `credentials` service (`~/.dsh/.credentials.yaml`),
 * keeping a private in-memory cache so synchronous guards and async tools never touch `process.env`.
 */
export function createSecretsStore(ctx?: { get?: (name: string) => unknown }): HarnessSecretsStore {
  let cachedToken = '';

  const getService = (): DshCredentialsService | undefined => {
    try {
      const svc = typeof ctx?.get === 'function' ? ctx.get('credentials') : undefined;
      return svc && typeof svc === 'object' ? (svc as DshCredentialsService) : undefined;
    } catch {
      return undefined;
    }
  };

  const getToken = async (): Promise<string> => {
    const svc = getService();
    if (svc && typeof svc.readRecord === 'function') {
      try {
        const record = await svc.readRecord(DSH_CREDENTIAL_KEY);
        if (record?.kind === 'api-key' && typeof record.key === 'string' && record.key.trim()) {
          cachedToken = record.key.trim();
          return cachedToken;
        }
      } catch {
        // Fall back to cached value if vault read fails transiently.
      }
    }
    return cachedToken;
  };

  return {
    getToken,

    getCachedToken(): string {
      return cachedToken;
    },

    async hasVaultToken(): Promise<boolean> {
      const token = await getToken();
      return token.length > 0;
    },

    async setToken(rawToken: string): Promise<{ savedToVault: boolean }> {
      const token = rawToken.trim();
      if (!token) {
        throw new Error('Jira API token cannot be empty');
      }
      const svc = getService();
      if (svc && typeof svc.modifyRecord === 'function') {
        await svc.modifyRecord(DSH_CREDENTIAL_KEY, async () => ({
          kind: 'api-key',
          key: token,
        }));
        cachedToken = token;
        return { savedToVault: true };
      }
      cachedToken = token;
      return { savedToVault: false };
    },

    async clearToken(): Promise<{ clearedFromVault: boolean }> {
      cachedToken = '';
      const svc = getService();
      if (svc && typeof svc.deleteRecord === 'function') {
        await svc.deleteRecord(DSH_CREDENTIAL_KEY);
        return { clearedFromVault: true };
      }
      return { clearedFromVault: false };
    },
  };
}

function formatEnvValue(value: string): string {
  if (/[\s#"']/.test(value)) {
    return JSON.stringify(value);
  }
  return value;
}

/**
 * Update or remove specific keys inside the user-level `~/.dsh-jira-harness/.env` file
 * (outside all target repositories) with owner-only `0o600` file permissions.
 */
export function writeUserEnvEntries(
  updates: Record<string, string | null>,
  userEnvPath: string = resolveUserEnvPath(),
): string {
  mkdirSync(path.dirname(userEnvPath), { recursive: true, mode: 0o700 });

  const existingLines = existsSync(userEnvPath)
    ? readFileSync(userEnvPath, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/)
    : [
        '# User-level Jira credentials & defaults for dsh-jira-harness (kept outside target git repos)',
      ];

  const remainingKeys = new Set(Object.keys(updates));
  const nextLines: string[] = [];

  for (const line of existingLines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || !trimmed.includes('=')) {
      nextLines.push(line);
      continue;
    }
    const normalized = trimmed.startsWith('export ')
      ? trimmed.slice('export '.length).trim()
      : trimmed;
    const eqIdx = normalized.indexOf('=');
    const key = normalized.slice(0, eqIdx).trim();

    if (Object.prototype.hasOwnProperty.call(updates, key)) {
      remainingKeys.delete(key);
      const newVal = updates[key];
      if (newVal !== null && newVal !== undefined) {
        nextLines.push(`${key}=${formatEnvValue(newVal)}`);
      }
      continue;
    }
    nextLines.push(line);
  }

  for (const key of remainingKeys) {
    const newVal = updates[key];
    if (newVal !== null && newVal !== undefined) {
      nextLines.push(`${key}=${formatEnvValue(newVal)}`);
    }
  }

  const content = `${nextLines.join('\n').replace(/\n+$/, '')}\n`;
  writeFileSync(userEnvPath, content, { encoding: 'utf8', mode: 0o600 });
  try {
    chmodSync(userEnvPath, 0o600);
  } catch {
    // Windows ACLs ignore POSIX chmod bits; safe to ignore.
  }
  return userEnvPath;
}
