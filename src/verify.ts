import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

export interface VerifyCommandResult {
  command: string;
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface VerifyRepoResult {
  status: 'PASS' | 'FAIL' | 'NO_BUILD_FILE';
  exitCode: 0 | 1 | 2;
  cwd: string;
  commands: VerifyCommandResult[];
  summary: string;
}

function hasNpmScript(pkgJsonPath: string, scriptName: string): boolean {
  try {
    const pkg = JSON.parse(readFileSync(pkgJsonPath, 'utf8')) as {
      scripts?: Record<string, string>;
    };
    return Boolean(pkg.scripts?.[scriptName]);
  } catch {
    return false;
  }
}

async function runSingleCommand(
  exe: string,
  args: string[],
  cwd: string,
  signal?: AbortSignal,
): Promise<VerifyCommandResult> {
  const display = [exe, ...args].join(' ');
  const isWin = process.platform === 'win32';

  return await new Promise<VerifyCommandResult>((resolve) => {
    const child = isWin
      ? spawn('cmd.exe', ['/d', '/s', '/c', display], {
          cwd,
          signal,
          stdio: ['ignore', 'pipe', 'pipe'],
        })
      : spawn(exe, args, {
          cwd,
          signal,
          stdio: ['ignore', 'pipe', 'pipe'],
        });

    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', (err) => {
      stderr += `\n${err.message}`;
      resolve({ command: display, exitCode: 1, stdout, stderr });
    });
    child.on('close', (code) => {
      resolve({ command: display, exitCode: code ?? 1, stdout, stderr });
    });
  });
}

function tailLines(text: string, maxLines = 40): string {
  const trimmed = text.trim();
  if (!trimmed) {
    return '';
  }
  const lines = trimmed.split(/\r?\n/);
  if (lines.length <= maxLines) {
    return trimmed;
  }
  return `…[${lines.length - maxLines} earlier lines omitted]\n${lines.slice(-maxLines).join('\n')}`;
}

/**
 * Fixed verification entry point (cross-platform TypeScript replacement for `verify.sh`).
 * Exit codes: 0 = PASS, 1 = FAIL, 2 = NO_BUILD_FILE.
 */
export async function verifyRepo(
  rawCwd?: string,
  signal?: AbortSignal,
): Promise<VerifyRepoResult> {
  const cwd = path.resolve(rawCwd || process.env.HARNESS_REPO_DIR || process.cwd());
  if (!existsSync(cwd)) {
    return {
      status: 'NO_BUILD_FILE',
      exitCode: 2,
      cwd,
      commands: [],
      summary: `Repository directory does not exist: ${cwd}`,
    };
  }

  const pomXml = path.join(cwd, 'pom.xml');
  const gradlew = process.platform === 'win32'
    ? path.join(cwd, 'gradlew.bat')
    : path.join(cwd, 'gradlew');
  const packageJson = path.join(cwd, 'package.json');
  const pyprojectToml = path.join(cwd, 'pyproject.toml');
  const setupPy = path.join(cwd, 'setup.py');

  const planned: Array<{ exe: string; args: string[] }> = [];

  if (existsSync(pomXml)) {
    planned.push({ exe: 'mvn', args: ['-B', '-q', 'verify'] });
  } else if (existsSync(gradlew)) {
    planned.push({
      exe: process.platform === 'win32' ? 'gradlew.bat' : './gradlew',
      args: ['--quiet', 'check'],
    });
  } else if (existsSync(packageJson)) {
    if (hasNpmScript(packageJson, 'test')) {
      planned.push({ exe: 'npm', args: ['test'] });
    }
    if (hasNpmScript(packageJson, 'build')) {
      planned.push({ exe: 'npm', args: ['run', 'build'] });
    }
    if (planned.length === 0) {
      return {
        status: 'NO_BUILD_FILE',
        exitCode: 2,
        cwd,
        commands: [],
        summary: 'package.json found, but neither "test" nor "build" script is defined.',
      };
    }
  } else if (existsSync(pyprojectToml) || existsSync(setupPy)) {
    const pyExe = process.platform === 'win32' ? 'python' : 'python3';
    planned.push({ exe: pyExe, args: ['-m', 'pytest', '-q'] });
  } else {
    return {
      status: 'NO_BUILD_FILE',
      exitCode: 2,
      cwd,
      commands: [],
      summary: 'No known build file (pom.xml, gradlew, package.json, pyproject.toml, setup.py).',
    };
  }

  const results: VerifyCommandResult[] = [];
  let failed = false;
  const reportLines: string[] = [];

  for (const step of planned) {
    const result = await runSingleCommand(step.exe, step.args, cwd, signal);
    results.push(result);
    reportLines.push(`CMD: ${result.command}`);
    const combinedOut = [tailLines(result.stdout, 30), tailLines(result.stderr, 30)]
      .filter(Boolean)
      .join('\n');
    if (combinedOut) {
      reportLines.push(combinedOut);
    }
    reportLines.push(`EXIT: ${result.exitCode}  (${result.command})`);
    if (result.exitCode !== 0) {
      failed = true;
    }
  }

  const status = failed ? 'FAIL' : 'PASS';
  reportLines.push(`RESULT: ${status}`);

  return {
    status,
    exitCode: failed ? 1 : 0,
    cwd,
    commands: results,
    summary: reportLines.join('\n'),
  };
}
