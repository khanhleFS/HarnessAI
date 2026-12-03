import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { resolveHarnessConfig, type ResolvedHarnessConfig } from '../src/config.ts';
import { commentTicket, getTicket, transitionTicket } from '../src/jira.ts';
import { runPreflight } from '../src/preflight.ts';
import { cleanupTicketWorktree, isWorktreeClean, prepareTicketWorktree } from '../src/worktree.ts';

interface StubComment {
  id: string;
  author: { displayName: string };
  created: string;
  body: string;
}

describe('Local Jira HTTP stub E2E (preflight -> get -> comment -> transition)', () => {
  let server: http.Server;
  let baseUrl = '';
  let repoDir = '';
  let stateDir = '';
  let config: ResolvedHarnessConfig;

  let currentStatus = 'To Do';
  const comments: StubComment[] = [];

  before(async () => {
    repoDir = mkdtempSync(path.join(os.tmpdir(), 'dsh-e2e-repo-'));
    stateDir = mkdtempSync(path.join(os.tmpdir(), 'dsh-e2e-state-'));
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: repoDir });
    execFileSync('git', ['config', 'user.email', 'bot@example.com'], { cwd: repoDir });
    execFileSync('git', ['config', 'user.name', 'Harness Bot'], { cwd: repoDir });
    writeFileSync(path.join(repoDir, 'README.md'), '# E2E Repo\n', 'utf8');
    execFileSync('git', ['add', 'README.md'], { cwd: repoDir });
    execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: repoDir });

    const expectedAuth = `Basic ${Buffer.from('bot@example.com:ATATT_STUB_TOKEN_123456').toString('base64')}`;

    server = http.createServer((req, res) => {
      if (req.headers.authorization !== expectedAuth) {
        res.writeHead(401, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ errorMessages: ['Unauthorized'] }));
        return;
      }

      const url = new URL(req.url || '/', 'http://127.0.0.1');
      const pathname = url.pathname;

      if (req.method === 'GET' && pathname === '/rest/api/2/myself') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ displayName: 'Jira Bot', accountType: 'app' }));
        return;
      }

      if (req.method === 'GET' && pathname === '/rest/api/2/issue/PROJ-42') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            key: 'PROJ-42',
            fields: {
              summary: 'Add healthcheck endpoint',
              status: { name: currentStatus },
              issuetype: { name: 'Task' },
              priority: { name: 'Medium' },
              labels: ['ai-ready'],
              assignee: { displayName: 'Jira Bot' },
              reporter: { displayName: 'Product Owner' },
              issuelinks: [],
              description: {
                type: 'doc',
                content: [
                  {
                    type: 'paragraph',
                    content: [
                      {
                        type: 'text',
                        text: 'Acceptance Criteria: GET /health returns 200 OK with JSON { ok: true }.',
                      },
                    ],
                  },
                ],
              },
              comment: { comments },
            },
          }),
        );
        return;
      }

      if (req.method === 'GET' && pathname === '/rest/api/2/issue/PROJ-42/comment') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ comments }));
        return;
      }

      if (req.method === 'POST' && pathname === '/rest/api/2/issue/PROJ-42/comment') {
        let bodyRaw = '';
        req.on('data', (chunk) => {
          bodyRaw += String(chunk);
        });
        req.on('end', () => {
          const parsed = JSON.parse(bodyRaw) as { body: string };
          const item: StubComment = {
            id: String(comments.length + 1),
            author: { displayName: 'Jira Bot' },
            created: '2026-12-03T10:00:00Z',
            body: parsed.body,
          };
          comments.push(item);
          res.writeHead(201, { 'content-type': 'application/json' });
          res.end(JSON.stringify(item));
        });
        return;
      }

      if (req.method === 'GET' && pathname === '/rest/api/2/issue/PROJ-42/transitions') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            transitions: [
              { id: '21', name: 'In Progress' },
              { id: '31', name: 'In Review' },
              { id: '41', name: 'Done' },
            ],
          }),
        );
        return;
      }

      if (req.method === 'POST' && pathname === '/rest/api/2/issue/PROJ-42/transitions') {
        let bodyRaw = '';
        req.on('data', (chunk) => {
          bodyRaw += String(chunk);
        });
        req.on('end', () => {
          const parsed = JSON.parse(bodyRaw) as { transition: { id: string } };
          if (parsed.transition.id === '31') {
            currentStatus = 'In Review';
          }
          res.writeHead(204);
          res.end();
        });
        return;
      }

      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ errorMessages: ['Not Found'] }));
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    baseUrl = `http://127.0.0.1:${addr.port}`;

    config = resolveHarnessConfig(
      {
        jiraBaseUrl: baseUrl,
        jiraEmail: 'bot@example.com',
        jiraApiToken: 'ATATT_STUB_TOKEN_123456',
        requiredLabel: 'ai-ready',
        allowedTransitions: ['In Review'],
        allowHttp: true,
        stateDir,
      },
      repoDir,
      {},
    );
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(repoDir, { recursive: true, force: true });
    rmSync(stateDir, { recursive: true, force: true });
  });

  it('runs preflight against the local Jira stub and validates auth, ticket, and transitions', async () => {
    const report = await runPreflight('PROJ-42', config, repoDir);
    const byName = new Map(report.items.map((item) => [item.name, item]));
    assert.equal(byName.get('jira auth')?.level, 'PASS');
    assert.equal(byName.get('ticket')?.level, 'PASS');
    assert.equal(byName.get('ticket label')?.level, 'PASS');
    assert.equal(byName.get('acceptance')?.level, 'PASS');
    assert.equal(byName.get('transitions')?.level, 'PASS');
    assert.equal(byName.get('git branch')?.level, 'PASS');
    assert.equal(byName.get('git status')?.level, 'PASS');
  });

  it('reads ticket with <untrusted_jira_ticket> framing and flattened ADF', async () => {
    const res = await getTicket('PROJ-42', config);
    assert.equal(res.key, 'PROJ-42');
    assert.match(res.markdown, /^<untrusted_jira_ticket key="PROJ-42">/);
    assert.match(res.markdown, /<\/untrusted_jira_ticket>$/);
    assert.match(res.markdown, /GET \/health returns 200 OK/);
  });

  it('posts redacted Jira comment and deduplicates identical repeat comments', async () => {
    const first = await commentTicket(
      'PROJ-42',
      'Opened draft PR; leaked token ATATT_STUB_TOKEN_123456 should be scrubbed.',
      config,
    );
    assert.equal(first.status, 'added');
    assert.equal(comments.length, 1);
    assert.match(comments[0]!.body, /^\[dsh-jira-harness\]/);
    assert.equal(comments[0]!.body.includes('ATATT_STUB_TOKEN_123456'), false);
    assert.match(comments[0]!.body, /\[REDACTED\]/);

    const second = await commentTicket(
      'PROJ-42',
      'Opened draft PR; leaked token ATATT_STUB_TOKEN_123456 should be scrubbed.',
      config,
    );
    assert.equal(second.status, 'skipped_duplicate');
    assert.equal(comments.length, 1);
  });

  it('enforces transition allowlist and performs idempotent In Review transition', async () => {
    await assert.rejects(
      () => transitionTicket('PROJ-42', 'Done', config),
      /Transition "Done" not allowed/,
    );

    const first = await transitionTicket('PROJ-42', 'In Review', config);
    assert.equal(first.status, 'transitioned');
    assert.equal(currentStatus, 'In Review');

    const second = await transitionTicket('PROJ-42', 'In Review', config);
    assert.equal(second.status, 'already_in_status');
  });
});

describe('per-ticket git worktree isolation', () => {
  it('creates an isolated worktree outside the repo, reuses it, and cleans up cleanly', () => {
    const base = mkdtempSync(path.join(os.tmpdir(), 'dsh-wt-test-'));
    const repoDir = path.join(base, 'repo');
    const stateDir = path.join(base, 'state');

    try {
      execFileSync('git', ['init', '-q', '-b', 'main', repoDir]);
      execFileSync('git', ['config', 'user.email', 'bot@example.com'], { cwd: repoDir });
      execFileSync('git', ['config', 'user.name', 'Harness Bot'], { cwd: repoDir });
      writeFileSync(path.join(repoDir, 'README.md'), '# Main\n', 'utf8');
      execFileSync('git', ['add', 'README.md'], { cwd: repoDir });
      execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: repoDir });

      const first = prepareTicketWorktree({
        repoRoot: repoDir,
        key: 'PROJ-42',
        stateDir,
        branchPrefix: 'ai/',
      });
      assert.equal(first.created, true);
      assert.equal(first.branchName, 'ai/PROJ-42');
      assert.equal(existsSync(path.join(first.worktreePath, '.git')), true);
      assert.equal(isWorktreeClean(first.worktreePath), true);

      // Main repo stays on main while worktree is on ai/PROJ-42
      const mainBranch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
        cwd: repoDir,
        encoding: 'utf8',
      }).trim();
      const wtBranch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
        cwd: first.worktreePath,
        encoding: 'utf8',
      }).trim();
      assert.equal(mainBranch, 'main');
      assert.equal(wtBranch, 'ai/PROJ-42');

      const second = prepareTicketWorktree({
        repoRoot: repoDir,
        key: 'PROJ-42',
        stateDir,
        branchPrefix: 'ai/',
      });
      assert.equal(second.created, false);
      assert.equal(second.worktreePath, first.worktreePath);

      cleanupTicketWorktree({
        repoTopLevel: first.repoTopLevel,
        worktreePath: first.worktreePath,
      });
      assert.equal(existsSync(first.worktreePath), false);

      // Branch ai/PROJ-42 is preserved after worktree removal
      execFileSync('git', ['show-ref', '--verify', '--quiet', 'refs/heads/ai/PROJ-42'], {
        cwd: repoDir,
      });
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
});
