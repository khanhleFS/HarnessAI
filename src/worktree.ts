import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { validateKey } from './jira.ts';

export interface PrepareWorktreeOptions {
  repoRoot: string;
  key: string;
  stateDir: string;
  branchPrefix?: string;
  baseRef?: string;
}

export interface TicketWorktreeResult {
  worktreePath: string;
  branchName: string;
  repoTopLevel: string;
  created: boolean;
}

export interface CleanupWorktreeOptions {
  repoTopLevel: string;
  worktreePath: string;
  force?: boolean;
}

function runGit(args: string[], cwd: string): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function branchExists(repoTopLevel: string, branchName: string): boolean {
  try {
    execFileSync('git', ['show-ref', '--verify', '--quiet', `refs/heads/${branchName}`], {
      cwd: repoTopLevel,
      stdio: ['ignore', 'ignore', 'ignore'],
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Prepare an isolated git worktree outside the main repository so multiple tickets
 * can be worked on concurrently without branch conflicts.
 */
export function prepareTicketWorktree(options: PrepareWorktreeOptions): TicketWorktreeResult {
  const key = validateKey(options.key);
  const repoTopLevel = runGit(['rev-parse', '--show-toplevel'], options.repoRoot);
  const repoName = path.basename(repoTopLevel).replace(/[^a-zA-Z0-9._-]+/g, '_') || 'repo';
  const worktreesRoot = path.join(options.stateDir, 'worktrees');
  const worktreePath = path.join(worktreesRoot, `${repoName}-${key}`);
  const prefix = options.branchPrefix || 'ai/';
  const branchName = `${prefix}${key}`;

  if (existsSync(path.join(worktreePath, '.git'))) {
    return {
      worktreePath,
      branchName,
      repoTopLevel,
      created: false,
    };
  }

  mkdirSync(worktreesRoot, { recursive: true });
  runGit(['worktree', 'prune'], repoTopLevel);

  if (branchExists(repoTopLevel, branchName)) {
    runGit(['worktree', 'add', worktreePath, branchName], repoTopLevel);
  } else {
    const baseRef = options.baseRef || 'HEAD';
    runGit(['worktree', 'add', '-b', branchName, worktreePath, baseRef], repoTopLevel);
  }

  return {
    worktreePath,
    branchName,
    repoTopLevel,
    created: true,
  };
}

/**
 * Check whether a git working tree has no uncommitted or untracked changes.
 */
export function isWorktreeClean(worktreePath: string): boolean {
  const status = runGit(['status', '--porcelain'], worktreePath);
  return status.length === 0;
}

/**
 * Remove a ticket worktree directory and prune stale metadata (preserving the branch).
 */
export function cleanupTicketWorktree(options: CleanupWorktreeOptions): void {
  if (!existsSync(options.worktreePath)) {
    runGit(['worktree', 'prune'], options.repoTopLevel);
    return;
  }
  const args = ['worktree', 'remove'];
  if (options.force) {
    args.push('--force');
  }
  args.push(options.worktreePath);
  runGit(args, options.repoTopLevel);
  runGit(['worktree', 'prune'], options.repoTopLevel);
}
