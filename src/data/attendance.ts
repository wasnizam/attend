import {
  GeoPoint,
  type QueryConstraint,
  writeBatch,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  updateDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  where,
  Timestamp,
  deleteField,
} from 'firebase/firestore'
import { db } from '../lib/firebase'
import { studentKey, randomToken } from '../lib/format'
import type { Position } from '../lib/geo'
import type { AttendanceRecord, AttendanceStatus, Session, SessionLink, UserProfile, EarlyReason } from '../lib/types'

const attendance = collection(db, 'attendance')
const toRecord = (id: string, data: object) => ({ id, ...data }) as AttendanceRecord

export type SubmitResult =
  | { kind: 'recorded'; studentName: string; time: Date }
  | { kind: 'duplicate'; studentName: string; time: Date | null }
  | { kind: 'closed' }
  /** The session is open, but the scanned QR is too old (rotating QR). Scan again. */
  | { kind: 'stale' }

/**
 * Records one participant for one session. The document ID is
 * `{sessionId}_{studentKey}`, and the security rules only allow *creating* it, so a
 * second submission for the same ID can never produce a second record.
 */
const DEVICE_KEY = 'attend.device'

/** A random label kept on this phone. It says nothing about the phone or its owner. */
function deviceLabel(): string | undefined {
  try {
    let label = localStorage.getItem(DEVICE_KEY)
    if (!label) {
      label = randomToken(16)
      localStorage.setItem(DEVICE_KEY, label)
    }
    return label
  } catch {
    return undefined
  }
}

export async function submitAttendance(
  link: SessionLink,
  rawStudentId: string,
  rawName: string,
  /** The rotating-QR code carried by the scanned link, if any. */
  code?: string,
  /** Where the phone is, when the session checks location and the student allowed it. */
  position?: Position,
  /** Training: checks against the approved list. */
  check: { offList?: boolean; typedName?: string } = {},
): Promise<SubmitResult> {
  const key = studentKey(rawStudentId)
  const ref = doc(attendance, `${link.sessionId}_${key}`)

  const duplicate = async (): Promise<SubmitResult | null> => {
    const snap = await getDoc(ref)
    if (!snap.exists()) return null
    const existing = toRecord(snap.id, snap.data())
    // Training: this ID is already in, from another phone. The trainer is told, quietly.
    const mine = deviceLabel()
    if (link.purpose === 'training' && mine && existing.device && existing.device !== mine)
      await reportRepeat(link, key, mine, check.typedName ?? rawName).catch(() => {})
    return { kind: 'duplicate', studentName: existing.studentName, time: existing.timestamp?.toDate() ?? null }
  }

  const existing = await duplicate()
  if (existing) return existing

  try {
    const record = {
      sessionId: link.sessionId,
      organisationId: link.organisationId,
      ownerId: link.ownerId,
      sessionName: link.name,
      date: link.date,
      token: link.token,
      studentKey: key,
      studentId: rawStudentId.trim().toUpperCase(),
      studentName: rawName.trim(),
      timestamp: serverTimestamp(),
      status: 'present',
      method: 'qr',
      ...(code ? { code } : {}),
      ...(deviceLabel() ? { device: deviceLabel() } : {}),
      ...(check.offList ? { offList: true } : {}),
      ...(check.typedName ? { typedName: check.typedName.trim().slice(0, 80) } : {}),
    }
    const device = record.device
    const write = async (register: boolean) => {
      // One atomic write: the rules read the location, and the phone registration, while
      // deciding on the record.
      const batch = writeBatch(db)
      if (position) {
        batch.set(doc(db, 'locations', ref.id), {
          sessionId: link.sessionId,
          organisationId: link.organisationId,
          ownerId: link.ownerId,
          studentKey: key,
          point: new GeoPoint(position.lat, position.lng),
          accuracy: position.accuracy,
          timestamp: serverTimestamp(),
        })
      }
      batch.set(ref, record)
      if (register && device) {
        // A person's first clock-in makes this phone theirs.
        const body = { organisationId: link.organisationId, staffKey: key, device, sessionId: link.sessionId, listId: link.rosterId ?? '', by: 'self', at: serverTimestamp() }
        batch.set(doc(db, 'phones', `${link.organisationId}_${key}`), body)
        batch.set(doc(db, 'devices', `${link.organisationId}_${device}`), body)
      }
      await batch.commit()
    }
    const register = link.purpose === 'workplace' && Boolean(device)
    try {
      await write(register)
    } catch (e) {
      // Already registered (to this phone or another): clock in without registering.
      if (!register || (e as { code?: string }).code !== 'permission-denied') throw e
      await write(false)
    }
    return { kind: 'recorded', studentName: rawName.trim(), time: new Date() }
  } catch (e) {
    if ((e as { code?: string }).code !== 'permission-denied') throw e
    // Denied: someone recorded this ID a moment ago, the session just closed, or the
    // QR that was scanned has rotated away.
    const again = await duplicate()
    if (again) return again
    const fresh = await getDoc(doc(db, 'sessionLinks', link.token))
    const open = fresh.exists() && fresh.data().status === 'active' && fresh.data().expiresAt.toMillis() > Date.now()
    return open ? { kind: 'stale' } : { kind: 'closed' }
  }
}

/**
 * Training: someone tried to check in with an ID that is already in, from a different phone.
 * One note per phone per ID, so trying again does not pile up.
 */
async function reportRepeat(link: SessionLink, key: string, device: string, typedName: string) {
  await setDoc(doc(db, 'idRepeats', `${link.sessionId}_${key}_${device}`), {
    sessionId: link.sessionId,
    organisationId: link.organisationId,
    ownerId: link.ownerId,
    token: link.token,
    studentKey: key,
    typedName: typedName.trim().slice(0, 80),
    device,
    at: serverTimestamp(),
  })
}

export interface IdRepeat {
  studentKey: string
  typedName: string
  at: Timestamp | null
}

/** Training: tries to use an ID that was already in, from another phone, for one session. */
export function subscribeRepeats(session: Pick<Session, 'id' | 'organisationId' | 'ownerId'>, viewer: UserProfile, onData: (repeats: IdRepeat[]) => void, onError: (e: Error) => void) {
  const constraints: QueryConstraint[] = [where('organisationId', '==', session.organisationId), where('sessionId', '==', session.id)]
  if (viewer.role !== 'admin') constraints.push(where('ownerId', '==', viewer.id))
  return onSnapshot(
    query(collection(db, 'idRepeats'), ...constraints),
    (snap) => onData(snap.docs.map((d) => d.data() as IdRepeat)),
    onError,
  )
}

function sessionQuery(session: Pick<Session, 'id' | 'organisationId'>, viewer: UserProfile) {
  const constraints: QueryConstraint[] = [
    where('organisationId', '==', session.organisationId),
    where('sessionId', '==', session.id),
  ]
  // Lecturers may only query their own records; the rules require the filter to say so.
  if (viewer.role !== 'admin') constraints.push(where('ownerId', '==', viewer.id))
  return query(attendance, ...constraints)
}

/** One-off read of a session's records, for reports. */
export async function fetchSessionAttendance(
  session: Pick<Session, 'id' | 'organisationId'>,
  viewer: UserProfile,
): Promise<AttendanceRecord[]> {
  const snap = await getDocs(sessionQuery(session, viewer))
  return snap.docs.map((d) => toRecord(d.id, d.data()))
}

/**
 * The lecturer records someone by hand: a student whose phone is dead, or an excused
 * absence. Works while the session is running and after it has ended.
 */
export async function markManually(
  session: Session,
  viewer: UserProfile,
  student: { studentId: string; studentName: string },
  status: AttendanceStatus,
): Promise<void> {
  const key = studentKey(student.studentId)
  await setDoc(doc(attendance, `${session.id}_${key}`), {
    sessionId: session.id,
    organisationId: session.organisationId,
    ownerId: session.ownerId,
    sessionName: session.name,
    date: session.date,
    studentKey: key,
    studentId: student.studentId.trim().toUpperCase(),
    studentName: student.studentName.trim(),
    timestamp: serverTimestamp(),
    status,
    method: 'manual',
    markedBy: viewer.id,
  })
}

export const setAttendanceStatus = (id: string, status: AttendanceStatus) =>
  updateDoc(doc(attendance, id), { status })

/** A manager clears a phone flag on one record: they looked, and it is fine. */
export const markPhoneChecked = (id: string) => updateDoc(doc(attendance, id), { phoneChecked: true })

/** The manager allows (or stops allowing) someone to leave early that day. */
export const setEarlyOk = (id: string, reason: EarlyReason | null) => updateDoc(doc(attendance, id), { earlyOk: reason ?? deleteField() })

/** Half a day off for this person that day, or none. */
export const setHalfDay = (id: string, half: 'am' | 'pm' | null) => updateDoc(doc(attendance, id), { halfDay: half ?? deleteField() })

/** Live list of who has checked in to a session, earliest first. */
export function subscribeSessionAttendance(
  session: Pick<Session, 'id' | 'organisationId'>,
  viewer: UserProfile,
  onData: (records: AttendanceRecord[]) => void,
  onError: (e: Error) => void,
) {
  return onSnapshot(
    sessionQuery(session, viewer),
    (snap) =>
      onData(
        snap.docs
          .map((d) => toRecord(d.id, d.data()))
          .sort((a, b) => (a.timestamp?.toMillis() ?? 0) - (b.timestamp?.toMillis() ?? 0)),
      ),
    onError,
  )
}

/** Session ID -> how many people were on leave or MC that day, for the days someone may see. */
export function subscribeAwayCounts(viewer: UserProfile, onData: (counts: Map<string, number>) => void, onError: (e: Error) => void) {
  const constraints: QueryConstraint[] = [where('organisationId', '==', viewer.organisationId), where('status', 'in', ['mc', 'excused'])]
  if (viewer.role !== 'admin') constraints.push(where('ownerId', '==', viewer.id))
  return onSnapshot(
    query(attendance, ...constraints),
    (snap) => {
      const counts = new Map<string, number>()
      for (const d of snap.docs) {
        const id = d.data().sessionId as string
        counts.set(id, (counts.get(id) ?? 0) + 1)
      }
      onData(counts)
    },
    onError,
  )
}

/** Admin: every attendance record in the organisation within a date range. */
export function subscribeOrgAttendance(
  organisationId: string,
  from: string,
  to: string,
  onData: (records: AttendanceRecord[]) => void,
  onError: (e: Error) => void,
) {
  return onSnapshot(
    query(
      attendance,
      where('organisationId', '==', organisationId),
      where('date', '>=', from),
      where('date', '<=', to),
      orderBy('date', 'desc'),
      limit(5000),
    ),
    (snap) =>
      onData(
        snap.docs
          .map((d) => toRecord(d.id, d.data()))
          .sort(
            (a, b) =>
              b.date.localeCompare(a.date) || (b.timestamp?.toMillis() ?? 0) - (a.timestamp?.toMillis() ?? 0),
          ),
      ),
    onError,
  )
}

export const removeAttendance = (id: string) => deleteDoc(doc(attendance, id))

// ---- presence checks ("still here?") ----

const checkins = collection(db, 'checkins')

/** Participant side: confirm presence for the open check. Safe to call twice. */
export async function confirmPresence(link: SessionLink, rawStudentId: string): Promise<void> {
  if (!link.checkpoint) return
  const key = studentKey(rawStudentId)
  try {
    await setDoc(doc(checkins, `${link.sessionId}_${link.checkpoint.n}_${key}`), {
      sessionId: link.sessionId,
      organisationId: link.organisationId,
      ownerId: link.ownerId,
      n: link.checkpoint.n,
      studentKey: key,
      token: link.token,
      timestamp: serverTimestamp(),
    })
  } catch (e) {
    // A second confirmation is an update, which the rules refuse. If the check is still
    // open, that refusal means "already confirmed"; if it has closed, it is too late.
    if ((e as { code?: string }).code !== 'permission-denied' || link.checkpoint.expiresAt.toMillis() <= Date.now()) throw e
  }
}

/** Lecturer side: who confirmed each check. Map of check number -> student keys. */
export function subscribeCheckins(
  session: Pick<Session, 'id' | 'organisationId'>,
  viewer: UserProfile,
  onData: (byCheck: Map<number, Set<string>>) => void,
  onError: (e: Error) => void,
) {
  const constraints: QueryConstraint[] = [
    where('organisationId', '==', session.organisationId),
    where('sessionId', '==', session.id),
  ]
  if (viewer.role !== 'admin') constraints.push(where('ownerId', '==', viewer.id))
  return onSnapshot(
    query(checkins, ...constraints),
    (snap) => {
      const byCheck = new Map<number, Set<string>>()
      for (const d of snap.docs) {
        const { n, studentKey: key } = d.data() as { n: number; studentKey: string }
        byCheck.set(n, (byCheck.get(n) ?? new Set()).add(key))
      }
      onData(byCheck)
    },
    onError,
  )
}

// ---- locations shared at check-in ----

/** Lecturer side: where each student was when they checked in. Map of student key -> position. */
export function subscribeLocations(
  session: Pick<Session, 'id' | 'organisationId'>,
  viewer: UserProfile,
  onData: (byStudent: Map<string, Position>) => void,
  onError: (e: Error) => void,
) {
  const constraints: QueryConstraint[] = [
    where('organisationId', '==', session.organisationId),
    where('sessionId', '==', session.id),
  ]
  if (viewer.role !== 'admin') constraints.push(where('ownerId', '==', viewer.id))
  return onSnapshot(
    query(collection(db, 'locations'), ...constraints),
    (snap) => {
      const byStudent = new Map<string, Position>()
      for (const d of snap.docs) {
        const { studentKey: key, point, accuracy } = d.data() as { studentKey: string; point: GeoPoint; accuracy: number }
        byStudent.set(key, { lat: point.latitude, lng: point.longitude, accuracy })
      }
      onData(byStudent)
    },
    onError,
  )
}

/** Participant side: when (if ever) this person checked in to the session. */
export async function getCheckIn(link: SessionLink, rawStudentId: string): Promise<Date | null> {
  const snap = await getDoc(doc(attendance, `${link.sessionId}_${studentKey(rawStudentId)}`))
  return snap.exists() ? (toRecord(snap.id, snap.data()).timestamp?.toDate() ?? new Date()) : null
}

// ---- clock-out (workplace) ----

const clockouts = collection(db, 'clockouts')

/** Participant side: when (if ever) this person clocked out of the session. */
export async function getClockOut(link: SessionLink, rawStudentId: string): Promise<Date | null> {
  const snap = await getDoc(doc(clockouts, `${link.sessionId}_${studentKey(rawStudentId)}`))
  return snap.exists() ? ((snap.data().timestamp as { toDate(): Date } | null)?.toDate() ?? new Date()) : null
}

/** Participant side: clock out now. Returns the time recorded. */
export async function clockOut(link: SessionLink, rawStudentId: string, code?: string, /** Clocking out again, to move the time. */ again = false): Promise<Date> {
  const key = studentKey(rawStudentId)
  const ref = doc(clockouts, `${link.sessionId}_${key}`)
  try {
    await setDoc(ref, {
      sessionId: link.sessionId,
      organisationId: link.organisationId,
      ownerId: link.ownerId,
      studentKey: key,
      token: link.token,
      by: 'self',
      ...(code ? { code } : {}),
      timestamp: serverTimestamp(),
    })
    return new Date()
  } catch (e) {
    // Refused (an old code, or the day has closed). On a first try, show the time already recorded.
    const existing = again ? null : await getClockOut(link, rawStudentId)
    if (existing) return existing
    throw e
  }
}

/** Manager side: clock someone out now (they forgot, or their phone is dead). */
export const clockOutFor = (session: Session, viewer: UserProfile, key: string, at?: Date) =>
  setDoc(doc(clockouts, `${session.id}_${key}`), {
    sessionId: session.id,
    organisationId: session.organisationId,
    ownerId: session.ownerId,
    studentKey: key,
    by: viewer.id,
    // Now, or an earlier time filled in for someone who forgot to clock out.
    timestamp: at && at.getTime() < Date.now() ? Timestamp.fromDate(at) : serverTimestamp(),
  })

export const undoClockOut = (session: Pick<Session, 'id'>, key: string) => deleteDoc(doc(clockouts, `${session.id}_${key}`))

function clockoutQuery(session: Pick<Session, 'id' | 'organisationId'>, viewer: UserProfile) {
  const constraints: QueryConstraint[] = [
    where('organisationId', '==', session.organisationId),
    where('sessionId', '==', session.id),
  ]
  if (viewer.role !== 'admin') constraints.push(where('ownerId', '==', viewer.id))
  return query(clockouts, ...constraints)
}

type ClockOuts = Map<string, { toMillis(): number; toDate(): Date }>
const toClockOuts = (docs: { data(): object }[]): ClockOuts =>
  new Map(
    docs
      .map((d) => d.data() as { studentKey: string; timestamp: { toMillis(): number; toDate(): Date } | null })
      .filter((d) => d.timestamp)
      .map((d) => [d.studentKey, d.timestamp!]),
  )

/** Manager side: clock-out times for a session, by student key, live. */
export function subscribeClockOuts(
  session: Pick<Session, 'id' | 'organisationId'>,
  viewer: UserProfile,
  onData: (outs: ClockOuts) => void,
  onError: (e: Error) => void,
) {
  return onSnapshot(clockoutQuery(session, viewer), (snap) => onData(toClockOuts(snap.docs)), onError)
}

/** One-off read, for reports. */
export async function fetchClockOuts(session: Pick<Session, 'id' | 'organisationId'>, viewer: UserProfile): Promise<ClockOuts> {
  return toClockOuts((await getDocs(clockoutQuery(session, viewer))).docs)
}

/**
 * The same three reads for many days at once, for reports: one query per 30 days instead of one per
 * day. The rules need the organisation (and, for a manager, their own records) in every query.
 */
export async function inChunks<T>(sessions: Pick<Session, 'id' | 'organisationId'>[], viewer: UserProfile, read: (constraints: QueryConstraint[]) => Promise<T[]>): Promise<T[]> {
  const ids = [...new Set(sessions.map((x) => x.id))]
  const chunks: string[][] = []
  for (let i = 0; i < ids.length; i += 30) chunks.push(ids.slice(i, i + 30))
  const parts = await Promise.all(
    chunks.map((chunk) => {
      const constraints: QueryConstraint[] = [where('organisationId', '==', viewer.organisationId), where('sessionId', 'in', chunk)]
      if (viewer.role !== 'admin') constraints.push(where('ownerId', '==', viewer.id))
      return read(constraints)
    }),
  )
  return parts.flat()
}

export async function fetchManyAttendance(sessions: Pick<Session, 'id' | 'organisationId'>[], viewer: UserProfile): Promise<Map<string, AttendanceRecord[]>> {
  const all = await inChunks(sessions, viewer, async (c) => (await getDocs(query(attendance, ...c))).docs.map((d) => toRecord(d.id, d.data())))
  const by = new Map<string, AttendanceRecord[]>(sessions.map((x) => [x.id, []]))
  for (const r of all) by.get(r.sessionId)?.push(r)
  return by
}

export async function fetchManyClockOuts(sessions: Pick<Session, 'id' | 'organisationId'>[], viewer: UserProfile): Promise<Map<string, ClockOuts>> {
  const all = await inChunks(sessions, viewer, async (c) => (await getDocs(query(clockouts, ...c))).docs.map((d) => d.data() as { sessionId: string; studentKey: string; timestamp: { toMillis(): number; toDate(): Date } | null }))
  const by = new Map<string, ClockOuts>(sessions.map((x) => [x.id, new Map()]))
  for (const d of all) if (d.timestamp) by.get(d.sessionId)?.set(d.studentKey, d.timestamp)
  return by
}

export type { ClockOuts }
