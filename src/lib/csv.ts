import { formatClock24, formatDate, minutesFor } from './format'
import { DETAIL_FIELDS, DETAIL_LABEL, GENDER_LABEL, type ParticipantDetails } from './participantDetails'
import { t } from './i18n'
import type { AttendanceRecord, Session } from './types'
import { saveFile } from './saveFile'

const HEADER = ['Student ID', 'Student Name', 'Session', 'Date', 'Time', 'Status']
const STATUS = { present: 'Present', late: 'Late', excused: 'Excused', mc: 'MC' }

function cell(value: string): string {
  // Names and IDs are typed by participants: neutralise spreadsheet formulas.
  // (A number kept as text, ="0102…", is only digits: it is let through.)
  const safe = /^[=+\-@\t\r]/.test(value) && !/^="\d{1,30}"$/.test(value) ? `'${value}` : value
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

/** Rows to a sheet. Numbers go in as they are; text is made safe for spreadsheets. */
export const toCsv = (lines: (string | number)[][]) =>
  lines.map((l) => l.map((v) => (typeof v === 'number' ? String(v) : cell(v))).join(',')).join('\r\n') + '\r\n'

export interface Absentee {
  studentId: string
  studentName: string
  sessionName: string
  date: string
}

/**
 * `outs` (workplace clock-out, training check-out) adds the time each person left and the hours between, as a decimal
 * number a payroll sheet can add up.
 */
export function attendanceCsv(
  records: AttendanceRecord[],
  absent: Absentee[] = [],
  outs?: Map<string, { toMillis(): number }>,
  /** The day, so hours are counted as in the monthly report. */
  session?: Pick<Session, 'date' | 'startTime' | 'endTime' | 'countEarly' | 'flexible' | 'breakMin'>,
): string {
  const left = (r: AttendanceRecord) => {
    const out = outs?.get(r.studentKey)
    if (!out) return ['', '']
    const from = r.timestamp?.toMillis()
    const hours = from === undefined ? null : (session ? minutesFor(from, out.toMillis(), session) : Math.max(0, out.toMillis() - from) / 60_000) / 60
    return [formatClock24(out as never), hours === null ? '' : hours.toFixed(2)]
  }
  const rows = [
    ...records.map((r) => [r.studentId, r.studentName, r.sessionName, formatDate(r.date), formatClock24(r.timestamp), t(STATUS[r.status] ?? 'Present'), ...(outs ? left(r) : [])]),
    ...absent.map((a) => [a.studentId, a.studentName, a.sessionName, formatDate(a.date), '', t('Absent'), ...(outs ? ['', ''] : [])]),
  ]
  const header = outs ? ['Student ID', 'Student Name', 'Session', 'Date', 'In', 'Status', 'Out', 'Hours'] : HEADER
  return [header.map((h) => t(h)), ...rows].map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n'
}

/**
 * `excel` adds a UTF-8 byte-order mark so Excel opens non-Latin names correctly
 * when the file is double-clicked.
 */
export function downloadCsv(filename: string, csv: string, excel = false): Promise<void> {
  return saveFile(filename, new Blob([excel ? '﻿' + csv : csv], { type: 'text/csv;charset=utf-8' })).catch((e) => window.alert(e instanceof Error ? e.message : String(e)))
}

/** A class's list of people, as a file: ID and name. */
/** A long number, or one starting with 0, that a spreadsheet would otherwise turn into a number and spoil. */
export const asText = (v: string) => (/^\d+$/.test(v) && (v.startsWith('0') || v.length > 11) ? `="${v}"` : v)

/** The list as a sheet. Training: with each participant's details, in full (it is the trainer's own file). */
export function rosterCsv(list: { studentKey?: string; studentId: string; studentName: string; department?: string }[], details?: Map<string, ParticipantDetails>): string {
  const dept = list.some((s) => s.department)
  const more = details && details.size > 0
  const extra = (key = '') => {
    const d = details?.get(key)
    return [d?.idNumber ? asText(d.idNumber) : '', d?.employer ?? '', d?.citizenship ?? '', d?.gender ? t(GENDER_LABEL[d.gender]) : '']
  }
  return [
    [t('Student ID'), t('Student Name'), ...(dept ? [t('Department')] : []), ...(more ? DETAIL_FIELDS.map((f) => t(DETAIL_LABEL[f])) : [])],
    ...list.map((s) => [s.studentId, s.studentName, ...(dept ? [s.department ?? ''] : []), ...(more ? extra(s.studentKey) : [])]),
  ].map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n'
}

export function slug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'attendance'
}
