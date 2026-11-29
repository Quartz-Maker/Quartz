// Where a vault's config folder lives.
//
// Normally a vault keeps its settings in `<vault>/.quartz`. Quartz can also keep them in a global
// config folder under userData, so nothing is added to the vault folder:
//
//   <userData>/global-config/                 shared settings (app.json, appearance.json, hotkeys,
//                                             plugins, themes, snippets, core/community plugin lists…)
//   <userData>/global-config/vaults/<id>/     files that only make sense for one vault (layout,
//                                             bookmarks, property types, graph filters)
//
// Rules, decided when a vault window opens and kept until it closes:
//   1. `<vault>/.quartz` exists          → use it.
//   2. temp vault (opened from the OS)   → global config; per-vault files in its temp dir.
//   3. "Create .quartz in vaults" on     → use `<vault>/.quartz` (created on first write).
//   4. otherwise                         → global config; per-vault files in global-config/vaults/<id>.
//
// The renderer keeps addressing `<vault>/.quartz/…`; the engine's FileSystemAdapter (via the `vault`
// IPC's configPath/statePath) and the legacy vault:* IPC handlers (redirectConfigPath) map those
// paths to the real location.
import { app } from 'electron'
import { existsSync, mkdirSync, rmSync } from 'fs'
import { join, resolve, sep } from 'path'
import { C, R, tempConfigDirs, userData } from './coreState'

/** Config folder name inside a vault (renderer Vault DEFAULT_CONFIG_DIR). */
export const CONFIG_DIR_NAME = '.quartz'

/**
 * Top-level entries of the config folder that belong to one vault (they hold vault paths), kept
 * per vault when the config is global. Keep in sync with PER_VAULT_CONFIG_FILES in
 * src/renderer/src/engine/vault/config.ts.
 */
export const PER_VAULT_CONFIG_FILES = new Set([
  'workspace.json',
  'workspace-mobile.json',
  'workspaces.json',
  'bookmarks.json',
  'starred.json',
  'types.json',
  'graph.json'
])

export interface ConfigLocation {
  /** Shared config folder (replaces `<vault>/.quartz`). */
  configPath: string
  /** Folder for PER_VAULT_CONFIG_FILES. */
  statePath: string
}

/** Vault id → external config location, for vaults whose config is not in the vault folder. */
export const externalConfig = new Map<string, ConfigLocation>()

const base = (): string => userData || app.getPath('userData')
export const globalConfigDir = (): string => join(base(), 'global-config')
const globalStateDir = (id: string): string => join(globalConfigDir(), 'vaults', id)

/** "Create .quartz folder in vaults" (app-wide, quartz.json `createVaultConfig`; default on). */
export const createVaultConfig = (): boolean => C.createVaultConfig !== false

export function setCreateVaultConfig(v: boolean): void {
  if (v) delete C.createVaultConfig
  else C.createVaultConfig = false
}

/** Decide where vault `id` keeps its config (call before its window loads). */
export function resolveConfigLocation(id: string): void {
  externalConfig.delete(id)
  const entry = R[id]
  if (!entry) return
  if (existsSync(join(resolve(entry.path), CONFIG_DIR_NAME))) return
  const tempDir = tempConfigDirs.get(id)
  if (!tempDir && createVaultConfig()) return
  const loc: ConfigLocation = { configPath: globalConfigDir(), statePath: tempDir ?? globalStateDir(id) }
  try {
    mkdirSync(loc.configPath, { recursive: true })
    mkdirSync(loc.statePath, { recursive: true })
  } catch (e) {
    console.error(e)
  }
  externalConfig.set(id, loc)
}

/** Forget the decision for a closed vault window (re-evaluated on next open). */
export function releaseConfigLocation(id: string): void {
  externalConfig.delete(id)
}

/** Delete the per-vault state kept in the global config for a removed vault. */
export function removeGlobalVaultState(id: string): void {
  try {
    rmSync(globalStateDir(id), { recursive: true, force: true })
  } catch {
    /* ignored */
  }
}

/** Map `<vault>/.quartz/<rel>` to `base/<rel>` per the rules above; `rel` uses OS separators. */
export function mapConfigRelPath(loc: ConfigLocation, rel: string): string {
  if (!rel) return loc.configPath
  const first = rel.split(/[\\/]/)[0]
  return join(PER_VAULT_CONFIG_FILES.has(first) ? loc.statePath : loc.configPath, rel)
}

/** Absolute path → where it really lives: `<vault>/.quartz/…` of an externally configured vault maps there. */
export function redirectConfigPath(p: string): string {
  if (typeof p !== 'string' || externalConfig.size === 0) return p
  const abs = resolve(p)
  for (const [id, loc] of externalConfig) {
    if (!R[id]) continue
    const prefix = join(resolve(R[id].path), CONFIG_DIR_NAME)
    if (abs === prefix) return loc.configPath
    if (abs.startsWith(prefix + sep)) return mapConfigRelPath(loc, abs.slice(prefix.length + 1))
  }
  return p
}
