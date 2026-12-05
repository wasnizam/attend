import { has } from './purpose'
import { studentKey } from './format'

/**
 * Training: optional details a funded-training claim may ask for. They are kept apart from the
 * participant list itself (which anyone can look one ID up on, to confirm a name at check-in),
 * readable only by the course's trainer and the organisation's admins.
 */
export type Gender = 'male' | 'female' | 'other'

export interface ParticipantDetails {
  /** National ID card or passport number. Shown masked on screen. */
  idNumber?: string
  employer?: string
  citizenship?: string
  gender?: Gender
}

export type DetailField = keyof ParticipantDetails
export const DETAIL_FIELDS: DetailField[] = ['idNumber', 'employer', 'citizenship', 'gender']
export const DETAIL_LABEL: Record<DetailField, string> = { idNumber: 'ID / passport no.', employer: 'Employer', citizenship: 'Citizenship', gender: 'Gender' }
export const GENDER_LABEL: Record<Gender, string> = { male: 'Male', female: 'Female', other: 'Other' }
/** The longest each field may be (the security rules hold the same limits). */
export const DETAIL_MAX: Record<Exclude<DetailField, 'gender'>, number> = { idNumber: 30, employer: 120, citizenship: 40 }

/** Columns holding each detail in an uploaded sheet; -1 when there is none. */
export type DetailCols = Record<DetailField, number>
export const NO_DETAIL_COLS: DetailCols = { idNumber: -1, employer: -1, citizenship: -1, gender: -1 }

const HEADERS: Record<DetailField, RegExp> = {
  idNumber: /\b(ic|nric|mykad|my\s*kad|k\/?p|kad pengenalan|passport|pasport|national\s*id|identity|id\s*card|no\.?\s*kp)\b/i,
  employer: /employer|company|syarikat|majikan|organi[sz]ation|organisasi|firm|agency|agensi/i,
  citizenship: /citizen|warganegara|nationality|kerakyatan/i,
  gender: /\bgender\b|\bsex\b|jantina/i,
}

/** Finds the detail columns by their headings, leaving out the columns already chosen. */
export function detectDetails(rows: string[][], taken: number[]): DetailCols {
  const cols = { ...NO_DETAIL_COLS }
  const used = new Set(taken)
  for (const field of DETAIL_FIELDS) {
    for (const row of rows.slice(0, 8)) {
      const col = row.findIndex((cell, i) => !used.has(i) && cell.length < 40 && HEADERS[field].test(cell))
      if (col >= 0) {
        cols[field] = col
        used.add(col)
        break
      }
    }
  }
  return cols
}

/** "M", "Lelaki", "female", "P"… → the stored value. Anything unclear is left empty. */
export function readGender(cell: string): Gender | undefined {
  const v = cell.trim().toLowerCase()
  if (/^(m|male|man|l|lelaki|laki-laki|muž|muz)$/.test(v)) return 'male'
  if (/^(f|female|woman|p|perempuan|wanita|žena|zena)$/.test(v)) return 'female'
  if (/^(other|lain|lain-lain|x)$/.test(v)) return 'other'
  return undefined
}

/** Cleans what was typed or read from a sheet. Empty fields are left out. */
export function tidyDetails(raw: Partial<Record<DetailField, string>>): ParticipantDetails {
  const out: ParticipantDetails = {}
  const text = (v: string | undefined, max: number) => (v ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
  const idNumber = text(raw.idNumber, DETAIL_MAX.idNumber).toUpperCase()
  const employer = text(raw.employer, DETAIL_MAX.employer)
  const citizenship = text(raw.citizenship, DETAIL_MAX.citizenship)
  const gender = raw.gender ? readGender(raw.gender) ?? (['male', 'female', 'other'].includes(raw.gender) ? (raw.gender as Gender) : undefined) : undefined
  if (idNumber) out.idNumber = idNumber
  if (employer) out.employer = employer
  if (citizenship) out.citizenship = citizenship
  if (gender) out.gender = gender
  return out
}

export const hasDetails = (d: ParticipantDetails | undefined) => Boolean(d && DETAIL_FIELDS.some((f) => d[f]))

/**
 * The details on each row of a confirmed sheet, by participant key. Only rows for the people
 * found on the sheet (`keys`) count, so a heading row is never read as someone's details.
 */
export function detailsFromRows(rows: string[][], idCol: number, cols: DetailCols, keys: Set<string>): Map<string, ParticipantDetails> {
  const out = new Map<string, ParticipantDetails>()
  if (DETAIL_FIELDS.every((f) => cols[f] < 0)) return out
  for (const row of rows) {
    const key = studentKey(row[idCol] ?? '')
    if (!keys.has(key) || out.has(key)) continue
    const cell = (f: DetailField) => (cols[f] >= 0 ? row[cols[f]] ?? '' : '')
    const d = tidyDetails({ idNumber: cell('idNumber'), employer: cell('employer'), citizenship: cell('citizenship'), gender: cell('gender') })
    if (hasDetails(d)) out.set(key, d)
  }
  return out
}

/** "900101-14-5678" → "••••••-••-5678": only the last four characters show. */
export function maskId(id: string): string {
  let keep = 4
  const chars = [...id]
  for (let i = chars.length - 1; i >= 0; i--) {
    if (!/[A-Za-z0-9]/.test(chars[i])) continue
    if (keep > 0) keep--
    else chars[i] = '•'
  }
  // A very short number would show almost all of itself: hide it all.
  return id.replace(/[^A-Za-z0-9]/g, '').length <= 4 ? id.replace(/[A-Za-z0-9]/g, '•') : chars.join('')
}

/**
 * Training: a participant ID that looks like a personal ID number (an IC, passport or phone
 * number: eight digits or more) shows only its last four characters on screen. Short IDs such
 * as staff numbers show in full. Exports and certificates keep the whole ID: they are the
 * trainer's own files.
 */
export const looksPersonal = (id: string) => (id.match(/\d/g)?.length ?? 0) >= 8
export const shownId = (id: string) => (has('details') && looksPersonal(id) ? maskId(id) : id)
