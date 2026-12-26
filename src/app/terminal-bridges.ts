/**
 * Host-side implementations of the terminal bridges.
 *
 * One registration point keeps every host feature module off the terminal's
 * import graph: the terminal reads these Cordis events and the host row owns
 * the implementations.
 *
 * @module dsh-pi/terminal-bridges
 */

import type { Context } from '@deepseek-ai/cordis'
import { readAuxiliaryModels, setAuxiliaryModel } from '../providers/models/auxiliary-model.js'
import {
  customToolsStatus,
  customToolsStatusText,
  reloadCustomTools,
  trustCustomTools,
  untrustCustomTools,
} from '../tools/custom-tools.js'
import { createBackup, deleteBackup, listBackups, verifyBackup } from '../storage/data/data-backups.js'
import { assertRemovable, dataSummary, formatBytes, updateModels } from '../storage/data/data-center.js'
import { archiveHistory, labelHistory, listHistory, previewHistory } from '../storage/data/data-history.js'
import { formatMaintenance, runMaintenance } from '../storage/data/maintenance.js'
import {
  mergeDeclaredModels,
  readDeclaredProviderModels,
  refreshProviderModels,
  resolveRouteKey,
} from '../providers/models/model-catalog.js'
import { readProviderProfiles } from '../shared/providers/provider-profiles.js'
import {
  addProviderKey,
  describeProviderKeySlots,
  removeProviderKey,
  setProviderKey,
} from '../providers/keys/provider-keys.js'
import {
  createScannerRunner,
  isSecurityEnabled,
  listScans,
  planLines,
  readScan,
  readSecurityConfig,
  runScanner,
  saveScan,
  scanPlan,
  scanRows,
} from '../security/security.js'
import { checkSelfUpdate } from './self-update.js'
import type {
  CustomToolsBridge,
  DataCenterBridge,
  ProvidersBridge,
  SecurityBridge,
  UpdateBridge,
} from '../shared/contracts/bridges.js'
import { MAX_PROVIDER_KEYS } from '../shared/contracts/provider-options.js'
import { listStoredCredentials, removeStoredCredential, setStoredKey } from '../storage/sqlite/sqlite-credentials.js'

/**
 * Register host bridges consumed by the interactive terminal row.
 * @param ctx - host row activation context.
 */
export function registerTerminalBridges(ctx: Context): void {
  const data: DataCenterBridge = {
    summary: () => dataSummary(),
    formatBytes,
    updateModels,
    assertRemovable,
    listBackups,
    createBackup,
    verifyBackup,
    deleteBackup,
    listHistory,
    archiveHistory,
    labelHistory,
    previewHistory,
    runMaintenance: () => runMaintenance(),
    formatMaintenance,
    listStoredCredentials,
    setStoredKey,
    removeStoredCredential,
  }
  ctx.on('dsh-pi/data-center', () => data)

  const providers: ProvidersBridge = {
    maxProviderKeys: MAX_PROVIDER_KEYS,
    readProfiles: () => readProviderProfiles(ctx),
    readDeclaredModels: () => readDeclaredProviderModels(ctx),
    mergeDeclaredModels,
    resolveRouteKey: apiKeyEnv => resolveRouteKey(ctx, apiKeyEnv),
    refreshModels: () => refreshProviderModels(ctx),
    describeKeySlots: baseRef => describeProviderKeySlots(ctx, baseRef),
    addKey: (baseRef, rawKey) => addProviderKey(ctx, baseRef, rawKey),
    setKey: (baseRef, index, rawKey) => setProviderKey(ctx, baseRef, index, rawKey),
    removeKey: (baseRef, index) => removeProviderKey(ctx, baseRef, index),
    readAuxiliary: () => readAuxiliaryModels(ctx),
    setAuxiliary: (task, selection) => setAuxiliaryModel(ctx, task, selection),
  }
  ctx.on('dsh-pi/providers', () => providers)

  const update: UpdateBridge = {
    check: (input, env = process.env) => checkSelfUpdate({ ...input, env }),
  }
  ctx.on('dsh-pi/update', () => update)

  const security: SecurityBridge = {
    isEnabled: () => isSecurityEnabled(),
    readConfig: () => readSecurityConfig(),
    createRunner: () => createScannerRunner(),
    runScanner: (name, scanner, cwd, runner) => runScanner(name, scanner, cwd, runner),
    saveScan: (cwd, findings, errors, now) => saveScan(cwd, findings, errors, now),
    scanPlan: (config, cwd, runner) => scanPlan(config, cwd, runner),
    planLines,
    scanRows,
    listScans,
    readScan,
  }
  ctx.on('dsh-pi/security', () => security)

  const customTools: CustomToolsBridge = {
    status: cwd => customToolsStatus(cwd),
    statusText: customToolsStatusText,
    trust: cwd => trustCustomTools(cwd),
    untrust: () => untrustCustomTools(),
    reload: cwd => reloadCustomTools(cwd),
  }
  ctx.on('dsh-pi/custom-tools', () => customTools)
}
