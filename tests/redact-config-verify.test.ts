import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { resolveHarnessConfig } from '../src/config.ts';
import { redactSecrets, sanitizeChildEnv } from '../src/redact.ts';
import { verifyRepo } from '../src/verify.ts';

describe('redaction, scoped config, and verifyRepo containment', () => {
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

  it('resolveHarnessConfig does not mutate env and isolates .env per repo', () => {
    const repoA = path.join(tempRoot, 'repo-a');
    const repoB = path.join(tempRoot, 'repo-b');
    mkdtempSync(path.join(tempRoot, 'dummy-'));
    rmSync(path.join(tempRoot, '*'), { recursive: true, force: true });

    const dirA = mkdtempSync(path.join(tempRoot, 'a-'));
    const dirB = mkdtempSync(path.join(tempRoot, 'b-'));
    void repoA;
    void repoB;

    writeFileSync(
      path.join(dirA, '.env'),
      'export JIRA_BASE_URL=https://a.atlassian.net # inline comment\nJIRA_API_TOKEN="token-a"\n',
      'utf8',
    );
    writeFileSync(
      path.join(dirB, '.env'),
      'JIRA_BASE_URL=https://b.atlassian.net\nJIRA_API_TOKEN=token-b\n',
      'utf8',
    );

    const callerEnv: NodeJS.ProcessEnv = {};
    const cfgA = resolveHarnessConfig({}, dirA, callerEnv);
    const cfgB = resolveHarnessConfig({}, dirB, callerEnv);

    assert.equal(callerEnv.JIRA_BASE_URL, undefined);
    assert.equal(callerEnv.JIRA_API_TOKEN, undefined);
    assert.equal(cfgA.jiraBaseUrl, 'https://a.atlassian.net');
    assert.equal(cfgA.jiraApiToken, 'token-a');
    assert.equal(cfgB.jiraBaseUrl, 'https://b.atlassian.net');
    assert.equal(cfgB.jiraApiToken, 'token-b');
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

  it('handles UTF-8 BOM in package.json and .env files on Windows', async () => {
    const bomRepo = mkdtempSync(path.join(tempRoot, 'bom-'));
    writeFileSync(
      path.join(bomRepo, '.env'),
      '\uFEFFJIRA_BASE_URL=https://bom.atlassian.net\nJIRA_API_TOKEN=bom-tok\n',
      'utf8',
    );
    const cfg = resolveHarnessConfig({}, bomRepo, {});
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
  });
});
