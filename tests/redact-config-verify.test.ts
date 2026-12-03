import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { parseDotenvFile, resolveHarnessConfig } from '../src/config.ts';
import { redactSecrets, sanitizeChildEnv } from '../src/redact.ts';
import { createSecretsStore, DSH_CREDENTIAL_KEY, writeUserEnvEntries } from '../src/secrets.ts';
import { verifyRepo } from '../src/verify.ts';

describe('redaction, scoped config, DSH credential vault, and verifyRepo containment', () => {
  let tempRoot = '';

  beforeEach(() => {
    tempRoot = mkdtempSync(path.join(os.tmpdir(), 'dsh-rcv-'));
  });

  afterEach(() => {
    rmSync(tempRoot, { recursive: true, force: true });
  });

  it('redacts runtime secrets and common credential patterns', () => {
    const input = [
      'runtime=my-secret-value-999',
      'atlassian=ATATT3xFfGF0abcdefghijklmnop1234',
      'github=ghp_1234567890abcdefghijklmnop',
      'deepseek=sk-1234567890abcdefghijklmnop',
      'aws=AKIAIOSFODNN7EXAMPLE',
      'auth=Authorization: Bearer supersecrettokenvalue',
      '-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\n-----END RSA PRIVATE KEY-----',
    ].join('\n');

    const scrubbed = redactSecrets(input, ['my-secret-value-999']);
    assert.equal(scrubbed.includes('my-secret-value-999'), false);
    assert.equal(scrubbed.includes('ATATT3xFfGF0abcdefghijklmnop1234'), false);
    assert.equal(scrubbed.includes('ghp_1234567890abcdefghijklmnop'), false);
    assert.equal(scrubbed.includes('sk-1234567890abcdefghijklmnop'), false);
    assert.equal(scrubbed.includes('AKIAIOSFODNN7EXAMPLE'), false);
    assert.equal(scrubbed.includes('supersecrettokenvalue'), false);
    assert.equal(scrubbed.includes('MIIEowIBAAKCAQEA'), false);
    assert.match(scrubbed, /Authorization: Bearer \[REDACTED\]/);
  });

  it('sanitizeChildEnv strips sensitive variables while preserving safe ones', () => {
    const sanitized = sanitizeChildEnv({
      PATH: '/usr/bin',
      NODE_ENV: 'test',
      JIRA_API_TOKEN: 'secret-jira',
      DEEPSEEK_API_KEY: 'sk-secret',
      CUSTOM_SECRET: 'xyz',
      MY_API_KEY: 'abc',
    });

    assert.equal(sanitized.PATH, '/usr/bin');
    assert.equal(sanitized.NODE_ENV, 'test');
    assert.equal(sanitized.JIRA_API_TOKEN, undefined);
    assert.equal(sanitized.DEEPSEEK_API_KEY, undefined);
    assert.equal(sanitized.CUSTOM_SECRET, undefined);
    assert.equal(sanitized.MY_API_KEY, undefined);
  });

  it('parseDotenvFile is pure, strips secrets from target repo .env, and resolves tokens from DSH vault or user .env', () => {
    const dirA = mkdtempSync(path.join(tempRoot, 'a-'));
    const dirB = mkdtempSync(path.join(tempRoot, 'b-'));
    const userEnvFile = path.join(tempRoot, 'user-vault', '.env');

    writeUserEnvEntries(
      {
        JIRA_BASE_URL: 'https://default.atlassian.net',
        JIRA_EMAIL: 'bot@default.com',
        JIRA_API_TOKEN: 'user-vault-token-111',
      },
      userEnvFile,
    );

    // Target repo .env has safe per-repo project settings + an accidental secret token
    writeFileSync(
      path.join(dirA, '.env'),
      'export JIRA_BASE_URL=https://a.atlassian.net # inline comment\nJIRA_DEFAULT_PROJECT=KANA\nJIRA_API_TOKEN="leaked-in-repo-a"\nDEEPSEEK_API_KEY="sk-leaked"\n',
      'utf8',
    );
    writeFileSync(
      path.join(dirB, '.env'),
      'JIRA_BASE_URL=https://b.atlassian.net\nJIRA_DEFAULT_PROJECT=KANB\n',
      'utf8',
    );

    const parsedPure = parseDotenvFile(path.join(dirA, '.env'));
    assert.equal(parsedPure.JIRA_DEFAULT_PROJECT, 'KANA');
    assert.equal(process.env.JIRA_DEFAULT_PROJECT, undefined);

    const callerEnv: NodeJS.ProcessEnv = {};
    const cfgA = resolveHarnessConfig({}, dirA, callerEnv, { userEnvPath: userEnvFile });
    const cfgB = resolveHarnessConfig({}, dirB, callerEnv, {
      userEnvPath: userEnvFile,
      vaultToken: 'encrypted-dsh-vault-token-999',
    });

    // Caller env and process.env are never mutated
    assert.equal(callerEnv.JIRA_BASE_URL, undefined);
    assert.equal(callerEnv.JIRA_API_TOKEN, undefined);

    // Repo A: safe keys overridden per-repo, repo secret stripped & flagged, token loaded from ~/.dsh-jira-harness/.env
    assert.equal(cfgA.jiraBaseUrl, 'https://a.atlassian.net');
    assert.equal(cfgA.defaultProject, 'KANA');
    assert.equal(cfgA.jiraApiToken, 'user-vault-token-111');
    assert.equal(cfgA.tokenSource, 'user-env');
    assert.deepEqual(cfgA.ignoredRepoSecretKeys.sort(), ['DEEPSEEK_API_KEY', 'JIRA_API_TOKEN']);

    // Repo B: DSH encrypted vault outranks user .env
    assert.equal(cfgB.jiraBaseUrl, 'https://b.atlassian.net');
    assert.equal(cfgB.defaultProject, 'KANB');
    assert.equal(cfgB.jiraApiToken, 'encrypted-dsh-vault-token-999');
    assert.equal(cfgB.tokenSource, 'dsh-vault');
    assert.deepEqual(cfgB.ignoredRepoSecretKeys, []);
  });

  it('stores and clears tokens in DSH encrypted credentials service without writing plaintext token', async () => {
    const records = new Map<string, { kind: string; key: string }>();
    const mockCtx = {
      get(name: string) {
        if (name !== 'credentials') return undefined;
        return {
          async readRecord(id: string) {
            return records.get(id);
          },
          async modifyRecord(
            id: string,
            mutate: (prev: { kind: string; key: string } | undefined) => Promise<{ kind: string; key: string }>,
          ) {
            records.set(id, await mutate(records.get(id)));
          },
          async deleteRecord(id: string) {
            records.delete(id);
          },
        };
      },
    };

    const store = createSecretsStore(mockCtx);
    assert.equal(await store.hasVaultToken(), false);

    const saved = await store.setToken('ATATT-vault-secret-token');
    assert.equal(saved.savedToVault, true);
    assert.equal(records.get(DSH_CREDENTIAL_KEY)?.key, 'ATATT-vault-secret-token');
    assert.equal(await store.getToken(), 'ATATT-vault-secret-token');
    assert.equal(store.getCachedToken(), 'ATATT-vault-secret-token');

    const userEnvFile = path.join(tempRoot, 'scrub-test', '.env');
    writeUserEnvEntries({ JIRA_BASE_URL: 'https://x.atlassian.net', JIRA_API_TOKEN: 'old-plain' }, userEnvFile);
    writeUserEnvEntries({ JIRA_API_TOKEN: null }, userEnvFile);
    const diskText = readFileSync(userEnvFile, 'utf8');
    assert.equal(diskText.includes('old-plain'), false);
    assert.match(diskText, /JIRA_BASE_URL=https:\/\/x\.atlassian\.net/);

    const cleared = await store.clearToken();
    assert.equal(cleared.clearedFromVault, true);
    assert.equal(await store.hasVaultToken(), false);
  });

  it('verifyRepo rejects directories outside allowedRoot, strips child secrets, and redacts stdout', async () => {
    const allowedRepo = mkdtempSync(path.join(tempRoot, 'allowed-'));
    const outsideRepo = mkdtempSync(path.join(tempRoot, 'outside-'));

    const rejected = await verifyRepo(outsideRepo, undefined, { allowedRoot: allowedRepo });
    assert.equal(rejected.status, 'FAIL');
    assert.equal(rejected.exitCode, 1);
    assert.match(rejected.summary, /outside active repository root/);

    writeFileSync(
      path.join(allowedRepo, 'package.json'),
      JSON.stringify({
        name: 'probe',
        scripts: {
          test: 'node -e "console.log(\'env=\'+process.env.JIRA_API_TOKEN+\' leak=sk-1234567890abcdefghijklmnop\')"',
        },
      }),
      'utf8',
    );

    const prevToken = process.env.JIRA_API_TOKEN;
    process.env.JIRA_API_TOKEN = 'host-secret-token-xyz';
    try {
      const res = await verifyRepo(allowedRepo, undefined, {
        allowedRoot: allowedRepo,
        extraSecrets: ['host-secret-token-xyz'],
      });
      assert.equal(res.status, 'PASS');
      assert.match(res.summary, /env=undefined/);
      assert.equal(res.summary.includes('host-secret-token-xyz'), false);
      assert.equal(res.summary.includes('sk-1234567890abcdefghijklmnop'), false);
      assert.match(res.summary, /\[REDACTED\]/);
    } finally {
      if (prevToken === undefined) {
        delete process.env.JIRA_API_TOKEN;
      } else {
        process.env.JIRA_API_TOKEN = prevToken;
      }
    }
  });

  it('handles UTF-8 BOM in package.json and user/repo .env files on Windows', () => {
    return (async () => {
      const bomRepo = mkdtempSync(path.join(tempRoot, 'bom-'));
      const bomUserEnv = path.join(tempRoot, 'bom-user.env');
      writeFileSync(bomUserEnv, '\uFEFFJIRA_API_TOKEN=bom-tok\n', 'utf8');
      writeFileSync(
        path.join(bomRepo, '.env'),
        '\uFEFFJIRA_BASE_URL=https://bom.atlassian.net\n',
        'utf8',
      );
      const cfg = resolveHarnessConfig({}, bomRepo, {}, { userEnvPath: bomUserEnv });
      assert.equal(cfg.jiraBaseUrl, 'https://bom.atlassian.net');
      assert.equal(cfg.jiraApiToken, 'bom-tok');

      writeFileSync(
        path.join(bomRepo, 'package.json'),
        `\uFEFF${JSON.stringify({
          name: 'bom-probe',
          scripts: { test: 'node -e "process.exit(0)"' },
        })}`,
        'utf8',
      );
      const res = await verifyRepo(bomRepo, undefined, { allowedRoot: bomRepo });
      assert.equal(res.status, 'PASS');
      assert.equal(res.exitCode, 0);
    })();
  });
});
