import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AGENT_PRESETS_ROOT, type PresetId } from './roles/shared.ts';

export const BUNDLED_PRESET_IDS: readonly PresetId[] = [
  'jira-prd-planner',
  'jira-spec-analyst',
  'jira-implementer',
  'jira-verifier',
] as const;

export interface BundledPresetInfo {
  id: PresetId;
  name: string;
  description: string;
  sourceDir: string;
  presetYmlPath: string;
  cordisYmlPath: string;
  roleMdPath: string;
}

export interface InstallPresetsResult {
  targetRoot: string;
  installed: PresetId[];
}

export function resolveDshPresetsDir(dshHomeOverride?: string): string {
  const home =
    dshHomeOverride ||
    process.env.DSH_HOME ||
    path.join(os.homedir(), '.dsh');
  return path.join(home, '.agent-presets');
}

function parseSimpleYamlScalar(content: string, key: string): string {
  const match = new RegExp(`^${key}:\\s*(.+)$`, 'm').exec(content);
  if (!match?.[1]) {
    return '';
  }
  return match[1].trim().replace(/^['"]|['"]$/g, '');
}

export function listBundledPresets(presetsRoot: string = AGENT_PRESETS_ROOT): BundledPresetInfo[] {
  return BUNDLED_PRESET_IDS.map((id) => {
    const sourceDir = path.join(presetsRoot, id);
    const presetYmlPath = path.join(sourceDir, 'preset.yml');
    const cordisYmlPath = path.join(sourceDir, 'agent.cordis.yml');
    const roleMdPath = path.join(sourceDir, 'ROLE.md');
    const ymlText = existsSync(presetYmlPath) ? readFileSync(presetYmlPath, 'utf8') : '';
    return {
      id,
      name: parseSimpleYamlScalar(ymlText, 'name') || id,
      description: parseSimpleYamlScalar(ymlText, 'description'),
      sourceDir,
      presetYmlPath,
      cordisYmlPath,
      roleMdPath,
    };
  });
}

/**
 * Copy bundled DSH Agent Presets (`jira-spec-analyst`, `jira-implementer`, `jira-verifier`)
 * into `<dshHome>/.agent-presets/` so `@deepseek-ai/dsh-agent-presets` discovers them automatically.
 */
export function installAgentPresets(
  options: { dshHome?: string; targetPresetsDir?: string; presetsRoot?: string } = {},
): InstallPresetsResult {
  const presetsRoot = options.presetsRoot || AGENT_PRESETS_ROOT;
  const targetRoot = options.targetPresetsDir || resolveDshPresetsDir(options.dshHome);
  mkdirSync(targetRoot, { recursive: true });

  const entries = readdirSync(presetsRoot, { withFileTypes: true });
  const installed: PresetId[] = [];

  for (const presetId of BUNDLED_PRESET_IDS) {
    if (!entries.some((entry) => entry.isDirectory() && entry.name === presetId)) {
      throw new Error(`Bundled preset directory missing: ${path.join(presetsRoot, presetId)}`);
    }
    const src = path.join(presetsRoot, presetId);
    const dest = path.join(targetRoot, presetId);
    mkdirSync(dest, { recursive: true });
    cpSync(path.join(src, 'preset.yml'), path.join(dest, 'preset.yml'), { force: true });
    cpSync(path.join(src, 'agent.cordis.yml'), path.join(dest, 'agent.cordis.yml'), { force: true });
    cpSync(path.join(src, 'ROLE.md'), path.join(dest, 'ROLE.md'), { force: true });
    installed.push(presetId);
  }

  return { targetRoot, installed };
}
