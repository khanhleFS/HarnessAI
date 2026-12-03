<#
.SYNOPSIS
Run dsh-jira-harness inside an isolated non-root Docker container (Tier 3 OS Sandbox).

.EXAMPLE
.\scripts\run-container.ps1 -Key PROJ-123 -RepoPath D:\work\my-repo -Build
.\scripts\run-container.ps1 -Key PROJ-123 -RepoPath D:\work\my-repo -Mode preflight -EnvFile .\bot.env
#>
param(
  [string]$Key = '',
  [string]$RepoPath = (Get-Location).Path,
  [ValidateSet('headless', 'preflight', 'verify')]
  [string]$Mode = 'headless',
  [string]$EnvFile = '',
  [string]$Image = 'dsh-jira-harness:latest',
  [switch]$Build,
  [string]$Memory = '4g',
  [string]$Cpus = '2'
)

$ErrorActionPreference = 'Stop'

if ($Mode -ne 'verify' -and $Key -notmatch '^[A-Z][A-Z0-9_]*-[0-9]+$') {
  Write-Error "Invalid or missing Jira key '$Key' (expected e.g. PROJ-123)."
  exit 2
}

if (-not (Test-Path -LiteralPath $RepoPath -PathType Container)) {
  Write-Error "Target repository directory not found: $RepoPath"
  exit 1
}

$RepoAbs = (Resolve-Path -LiteralPath $RepoPath).Path
$PluginDir = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path

$needBuild = $Build.IsPresent
if (-not $needBuild) {
  docker image inspect $Image *> $null
  if ($LASTEXITCODE -ne 0) {
    $needBuild = $true
  }
}

if ($needBuild) {
  Write-Host "[run-container] Building container image $Image..."
  docker build -t $Image $PluginDir
  if ($LASTEXITCODE -ne 0) {
    exit $LASTEXITCODE
  }
}

$dockerArgs = @(
  'run', '--rm', '--init',
  '--cap-drop=ALL',
  '--security-opt=no-new-privileges:true',
  '--pids-limit=256',
  "--memory=$Memory",
  "--cpus=$Cpus",
  '--tmpfs', '/tmp:rw,nosuid,nodev,size=512m',
  '-v', "${RepoAbs}:/workspace"
)

$emptyEnvMask = $null
try {
  $hostDotEnv = Join-Path $RepoAbs '.env'
  if (Test-Path -LiteralPath $hostDotEnv -PathType Leaf) {
    $emptyEnvMask = [System.IO.Path]::GetTempFileName()
    $dockerArgs += @('-v', "${emptyEnvMask}:/workspace/.env:ro")
  }

  # Never mount ~/.ssh, ~/.aws, ~/.npmrc, or ~/.gitconfig
  if ($EnvFile) {
    if (-not (Test-Path -LiteralPath $EnvFile -PathType Leaf)) {
      Write-Error "Env file not found: $EnvFile"
      exit 1
    }
    $envFileAbs = (Resolve-Path -LiteralPath $EnvFile).Path
    $dockerArgs += @('--env-file', $envFileAbs)
  } else {
    $allowlist = @(
      'DEEPSEEK_API_KEY',
      'JIRA_BASE_URL',
      'JIRA_EMAIL',
      'JIRA_API_TOKEN',
      'JIRA_REQUIRED_LABEL',
      'JIRA_ALLOWED_TRANSITIONS',
      'GH_TOKEN',
      'GITHUB_TOKEN',
      'HARNESS_MAX_FIX_ROUNDS',
      'HARNESS_BRANCH_PREFIX',
      'HARNESS_LOCK_TTL_MINUTES',
      'GIT_AUTHOR_NAME',
      'GIT_AUTHOR_EMAIL',
      'GIT_COMMITTER_NAME',
      'GIT_COMMITTER_EMAIL'
    )
    foreach ($varName in $allowlist) {
      $val = [Environment]::GetEnvironmentVariable($varName)
      if (-not [string]::IsNullOrEmpty($val)) {
        $dockerArgs += @('-e', "${varName}=${val}")
      }
    }
  }

  $cmdArgs = switch ($Mode) {
    'headless'  { @('headless', $Key, '--json') }
    'preflight' { @('preflight', $Key) }
    'verify'    { @('verify', '/workspace') }
  }

  & docker @dockerArgs $Image @cmdArgs
  exit $LASTEXITCODE
}
finally {
  if ($emptyEnvMask -and (Test-Path -LiteralPath $emptyEnvMask)) {
    Remove-Item -LiteralPath $emptyEnvMask -Force -ErrorAction SilentlyContinue
  }
}
