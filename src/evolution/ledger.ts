/**
 * Workspace-scoped evolution ledger and backup directory.
 *
 * @module dsh-pi/evolution/ledger
 */

import { mkdirSync, readFileSync } from 'node:fs'
import { writeAtomic } from '../shared/config/data-paths.js'
import { workspaceDataPath } from '../shared/config/data-paths.js'
import type { EvolutionCandidate, EvolutionLedger } from './types.js'

const EMPTY_LEDGER: EvolutionLedger = Object.freeze({ version: 1, sequence: 0, candidates: [] })

/** Absolute ledger file for one workspace. */
export function ledgerPath(cwd: string, dshHome: string | undefined = process.env['DSH_HOME']): string {
  return workspaceDataPath(cwd, 'evolution/state.json', dshHome)
}

/** Scratch directory for SkillRegistry validation bundles. */
export function validationRoot(cwd: string, dshHome: string | undefined = process.env['DSH_HOME']): string {
  return workspaceDataPath(cwd, 'evolution/tmp', dshHome)
}

/** Read one workspace ledger; a missing file is an empty ledger; cwd is workspace directory; returns validated ledger state. */
export function loadLedger(cwd: string, dshHome: string | undefined = process.env['DSH_HOME']): EvolutionLedger {
  const path = ledgerPath(cwd, dshHome)
  let raw: string
  try {
    raw = readFileSync(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return EMPTY_LEDGER
    throw new Error(`could not read evolution ledger ${path}: ${error instanceof Error ? error.message : String(error)}`)
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new Error(`evolution ledger ${path} is not valid JSON`)
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`evolution ledger ${path} must be a JSON object`)
  }
  const record = parsed as Record<string, unknown>
  if (record.version !== 1 || typeof record.sequence !== 'number' || !Number.isSafeInteger(record.sequence) || !Array.isArray(record.candidates)) {
    throw new Error(`evolution ledger ${path} has an unsupported shape`)
  }
  return Object.freeze({
    version: 1,
    sequence: record.sequence,
    candidates: record.candidates as EvolutionCandidate[],
  })
}

/** Persist one ledger atomically; cwd is workspace directory; ledger is complete next state. */
export function saveLedger(cwd: string, ledger: EvolutionLedger, dshHome: string | undefined = process.env['DSH_HOME']): void {
  const path = ledgerPath(cwd, dshHome)
  writeAtomic(path, `${JSON.stringify(ledger, null, 2)}\n`)
}

/** Build the next ledger with one candidate appended or replaced by id. */
export function replaceCandidate(
  ledger: EvolutionLedger,
  candidate: EvolutionCandidate,
): EvolutionLedger {
  const existing = ledger.candidates.findIndex(item => item.id === candidate.id)
  if (existing === -1) {
    return Object.freeze({
      version: 1,
      sequence: ledger.sequence,
      candidates: Object.freeze([...ledger.candidates, candidate]),
    })
  }
  const candidates = [...ledger.candidates]
  candidates[existing] = candidate
  return Object.freeze({ version: 1, sequence: ledger.sequence, candidates: Object.freeze(candidates) })
}

/** Next candidate id and sequence number. */
export function nextCandidateId(ledger: EvolutionLedger): { readonly id: string; readonly sequence: number } {
  const sequence = ledger.sequence + 1
  return { id: `ev-${String(sequence)}`, sequence }
}

/** Ensure a directory exists with recursive creation. */
export function ensureDir(path: string): void {
  mkdirSync(path, { recursive: true })
}
