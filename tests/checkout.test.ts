import { afterEach, describe, expect, it } from 'vitest'
import { attendedMinutes, minutesFor } from '../src/lib/format'
import { has, setPurpose } from '../src/lib/purpose'
import { buildReport } from '../src/lib/report'
import type { AttendanceRecord, Session, WeeklyClass } from '../src/lib/types'

const at = (time: string, date = '2026-12-07') => new Date(`${date}T${time}:00`).getTime()
const day = { date: '2026-12-07', startTime: '09:00', endTime: '17:00' }

afterEach(() => setPurpose(null))

describe('training check-out', () => {
  it('is on for trainers and workplaces, off for lecturers and events', () => {
    setPurpose('training')
    expect(has('checkout')).toBe(true)
    expect(has('clock')).toBe(false)
    setPurpose('workplace')
    expect(has('checkout')).toBe(true)
    setPurpose('education')
    expect(has('checkout')).toBe(false)
    setPurpose('events')
    expect(has('checkout')).toBe(false)
  })

  it('counts only the scheduled time: early arrival and staying on add nothing', () => {
    expect(attendedMinutes(at('08:30'), at('17:45'), day)).toBe(480)
    expect(attendedMinutes(at('09:20'), at('16:30'), day)).toBe(430)
  })

  it('never goes below zero, and handles a class that runs past midnight', () => {
    expect(attendedMinutes(at('17:30'), at('18:00'), day)).toBe(0)
    const night = { date: '2026-12-07', startTime: '20:00', endTime: '01:00' }
    expect(attendedMinutes(at('20:00'), at('02:00', '2026-12-08'), night)).toBe(300)
  })

  it('takes no break off a trainer’s day, unlike a workplace', () => {
    setPurpose('training')
    expect(minutesFor(at('09:00'), at('17:00'), { ...day, breakMin: 60 })).toBe(480)
    setPurpose('workplace')
    expect(minutesFor(at('09:00'), at('17:00'), { ...day, breakMin: 60 })).toBe(420)
  })
})

describe('training minimum attendance (share of the course hours)', () => {
  // A two-day course, 09:00–17:00 each day: 16 hours in all.
  const days = ['2026-12-07', '2026-12-08']
  const course = { id: 'k1', name: 'Food Handling', days: [1, 2], startTime: '09:00', endTime: '17:00' } as WeeklyClass
  const held = days.map((date, i) => ({ id: `d${i}`, date, startTime: '09:00', endTime: '17:00', status: 'ended', expected: null }) as unknown as Session)
  const roster = ['A', 'B', 'C', 'D'].map((k) => ({ studentKey: k, studentId: k, studentName: `P ${k}` }))
  const ms = (date: string, time: string) => ({ toMillis: () => at(time, date) })
  const rec = (key: string, i: number, time = '09:00', status = 'present') =>
    ({ id: `${key}${i}`, studentKey: key, studentId: key, studentName: `P ${key}`, status, method: 'qr', timestamp: ms(days[i], time) }) as unknown as AttendanceRecord
  const records = new Map([
    ['d0', [rec('A', 0), rec('B', 0), rec('C', 0, '09:00', 'excused'), rec('D', 0, '11:00')]],
    ['d1', [rec('A', 1), rec('B', 1), rec('D', 1)]],
  ])
  // A stays all day; B leaves at 13:00 on day two; D came in at 11:00 on day one; nobody's check-out on D's day two.
  const outs = new Map([
    ['d0', new Map([['A', ms(days[0], '17:30')], ['B', ms(days[0], '17:00')], ['D', ms(days[0], '17:00')]])],
    ['d1', new Map([['A', ms(days[1], '17:00')], ['B', ms(days[1], '13:00')]])],
  ])
  const report = (extra: Partial<WeeklyClass> = {}) => buildReport({ ...course, ...extra }, held, records, roster, undefined, { outs })
  const row = (r: ReturnType<typeof buildReport>, k: string) => r.rows.find((x) => x.key === k)!

  it('measures attended hours against scheduled hours, with 75% by default', () => {
    const r = report()
    expect(r.minPct).toBe(75)
    expect(row(r, 'A')).toMatchObject({ minutes: 960, scheduled: 960, rate: 100, below: false })
    // 8 h + 4 h of 16 h = 75%: exactly at the minimum is not below it.
    expect(row(r, 'B')).toMatchObject({ minutes: 720, rate: 75, below: false })
  })

  it('counts an excused day as hours not attended', () => {
    expect(row(report(), 'C')).toMatchObject({ minutes: 0, rate: 0, below: true })
  })

  it('counts a day without a check-out to the scheduled end, and says so', () => {
    expect(row(report(), 'D')).toMatchObject({ minutes: 360 + 480, noOut: 1, below: false })
  })

  it('follows the minimum the trainer sets, and lists those under it first', () => {
    const r = report({ minPct: 80 })
    expect(row(r, 'B').below).toBe(true)
    expect(r.rows.slice(0, 2).map((x) => x.key).sort()).toEqual(['B', 'C'])
  })

  it('leaves lecturers’ reports as they were', () => {
    const r = buildReport(course, held, records, roster)
    expect(r.minPct).toBeNull()
    expect(row(r, 'B')).toMatchObject({ rate: 100, below: false })
  })
})
