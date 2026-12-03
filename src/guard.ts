import { execFileSync } from 'node:child_process';
import path from 'node:path';
import type { ToolExecution, ToolGuard } from '@deepseek-ai/dsh-tools';

export const PROTECTED_BRANCHES = new Set([
  'main',
  'master',
  'develop',
  'release',
  'production',
  'prod',
]);

export interface GuardOptions {
  branchPrefix?: string;
  allowCiEdit?: boolean;
  defaultCwd?: string;
}

const GUARDED_WRITE_PATTERNS: readonly RegExp[] = [
  /(^|\/)\.github\/workflows\//i,
  /(^|\/)\.gitlab-ci\.yml$/i,
  /(^|\/)Jenkinsfile$/i,
  /(^|\/)\.git\//i,
  /(^|\/)\.claude\//i,
  /(^|\/)\.dsh\//i,
  /(^|\/)agent-presets\//i,
  /(^|\/)hooks\/guard\.py$/i,
  /(^|\/)hooks\/hooks\.json$/i,
  /(^|\/)src\/guard\.ts$/i,
  /(^|\/)src\/roles\//i,
  /(^|\/)lib\/guard\.js$/i,
  /(^|\/)lib\/roles\//i,
  /(^|\/)cordis(\.dev)?\.patch\.yml$/i,
];

const GUARDED_CMD_WRITE_PATTERNS: readonly RegExp[] = [
  /(^|[\s/'"=(])\.github\/workflows\//i,
  /(^|[\s/'"=(])\.gitlab-ci\.yml\b/i,
  /(^|[\s/'"=(])Jenkinsfile\b/i,
  /(^|[\s/'"=(])\.git\//i,
  /(^|[\s/'"=(])\.claude\//i,
  /(^|[\s/'"=(])\.dsh\//i,
  /(^|[\s/'"=(])agent-presets\//i,
  /(^|[\s/'"=(])hooks\/guard\.py\b/i,
  /(^|[\s/'"=(])hooks\/hooks\.json\b/i,
  /(^|[\s/'"=(])src\/guard\.ts\b/i,
  /(^|[\s/'"=(])src\/roles\//i,
  /(^|[\s/'"=(])lib\/guard\.js\b/i,
  /(^|[\s/'"=(])lib\/roles\//i,
  /(^|[\s/'"=(])cordis(\.dev)?\.patch\.yml\b/i,
];

const SECRET_PATH_PATTERNS: readonly RegExp[] = [
  /(^|\/)\.env(\.|$)/i,
  /(^|\/)\.credentials\.ya?ml$/i,
  /(^|\/)\.ssh\//i,
  /(^|\/)\.aws\//i,
  /(^|\/)\.npmrc$/i,
  /(^|\/)\.netrc$/i,
  /(^|\/)\.git-credentials$/i,
  /(^|\/)id_(rsa|ed25519|ecdsa)(\.pub)?$/i,
  /(^|\/)gh\/hosts\.ya?ml$/i,
];

const SECRET_CMD_PATTERNS: readonly RegExp[] = [
  /(^|[\s/'"=(])\.env\b/i,
  /(^|[\s/'"=(])\.credentials\.ya?ml\b/i,
  /(^|[\s/'"=(])\.ssh\//i,
  /(^|[\s/'"=(])\.aws\//i,
  /(^|[\s/'"=(])\.npmrc\b/i,
  /(^|[\s/'"=(])\.netrc\b/i,
  /(^|[\s/'"=(])\.git-credentials\b/i,
  /(^|[\s/'"=(])id_(rsa|ed25519|ecdsa)(\.pub)?\b/i,
  /(^|[\s/'"=(])gh\/hosts\.ya?ml\b/i,
];

const ENV_SECRETS_RE =
  /\$\{?(JIRA_API_TOKEN|JIRA_EMAIL|GITHUB_TOKEN|GH_TOKEN|DEEPSEEK_API_KEY|ANTHROPIC_API_KEY|AWS_SECRET_ACCESS_KEY|OPENAI_API_KEY)\b/;

const WRITE_VERB_RE =
  /(^|[;&|]\s*)(sudo\s+)?(sed\s+(-[a-zA-Z]*i|--in-place)|tee\b|cp\b|mv\b|rm\b|install\b|truncate\b|dd\b|chmod\b|chown\b|ln\b|touch\b|mkdir\b|(python[0-9.]*|node)\s+(-c|-e)|perl\s+-[a-z]*i)/;

const COMMAND_PREFIXES = new Set(['sudo', 'command', 'exec', 'nohup', 'time', 'env']);
const GIT_VALUE_FLAGS = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace']);
const GIT_BOOL_FLAGS = new Set(['--no-pager', '-p', '--paginate', '--literal-pathspecs']);

const SHELL_TOOL_NAMES = new Set([
  'bash',
  'Bash',
  'pwsh',
  'powershell',
  'PowerShell',
  'shell',
  'sh',
  'exec',
  'exec_command',
  'run_command',
  'terminal',
]);

const WRITE_TOOL_NAMES = new Set([
  'write',
  'edit',
  'write_file',
  'edit_file',
  'multi_edit',
  'Write',
  'Edit',
  'MultiEdit',
  'NotebookEdit',
]);

const READ_TOOL_NAMES = new Set(['read', 'read_file', 'Read']);

function plainPath(rawPath: string): string {
  return rawPath.replace(/\\/g, '/').trim();
}

function baseName(rawPath: string): string {
  const normalized = plainPath(rawPath).replace(/\/+$/, '');
  const idx = normalized.lastIndexOf('/');
  return idx >= 0 ? normalized.slice(idx + 1) : normalized;
}

function cleanToken(token: string): string {
  return token.trim().replace(/^[\$\("'']+/, '').replace(/^`+/, '').replace(/[\)"'`;]+$/, '');
}

/**
 * POSIX-style shell tokenizer matching Python's `shlex.split` behavior.
 */
export function tokenizeShell(segment: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let hasToken = false;
  let quote: "'" | '"' | null = null;

  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i]!;
    if (quote === "'") {
      if (ch === "'") {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (quote === '"') {
      if (ch === '"') {
        quote = null;
      } else if (ch === '\\' && i + 1 < segment.length) {
        i += 1;
        current += segment[i]!;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      hasToken = true;
      continue;
    }
    if (ch === '\\' && i + 1 < segment.length) {
      i += 1;
      current += segment[i]!;
      hasToken = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (hasToken) {
        tokens.push(current);
        current = '';
        hasToken = false;
      }
      continue;
    }
    current += ch;
    hasToken = true;
  }

  if (hasToken) {
    tokens.push(current);
  }
  return tokens;
}

function* commandSegments(command: string, depth = 0): Generator<string> {
  for (const raw of command.split(/&&|\|\||;|\n|\|/)) {
    const trimmed = raw.trim();
    if (trimmed) {
      yield trimmed;
    }
  }
  if (depth >= 3) {
    return;
  }
  for (const token of tokenizeShell(command)) {
    if (token.includes(' ') && /\b(git|gh|sh|bash|eval)\b/.test(token)) {
      yield* commandSegments(token, depth + 1);
    }
  }
}

function isExampleEnv(rawPath: string): boolean {
  const name = baseName(rawPath).toLowerCase();
  return (
    name.startsWith('.env.') &&
    (name.endsWith('.example') || name.endsWith('.sample') || name.endsWith('.template'))
  );
}

export function currentBranch(cwd: string): string {
  const commands: readonly (readonly string[])[] = [
    ['symbolic-ref', '--short', 'HEAD'],
    ['rev-parse', '--abbrev-ref', 'HEAD'],
  ];
  for (const args of commands) {
    try {
      const stdout = execFileSync('git', [...args], {
        cwd: cwd || undefined,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 5000,
      }).trim();
      if (stdout) {
        return stdout;
      }
    } catch {
      return '';
    }
  }
  return '';
}

function gitSubcommandIndex(tokens: readonly string[], subcommand: string): number {
  for (let index = 0; index < tokens.length; index += 1) {
    if (baseName(cleanToken(tokens[index]!)) !== 'git') {
      continue;
    }
    let cursor = index + 1;
    while (cursor < tokens.length) {
      const candidate = cleanToken(tokens[cursor]!);
      if (GIT_VALUE_FLAGS.has(candidate)) {
        cursor += 2;
        continue;
      }
      if (GIT_BOOL_FLAGS.has(candidate) || candidate.startsWith('-')) {
        cursor += 1;
        continue;
      }
      break;
    }
    if (cursor < tokens.length && cleanToken(tokens[cursor]!) === subcommand) {
      return cursor;
    }
  }
  return -1;
}

function extractGitCwd(tokens: readonly string[], fallbackCwd: string): string {
  let effectiveCwd = fallbackCwd;
  for (let index = 0; index < tokens.length; index += 1) {
    if (baseName(cleanToken(tokens[index]!)) !== 'git') {
      continue;
    }
    let cursor = index + 1;
    while (cursor < tokens.length) {
      const candidate = cleanToken(tokens[cursor]!);
      if (candidate === '-C' && cursor + 1 < tokens.length) {
        const target = cleanToken(tokens[cursor + 1]!);
        if (target) {
          effectiveCwd = path.resolve(effectiveCwd, target);
        }
        cursor += 2;
        continue;
      }
      if (candidate.startsWith('-C') && candidate.length > 2) {
        effectiveCwd = path.resolve(effectiveCwd, candidate.slice(2));
        cursor += 1;
        continue;
      }
      if (GIT_VALUE_FLAGS.has(candidate)) {
        cursor += 2;
        continue;
      }
      if (GIT_BOOL_FLAGS.has(candidate) || candidate.startsWith('-')) {
        cursor += 1;
        continue;
      }
      break;
    }
    break;
  }
  return effectiveCwd;
}

function pushReason(tokens: readonly string[], cwd: string, branchPrefix: string): string | undefined {
  const index = gitSubcommandIndex(tokens, 'push');
  if (index < 0) {
    return undefined;
  }
  const forbiddenFlags = new Set([
    '-f',
    '--force',
    '-d',
    '--delete',
    '--mirror',
    '--all',
    '--tags',
    '--prune',
    '--no-verify',
    '--force-with-lease',
    '--force-if-includes',
  ]);

  for (const rawArg of tokens.slice(index + 1)) {
    const arg = cleanToken(rawArg);
    if (
      forbiddenFlags.has(arg) ||
      arg.startsWith('--force') ||
      arg.startsWith('+') ||
      arg.startsWith(':')
    ) {
      return `git push option '${arg}' is not allowed (no force/delete/tags/mirror).`;
    }
    const refPart = arg.split(':').at(-1)?.replace(/^refs\/heads\//, '') ?? '';
    if (PROTECTED_BRANCHES.has(refPart)) {
      return `pushing to protected branch '${refPart}' is not allowed. Push ${branchPrefix}* only.`;
    }
  }

  const branch = currentBranch(extractGitCwd(tokens, cwd));
  if (!branch.startsWith(branchPrefix)) {
    return `current branch '${branch}' does not start with '${branchPrefix}'. Only ${branchPrefix}* branches may be pushed.`;
  }
  return undefined;
}

function commitReason(tokens: readonly string[], cwd: string, branchPrefix: string): string | undefined {
  if (gitSubcommandIndex(tokens, 'commit') < 0) {
    return undefined;
  }
  const branch = currentBranch(extractGitCwd(tokens, cwd));
  if (PROTECTED_BRANCHES.has(branch)) {
    return `committing on protected branch '${branch}' is not allowed; create a ${branchPrefix}* branch first.`;
  }
  if (!branch || !branch.startsWith(branchPrefix)) {
    return `committing on branch '${branch || 'HEAD'}' is not allowed; commits must be on a ${branchPrefix}* branch.`;
  }
  return undefined;
}

function gitAdminReason(tokens: readonly string[]): string | undefined {
  if (
    gitSubcommandIndex(tokens, 'config') >= 0 &&
    tokens.some((raw) => {
      const token = cleanToken(raw);
      return token === '--global' || token === '--system' || token.startsWith('alias.');
    })
  ) {
    return 'changing global git config or aliases is not allowed.';
  }

  const remoteIdx = gitSubcommandIndex(tokens, 'remote');
  if (
    remoteIdx >= 0 &&
    tokens.slice(remoteIdx + 1).some((raw) => {
      const token = cleanToken(raw);
      return token === 'add' || token === 'set-url' || token === 'remove' || token === 'rename';
    })
  ) {
    return 'changing git remotes is not allowed.';
  }
  return undefined;
}

function ghReason(tokens: readonly string[]): string | undefined {
  const names = tokens.map((token) => baseName(cleanToken(token)));
  const start = names.indexOf('gh');
  if (start < 0) {
    return undefined;
  }
  const rest = tokens.slice(start + 1).map((token) => cleanToken(token));
  if (rest[0] === 'pr' && (rest[1] === 'merge' || rest[1] === 'close' || rest[1] === 'reopen')) {
    return 'merging/closing PRs is reserved for humans.';
  }
  if (rest[0] === 'pr' && rest[1] === 'ready') {
    return 'converting a draft PR to ready is reserved for humans.';
  }
  if (rest[0] === 'secret') {
    return 'managing GitHub secrets is not allowed.';
  }
  if (rest[0] === 'repo' && (rest[1] === 'delete' || rest[1] === 'archive' || rest[1] === 'edit')) {
    return `gh repo ${rest[1]} is not allowed.`;
  }
  if (rest[0] === 'workflow' && (rest[1] === 'run' || rest[1] === 'disable' || rest[1] === 'enable')) {
    return `gh workflow ${rest[1]} is not allowed.`;
  }
  if (rest[0] === 'release' && (rest[1] === 'create' || rest[1] === 'delete' || rest[1] === 'edit')) {
    return `gh release ${rest[1]} is not allowed.`;
  }
  if (rest[0] === 'auth' && rest[1] === 'token') {
    return 'printing the GitHub token is not allowed.';
  }
  if (rest[0] === 'api') {
    let method = 'GET';
    const apiArgs = rest.slice(1);
    for (let idx = 0; idx < apiArgs.length; idx += 1) {
      const arg = apiArgs[idx]!;
      if ((arg === '-X' || arg === '--method') && idx + 1 < apiArgs.length) {
        method = apiArgs[idx + 1]!.toUpperCase();
      } else if (arg.startsWith('--method=')) {
        method = arg.slice('--method='.length).toUpperCase();
      }
    }
    const writes =
      (method !== 'GET' && method !== 'HEAD') ||
      apiArgs.some(
        (arg) =>
          arg === '-f' ||
          arg === '--field' ||
          arg === '-F' ||
          arg === '--raw-field' ||
          arg === '--input' ||
          arg.startsWith('--field=') ||
          arg.startsWith('--raw-field=') ||
          arg.startsWith('--input='),
      );
    if (writes) {
      return 'gh api writes are not allowed; only GET/HEAD requests may pass.';
    }
  }
  return undefined;
}

function rmReason(tokens: readonly string[]): string | undefined {
  if (tokens.length === 0 || baseName(cleanToken(tokens[0]!)) !== 'rm') {
    return undefined;
  }
  if (tokens.includes('--no-preserve-root')) {
    return 'rm --no-preserve-root is not allowed.';
  }
  const dangerousTargets = new Set(['/', '/*', '~', '~/', '$HOME', '$HOME/', '..', '../', '*']);
  for (const token of tokens.slice(1)) {
    if (token.startsWith('-')) {
      continue;
    }
    const value = token.replace(/^['"]+|['"]+$/g, '');
    if (dangerousTargets.has(value)) {
      return `destructive rm on '${value}' is not allowed.`;
    }
  }
  return undefined;
}

function downloadExecReason(command: string): string | undefined {
  if (/(curl|wget)\b[^|;&]*\|\s*(sudo\s+)?(ba|z|da|k)?sh\b/.test(command)) {
    return 'piping a download into a shell is not allowed.';
  }
  if (/\b(curl|wget)\b/.test(command) && /\b(ba|z|da|k)?sh\s+[^\s|;&]+/.test(command)) {
    return 'downloading and executing a script in one command is not allowed.';
  }
  return undefined;
}

function bareEnvReason(tokens: readonly string[]): string | undefined {
  if (tokens.length === 0 || baseName(cleanToken(tokens[0]!)) !== 'env') {
    return undefined;
  }
  for (const raw of tokens.slice(1)) {
    const token = cleanToken(raw);
    if (!token || token.startsWith('-')) {
      continue;
    }
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(token)) {
      continue;
    }
    return undefined;
  }
  return 'listing the environment is not allowed.';
}

function secretReason(command: string): string | undefined {
  if (ENV_SECRETS_RE.test(command)) {
    return 'reading secret environment variables is not allowed.';
  }
  if (/\bprintenv\b/.test(command)) {
    return 'printenv is not allowed.';
  }
  if (
    /\bnode\b[\s\S]*\bprocess\.env\b/.test(command) ||
    /\bpython[0-9.]*\b[\s\S]*\bos\.(environ|getenv)\b/.test(command) ||
    /\bperl\b[\s\S]*[%$]ENV\b/.test(command) ||
    /(\$env:|Get-ChildItem\s+Env:|(?:dir|ls)\s+env:)/i.test(command)
  ) {
    return 'inspecting environment variables from an inline script is not allowed.';
  }
  const stripped = plainPath(command).replace(/\.env\.(example|sample|template)\b/gi, '');
  if (/(^|[\s/'"=(])\.e[*?\[]/i.test(stripped) || /(^|[\s/'"=(])\.env[*?\[]/i.test(stripped)) {
    return 'access to secret/credential files via wildcards is not allowed.';
  }
  if (SECRET_CMD_PATTERNS.some((pattern) => pattern.test(stripped))) {
    return 'access to secret/credential files is not allowed.';
  }
  return undefined;
}

function bashWriteReason(command: string, allowCiEdit: boolean): string | undefined {
  if (allowCiEdit) {
    return undefined;
  }
  if (!WRITE_VERB_RE.test(command) && !/>>?/.test(command)) {
    return undefined;
  }
  const normalized = plainPath(command);
  if (GUARDED_CMD_WRITE_PATTERNS.some((pattern) => pattern.test(normalized))) {
    return 'editing CI config, git internals or guard files is not allowed (set HARNESS_ALLOW_CI_EDIT=1 to override on purpose).';
  }
  return undefined;
}

/**
 * Evaluate a shell command string and return a block reason, or `undefined` to allow.
 */
export function checkCommand(
  command: string,
  cwd: string = process.cwd(),
  options: GuardOptions = {},
): string | undefined {
  const branchPrefix = options.branchPrefix ?? process.env.HARNESS_BRANCH_PREFIX ?? 'ai/';
  const allowCiEdit = options.allowCiEdit ?? process.env.HARNESS_ALLOW_CI_EDIT === '1';
  let effectiveCwd = cwd;

  for (const segment of commandSegments(command)) {
    let tokens = tokenizeShell(segment);
    const bareEnv = bareEnvReason(tokens);
    if (bareEnv) {
      return bareEnv;
    }
    while (tokens.length > 0 && COMMAND_PREFIXES.has(cleanToken(tokens[0]!))) {
      tokens = tokens.slice(1);
    }
    if (tokens.length === 0) {
      continue;
    }
    if (cleanToken(tokens[0]!) === 'cd' && tokens.length === 2) {
      const target = cleanToken(tokens[1]!);
      if (target && !target.startsWith('-')) {
        effectiveCwd = path.resolve(effectiveCwd, target);
        continue;
      }
    }
    const reason =
      pushReason(tokens, effectiveCwd, branchPrefix) ??
      commitReason(tokens, effectiveCwd, branchPrefix) ??
      gitAdminReason(tokens) ??
      ghReason(tokens) ??
      rmReason(tokens);
    if (reason) {
      return reason;
    }
  }

  return (
    secretReason(command) ??
    downloadExecReason(command) ??
    bashWriteReason(command, allowCiEdit)
  );
}

/**
 * Evaluate a file path for read/write tools and return a block reason, or `undefined` to allow.
 */
export function checkPath(
  filePath: string,
  options: { allowCiEdit?: boolean; readOnly?: boolean } = {},
): string | undefined {
  const normalized = plainPath(filePath);
  if (!normalized || isExampleEnv(normalized)) {
    return undefined;
  }
  if (SECRET_PATH_PATTERNS.some((pattern) => pattern.test(normalized))) {
    return `access to '${filePath}' is not allowed (secret/credential file).`;
  }
  if (options.readOnly) {
    return undefined;
  }
  const allowCiEdit = options.allowCiEdit ?? process.env.HARNESS_ALLOW_CI_EDIT === '1';
  if (allowCiEdit) {
    return undefined;
  }
  if (GUARDED_WRITE_PATTERNS.some((pattern) => pattern.test(normalized))) {
    return `editing '${filePath}' is not allowed (CI config, git internals or guard files). Set HARNESS_ALLOW_CI_EDIT=1 to override on purpose.`;
  }
  return undefined;
}

function extractStringField(obj: Record<string, unknown>, keys: readonly string[]): string {
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === 'string' && value.trim()) {
      return value;
    }
  }
  return '';
}

/**
 * Evaluate any DSH tool call (shell, write/edit, read) and return a denial reason if blocked.
 */
export function evaluateToolCall(
  toolName: string,
  rawArgs: unknown,
  cwd: string = process.cwd(),
  options: GuardOptions = {},
): string | undefined {
  const args =
    rawArgs && typeof rawArgs === 'object' ? (rawArgs as Record<string, unknown>) : {};

  if (SHELL_TOOL_NAMES.has(toolName)) {
    const command = extractStringField(args, ['command', 'cmd', 'script']);
    if (!command) {
      return undefined;
    }
    const toolCwd = extractStringField(args, ['cwd', 'workdir', 'workingDirectory']) || cwd;
    return checkCommand(command, toolCwd, options);
  }

  if (WRITE_TOOL_NAMES.has(toolName)) {
    const targetPath = extractStringField(args, [
      'path',
      'file_path',
      'filePath',
      'notebook_path',
      'target_file',
    ]);
    return targetPath ? checkPath(targetPath, { allowCiEdit: options.allowCiEdit }) : undefined;
  }

  if (READ_TOOL_NAMES.has(toolName)) {
    const targetPath = extractStringField(args, ['path', 'file_path', 'filePath']);
    return targetPath ? checkPath(targetPath, { readOnly: true }) : undefined;
  }

  return undefined;
}

/**
 * Create a monotonic `ToolGuard` for `ctx.tools.guard(...)` in DeepSeek Harness.
 */
export function createToolGuard(getOptions: (cwd: string) => GuardOptions): ToolGuard {
  return (exec: Readonly<ToolExecution>): string | undefined => {
    const sessionCwd = exec.agent?.session?.header?.cwd || process.cwd();
    const opts = getOptions(sessionCwd);
    const effectiveCwd = opts.defaultCwd || sessionCwd;
    const reason = evaluateToolCall(exec.name, exec.arguments, effectiveCwd, opts);
    return reason ? `[dsh-jira-harness guard] BLOCKED: ${reason}` : undefined;
  };
}
