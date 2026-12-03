import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Context } from '@deepseek-ai/cordis';
import type { SkillInvocationPolicy, SkillRegistration } from '@deepseek-ai/dsh-skill';
import { type HarnessPluginConfig, resolveHarnessConfig } from './config.ts';

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const SKILLS_ROOT = path.join(PACKAGE_ROOT, 'skills');

export const BUNDLED_SKILL_NAMES = [
  'jira-ticket-workflow',
  'ticket',
  'fix-review',
  'plan-prd',
  'run-backlog',
] as const;
export type BundledSkillName = (typeof BUNDLED_SKILL_NAMES)[number];

export interface ParsedSkillFile {
  name: string;
  description: string;
  whenToUse?: string;
  invocation: SkillInvocationPolicy;
  body: string;
  filePath: string;
  directoryPath: string;
}

function parseFrontmatter(raw: string): { meta: Record<string, string>; body: string } {
  const normalized = raw.replace(/\r\n/g, '\n');
  if (!normalized.startsWith('---\n')) {
    return { meta: {}, body: normalized.trim() };
  }
  const closingIndex = normalized.indexOf('\n---\n', 4);
  if (closingIndex < 0) {
    return { meta: {}, body: normalized.trim() };
  }
  const frontmatterBlock = normalized.slice(4, closingIndex);
  const body = normalized.slice(closingIndex + 5).trim();
  const meta: Record<string, string> = {};

  for (const rawLine of frontmatterBlock.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }
    const colonIdx = line.indexOf(':');
    if (colonIdx < 0) {
      continue;
    }
    const key = line.slice(0, colonIdx).trim();
    let value = line.slice(colonIdx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    meta[key] = value;
  }

  return { meta, body };
}

function parseBool(raw: string | undefined, defaultValue: boolean): boolean {
  if (raw === undefined) {
    return defaultValue;
  }
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'true' || normalized === '1' || normalized === 'yes') {
    return true;
  }
  if (normalized === 'false' || normalized === '0' || normalized === 'no') {
    return false;
  }
  return defaultValue;
}

function interpolateTemplate(template: string, vars: Record<string, string>): string {
  return template.replace(/\{\{([a-zA-Z0-9_]+)\}\}/g, (full, key: string) =>
    Object.prototype.hasOwnProperty.call(vars, key) ? vars[key]! : full,
  );
}

/**
 * Load and parse one `skills/<skillName>/SKILL.md` file from disk.
 */
export function loadSkillMarkdown(
  skillName: BundledSkillName,
  skillsRoot: string = SKILLS_ROOT,
): ParsedSkillFile {
  const directoryPath = path.join(skillsRoot, skillName);
  const filePath = path.join(directoryPath, 'SKILL.md');
  const raw = readFileSync(filePath, 'utf8');
  const { meta, body } = parseFrontmatter(raw);

  const disableModelInvocation = parseBool(meta['disable-model-invocation'], false);
  const userInvocable = parseBool(meta['user-invocable'], true);

  return {
    name: meta.name || skillName,
    description: meta.description || `Bundled ${skillName} skill`,
    whenToUse: meta['when-to-use'] || undefined,
    invocation: {
      modelInvocable: !disableModelInvocation,
      userInvocable,
    },
    body,
    filePath,
    directoryPath,
  };
}

export function buildWorkflowSkillContent(
  branchPrefix = 'ai/',
  maxFixRounds = 3,
  skillsRoot: string = SKILLS_ROOT,
): string {
  const parsed = loadSkillMarkdown('jira-ticket-workflow', skillsRoot);
  return interpolateTemplate(parsed.body, {
    branchPrefix,
    maxFixRounds: String(maxFixRounds),
  });
}

export function buildTicketSkillContent(
  targetTicket = '<JIRA-KEY>',
  branchPrefix = 'ai/',
  maxFixRounds = 3,
  skillsRoot: string = SKILLS_ROOT,
): string {
  const parsed = loadSkillMarkdown('ticket', skillsRoot);
  return interpolateTemplate(parsed.body, {
    targetTicket,
    branchPrefix,
    maxFixRounds: String(maxFixRounds),
  });
}

export function buildFixReviewSkillContent(
  targetPr = '<PR-NUMBER>',
  branchPrefix = 'ai/',
  maxFixRounds = 3,
  allowOtherPr = false,
  skillsRoot: string = SKILLS_ROOT,
): string {
  const parsed = loadSkillMarkdown('fix-review', skillsRoot);
  return interpolateTemplate(parsed.body, {
    targetPr,
    branchPrefix,
    maxFixRounds: String(maxFixRounds),
    allowOtherPrNote: allowOtherPr
      ? 'đang bật override qua allowOtherPr'
      : 'trừ khi cấu hình HARNESS_ALLOW_OTHER_PR=1',
  });
}

export function buildPlanPrdSkillContent(
  defaultProject = '<PROJECT>',
  skillsRoot: string = SKILLS_ROOT,
): string {
  const parsed = loadSkillMarkdown('plan-prd', skillsRoot);
  return interpolateTemplate(parsed.body, {
    defaultProject: defaultProject || '<PROJECT>',
  });
}

export function buildRunBacklogSkillContent(
  defaultProject = '<PROJECT>',
  branchPrefix = 'ai/',
  maxFixRounds = 3,
  skillsRoot: string = SKILLS_ROOT,
): string {
  const parsed = loadSkillMarkdown('run-backlog', skillsRoot);
  return interpolateTemplate(parsed.body, {
    defaultProject: defaultProject || '<PROJECT>',
    branchPrefix,
    maxFixRounds: String(maxFixRounds),
  });
}

export function renderHeadlessTicketPrompt(
  rawKey: string,
  pluginConfig: HarnessPluginConfig = {},
  cwd: string = process.cwd(),
): string {
  const resolved = resolveHarnessConfig(pluginConfig, cwd);
  return [
    buildWorkflowSkillContent(resolved.branchPrefix, resolved.maxFixRounds),
    '',
    '---',
    '',
    buildTicketSkillContent(rawKey, resolved.branchPrefix, resolved.maxFixRounds),
  ].join('\n');
}

/**
 * Register all bundled `skills/<name>/SKILL.md` definitions into `ctx.skills`.
 */
export function registerHarnessSkills(
  ctx: Context,
  pluginConfig: HarnessPluginConfig = {},
  skillsRoot: string = SKILLS_ROOT,
): () => void {
  const resolved = resolveHarnessConfig(pluginConfig);
  const templateVars: Record<string, string> = {
    targetTicket: '<JIRA-KEY>',
    targetPr: '<PR-NUMBER>',
    defaultProject: resolved.defaultProject || '<PROJECT>',
    branchPrefix: resolved.branchPrefix,
    maxFixRounds: String(resolved.maxFixRounds),
    allowOtherPrNote: resolved.allowOtherPr
      ? 'đang bật override qua allowOtherPr'
      : 'trừ khi cấu hình HARNESS_ALLOW_OTHER_PR=1',
  };

  const disposers: Array<() => void> = [];

  for (const skillName of BUNDLED_SKILL_NAMES) {
    const parsed = loadSkillMarkdown(skillName, skillsRoot);
    const registration: SkillRegistration = {
      name: parsed.name,
      description: parsed.description,
      ...(parsed.whenToUse ? { whenToUse: parsed.whenToUse } : {}),
      source: 'bundled',
      invocation: parsed.invocation,
      path: parsed.filePath,
      resourceBase: {
        kind: 'directory',
        path: parsed.directoryPath,
      },
      content: interpolateTemplate(parsed.body, templateVars),
    };
    disposers.push(ctx.skills.register(registration));
  }

  return () => {
    for (const dispose of disposers.reverse()) {
      dispose();
    }
  };
}
