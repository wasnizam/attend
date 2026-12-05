import {
  GeoPoint,
  addDoc,
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore'
import { db } from '../lib/firebase'
import { addDays, classSessionId, classSlots, inSemester, meetingKey, parseDate } from '../lib/format'
import type { ClassKind, CourseSetup, Delivery, GeoMode, Session, Slot, UserProfile, WeeklyClass } from '../lib/types'
import { endSession, newSessionData, startSession } from './sessions'

export interface ClassInput {
  /** Workplace only: see WeeklyClass. */
  graceMin?: number | null
  flexible?: boolean
  rotating?: boolean
  rosterFrom?: string | null
  daysPerWeek?: number | null
  minStaff?: number | null
  breakMin?: number | null
  countEarly?: boolean
  name: string
  description: string
  slots: Slot[]
  startDate: string | null
  endDate: string | null
  expected: number | null
  code: string
  section: string
  venue: string
  delivery: Delivery
  meetingUrl: string
  kind: ClassKind
}

const classes = collection(db, 'classes')

const clean = (input: ClassInput) => ({
  name: input.name.trim(),
  description: input.description.trim(),
  slots: input.slots,
  // Kept alongside slots so "which days" stays a simple field to read and query.
  days: [...new Set(input.slots.map((s) => s.day))].sort(),
  startTime: input.slots[0].startTime,
  endTime: input.slots[0].endTime,
  startDate: input.startDate,
  endDate: input.endDate,
  expected: input.expected,
  code: input.code.trim(),
  section: input.section.trim(),
  venue: input.venue.trim(),
  delivery: input.delivery,
  meetingUrl: input.meetingUrl.trim(),
  kind: input.kind,
  graceMin: input.graceMin ?? null,
  flexible: Boolean(input.flexible),
  rotating: Boolean(input.rotating),
  rosterFrom: input.rosterFrom || null,
  daysPerWeek: input.daysPerWeek || null,
  minStaff: input.minStaff || null,
  breakMin: input.breakMin || null,
  countEarly: Boolean(input.countEarly),
})

export async function createClass(profile: UserProfile, input: ClassInput): Promise<string> {
  const ref = await addDoc(classes, {
    organisationId: profile.organisationId,
    ownerId: profile.id,
    ownerName: profile.name,
    ...clean(input),
    createdAt: serverTimestamp(),
  })
  return ref.id
}

export const updateClass = (id: string, input: ClassInput) => updateDoc(doc(classes, id), clean(input))

/** The report's warning and barring levels, as percentages of the semester's classes. */
export const setThresholds = (id: string, warnPct: number, barPct: number) =>
  updateDoc(doc(classes, id), { warnPct, barPct })

/** Training: the share of the course hours a participant must attend. */
export const setMinPct = (id: string, minPct: number) => updateDoc(doc(classes, id), { minPct })

/** Training: records a step of the course setup. */
export const saveSetup = (id: string, patch: Partial<CourseSetup>) =>
  updateDoc(doc(classes, id), Object.fromEntries(Object.entries(patch).map(([k, v]) => [`setup.${k}`, v])))

/** Training: the course's own evaluation form link, kept so the live session can show it. */
export const setCourseEvalUrl = (id: string, url: string | null) => updateDoc(doc(classes, id), { evalUrl: url ?? deleteField() })

/**
 * Training: whether people not on the course's list may check in (and be flagged). A day that is
 * already open follows the change straight away.
 */
export async function setWalkIns(cls: WeeklyClass, on: boolean) {
  await updateDoc(doc(classes, cls.id), { walkIns: on })
  const open = await getDocs(
    query(collection(db, 'sessions'), where('organisationId', '==', cls.organisationId), where('ownerId', '==', cls.ownerId), where('rosterId', '==', cls.id), where('status', '==', 'active')),
  )
  const batch = writeBatch(db)
  open.forEach((d) => {
    batch.update(d.ref, { walkIns: on })
    const token = d.data().token
    if (token) batch.update(doc(db, 'sessionLinks', token), { walkIns: on })
  })
  if (!open.empty) await batch.commit()
}

/** Classes: how many minutes after the start a scan counts as late (null = only when marked by hand). */
/**
 * Saves part of the lecturer's set-up for the class tools (export format, letter wording,
 * letterhead) on the class, so every device they use shows the same.
 */
export const saveClassTools = (id: string, patch: { uni?: object; letters?: { lang: 'en' | 'ms'; value: object }; letterhead?: string }) =>
  updateDoc(doc(classes, id), {
    ...(patch.uni ? { 'tools.uni': patch.uni } : {}),
    ...(patch.letters ? { [`tools.letters.${patch.letters.lang}`]: patch.letters.value } : {}),
    ...(patch.letterhead !== undefined ? { 'tools.letterhead': patch.letterhead } : {}),
    'tools.at': Date.now(),
  })

export const setLateAfter = (id: string, minutes: number | null) => updateDoc(doc(classes, id), { lateAfter: minutes })

/** When a student joined the class late, or dropped it. Empty dates clear the entry. */
export const setEnrolment = (id: string, studentKey: string, dates: { from?: string; to?: string }) =>
  updateDoc(doc(classes, id), { [`enrol.${studentKey}`]: dates.from || dates.to ? { ...(dates.from ? { from: dates.from } : {}), ...(dates.to ? { to: dates.to } : {}) } : deleteField() })

/**
 * A public holiday or a semester break: calls off every meeting of these classes between two
 * dates, so they do not count towards the semester total. Meetings that were already held
 * (`held` has their session IDs) are left alone. Returns how many meetings were called off.
 */
export async function cancelRange(list: WeeklyClass[], from: string, to: string, reason: string, held: Set<string>): Promise<number> {
  let total = 0
  for (const cls of list) {
    const patch: Record<string, string> = {}
    for (let date = from; date <= to && Object.keys(patch).length < 400; date = addDays(date, 1)) {
      if (!inSemester(cls, date)) continue
      const day = parseDate(date).getDay()
      for (const slot of classSlots(cls)) {
        const key = meetingKey(date, slot)
        if (slot.day === day && !cls.cancelled?.[key] && !held.has(classSessionId(cls.id, date, slot))) patch[`cancelled.${key}`] = reason.trim() || '-'
      }
    }
    if (Object.keys(patch).length) await updateDoc(doc(classes, cls.id), patch)
    total += Object.keys(patch).length
  }
  return total
}

/** Puts back every meeting that was called off for this reason. */
export async function restoreReason(list: WeeklyClass[], reason: string) {
  for (const cls of list) {
    const keys = Object.entries(cls.cancelled ?? {}).filter(([, r]) => r === reason).map(([k]) => k)
    if (keys.length)
      await updateDoc(
        doc(classes, cls.id),
        Object.fromEntries(keys.flatMap((k) => [[`cancelled.${k}`, deleteField()], ...(cls.holidayKeys?.[k] ? [[`holidayKept.${k}`, true]] : [])])),
      )
  }
}

/** Calls off one meeting of a class (it will not count towards the semester total), or puts it back. */
export const cancelMeeting = (cls: WeeklyClass, date: string, slot: Slot, reason: string) =>
  updateDoc(doc(classes, cls.id), { [`cancelled.${meetingKey(date, slot)}`]: reason.trim() || '-' })

/** Puts a called-off meeting back. A public holiday put back stays on: the holiday sync leaves it. */
export const restoreMeeting = (cls: WeeklyClass, date: string, slot: Slot) => {
  const key = meetingKey(date, slot)
  return updateDoc(doc(classes, cls.id), { [`cancelled.${key}`]: deleteField(), ...(cls.holidayKeys?.[key] ? { [`holidayKept.${key}`]: true } : {}) })
}

/** Where the workplace (or class) is, for the location check on every day opened from it. */
export const setClassGeofence = (id: string, fence: { lat: number; lng: number; radius: number; mode: GeoMode } | null) =>
  updateDoc(
    doc(classes, id),
    fence
      ? { geoPoint: new GeoPoint(fence.lat, fence.lng), geoRadius: fence.radius, geoMode: fence.mode, geoCos: Math.cos((fence.lat * Math.PI) / 180) }
      : { geoPoint: null, geoRadius: null, geoMode: null, geoCos: null },
  )

/** Hands an office (its hours and its staff list) to another manager in the organisation. */
export const handOver = (cls: WeeklyClass, to: Pick<UserProfile, 'id' | 'name'>) =>
  updateDoc(doc(classes, cls.id), { ownerId: to.id, ownerName: to.name })

/** Removes the class from the timetable. Sessions already held keep their records. */
export const deleteClass = (id: string) => deleteDoc(doc(classes, id))

export function subscribeMyClasses(
  profile: UserProfile,
  onData: (classes: WeeklyClass[]) => void,
  onError: (e: Error) => void,
) {
  return onSnapshot(
    query(classes, where('organisationId', '==', profile.organisationId), where('ownerId', '==', profile.id)),
    (snap) =>
      onData(
        snap.docs
          .map((d) => ({ id: d.id, ...d.data() }) as WeeklyClass)
          .sort((a, b) => a.startTime.localeCompare(b.startTime) || a.name.localeCompare(b.name)),
      ),
    onError,
  )
}

/** Admin: every class (or office) in the organisation, whoever runs it. */
export function subscribeOrgClasses(organisationId: string, onData: (classes: WeeklyClass[]) => void, onError: (e: Error) => void) {
  return onSnapshot(
    query(classes, where('organisationId', '==', organisationId)),
    (snap) => onData(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as WeeklyClass).sort((a, b) => (a.venue || a.name).localeCompare(b.venue || b.name))),
    onError,
  )
}

/**
 * Turns one meeting of a timetable class into today's real session and opens attendance.
 * Returns the session ID.
 */
export async function startClassSession(
  profile: UserProfile,
  cls: WeeklyClass,
  date: string,
  slot: Slot,
  rotating = false,
): Promise<string> {
  const ref = doc(db, 'sessions', classSessionId(cls.id, date, slot))
  try {
    // A shift can borrow another shift's staff list (people who rotate between them).
    const listId = cls.rosterFrom || cls.id
    // The shift that keeps the list also says how many days a week its people work.
    const source = cls.rosterFrom ? ((await getDoc(doc(classes, cls.rosterFrom))).data() as Partial<WeeklyClass> | undefined) : cls
    const count = source?.rosterCount ?? 0
    const listed = count > 0
    await setDoc(
      ref,
      newSessionData(
        profile,
        {
          name: cls.name,
          description: cls.description,
          date,
          startTime: slot.startTime,
          endTime: slot.endTime,
          rosterId: listed ? listId : null,
          expected: listed && !cls.rotating ? count : cls.expected,
          code: cls.code,
          section: cls.section,
          venue: cls.venue,
          delivery: cls.delivery,
          meetingUrl: cls.meetingUrl,
          kind: cls.kind ?? 'lecture',
          geofence: cls,
          work: { graceMin: cls.graceMin, flexible: cls.flexible, rotating: cls.rotating, daysPerWeek: source?.daysPerWeek ?? cls.daysPerWeek, minStaff: cls.minStaff, breakMin: cls.breakMin, countEarly: cls.countEarly },
        },
        cls.id,
      ),
    )
  } catch (e) {
    // Denied means the session already exists (created from another device); carry on with it.
    if ((e as { code?: string }).code !== 'permission-denied') throw e
  }
  const snap = await getDoc(ref)
  if (!snap.exists()) throw new Error('Could not start this class. Please try again.')
  const session = { id: snap.id, ...snap.data() } as Session
  if (session.status === 'scheduled') await startSession(session, rotating)
  return session.id
}

/**
 * A class that was held but attendance was not taken (the lecturer forgot, or the phone was not
 * there): the meeting becomes a session that is closed at once, with no QR anyone can use, so the
 * lecturer can tick each student by hand afterwards. Returns the session ID.
 */
export async function recordPastClass(profile: UserProfile, cls: WeeklyClass, date: string, slot: Slot): Promise<string> {
  const id = await startClassSession(profile, cls, date, slot)
  const snap = await getDoc(doc(db, 'sessions', id))
  const session = { id, ...snap.data() } as Session
  if (session.status === 'active') await endSession(session)
  return id
}

/**
 * Brings each class in line with the organisation's public holidays (see lib/holidays). Only
 * classes whose holidays are out of date are touched, and the holiday list is loaded only then.
 * Meetings that were held (`held` has their session IDs) are never called off.
 */
export async function syncHolidays(profile: UserProfile, list: WeeklyClass[], label: string): Promise<number> {
  const { getHolidaySetting, holidayPatch, holidaysBetween, signatureFor, windowFor } = await import('../lib/holidays')
  const setting = getHolidaySetting()
  const stale = list.filter((c) => (c.holidaySync ?? 'none') !== signatureFor(c, setting))
  let changed = 0
  for (const listed of stale) {
    // Worked out from the class as it is now, not as the list last showed it.
    const fresh = await getDoc(doc(classes, listed.id))
    if (!fresh.exists()) continue
    const cls = { id: fresh.id, ...fresh.data() } as WeeklyClass
    const signature = signatureFor(cls, setting)
    if ((cls.holidaySync ?? 'none') === signature) continue
    const w = windowFor(cls)
    const days = setting ? await holidaysBetween(setting, w.from, w.to) : []
    // The days this class was really held: a holiday never calls those off.
    const found = await getDocs(
      query(
        collection(db, 'sessions'),
        where('organisationId', '==', cls.organisationId),
        where('classId', '==', cls.id),
        ...(profile.role === 'admin' ? [] : [where('ownerId', '==', profile.id)]),
      ),
    )
    const held = new Set(found.docs.filter((d) => d.data().status !== 'scheduled').map((d) => d.id))
    const patch = holidayPatch(cls, days, { open: Boolean(setting?.open), held, label, signature, sessionIdOf: (date, slot) => `${cls.id}_${date}_${slot.startTime.replace(":", "")}`, del: deleteField() })
    await updateDoc(doc(classes, cls.id), patch)
    changed += 1
  }
  return changed
}

export { classSessionId }
