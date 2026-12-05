import { studentKey } from './format'
import type { RosterEntry } from './rosterImport'

/**
 * Training: checks against the approved participant list. A funder pays only for the people it
 * approved, under the names it approved, so a walk-in, a substitute or a name spelled another
 * way is worth catching on the day rather than when the claim is queried.
 */

/** A name reduced to its words: case, accents, punctuation, spacing and word order ignored. */
export function nameWords(name: string): string {
  return name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toUpperCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    .sort()
    .join(' ')
}

/** True when two names are the same apart from case, accents, punctuation, spacing or order. */
export const sameName = (a: string, b: string) => nameWords(a) === nameWords(b)

export interface IdClash {
  studentId: string
  names: string[]
}

/**
 * IDs that appear on more than one row of an uploaded list under different names. Only the first
 * row is kept, so the trainer should know the others were dropped. Rows are read with the same
 * columns as the list itself; rows that would not be imported are left out.
 */
export function idClashes(rows: string[][], idCol: number, nameCol: number, keep: RosterEntry[]): IdClash[] {
  const kept = new Set(keep.map((e) => e.studentKey))
  const byKey = new Map<string, IdClash>()
  for (const row of rows) {
    const id = (row[idCol] ?? '').trim()
    const name = (row[nameCol] ?? '').trim()
    const key = studentKey(id)
    if (!key || !name || !kept.has(key)) continue
    const clash = byKey.get(key) ?? { studentId: id.toUpperCase(), names: [] }
    if (!clash.names.some((n) => sameName(n, name))) clash.names.push(name)
    byKey.set(key, clash)
  }
  return [...byKey.values()].filter((c) => c.names.length > 1)
}

export interface Renamed {
  studentId: string
  before: string
  after: string
}

/** People already on the list whose name an upload would change. */
export function renamed(incoming: RosterEntry[], current: RosterEntry[]): Renamed[] {
  const now = new Map(current.map((e) => [e.studentKey, e]))
  return incoming.flatMap((e) => {
    const was = now.get(e.studentKey)
    return was && !sameName(was.studentName, e.studentName) ? [{ studentId: e.studentId, before: was.studentName, after: e.studentName }] : []
  })
}
