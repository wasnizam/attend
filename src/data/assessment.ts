import { collection, deleteDoc, doc, onSnapshot, query, serverTimestamp, setDoc, where } from 'firebase/firestore'
import { db } from '../lib/firebase'
import { studentKey } from '../lib/format'
import { type Answers, type Assessment, type Paper, type Stage, paperOf } from '../lib/assessment'
import type { Session, UserProfile, WeeklyClass } from '../lib/types'

const assessments = collection(db, 'assessments')
const papers = collection(db, 'assessmentPapers')
const answers = collection(db, 'assessmentAnswers')

/** The trainer's questions and passing mark for a course. Null until there are any. */
export function subscribeAssessment(classId: string, onData: (a: Assessment | null) => void, onError: (e: Error) => void) {
  return onSnapshot(
    doc(assessments, classId),
    (snap) => onData(snap.exists() ? { questions: snap.data().questions ?? [], passMark: snap.data().passMark ?? 50 } : null),
    onError,
  )
}

export const saveAssessment = (cls: Pick<WeeklyClass, 'id' | 'organisationId' | 'ownerId'>, a: Assessment) =>
  setDoc(doc(assessments, cls.id), { questions: a.questions, passMark: a.passMark, organisationId: cls.organisationId, ownerId: cls.ownerId, updatedAt: serverTimestamp() })

/** Opens the pre-test or post-test on a live session: participants who checked in can answer. */
export const openPaper = (session: Pick<Session, 'id' | 'token' | 'classId' | 'organisationId' | 'ownerId'>, a: Assessment, stage: Stage) =>
  setDoc(doc(papers, session.token!), {
    token: session.token,
    sessionId: session.id,
    classId: session.classId,
    organisationId: session.organisationId,
    ownerId: session.ownerId,
    stage,
    questions: paperOf(a),
  })

export const closePaper = (token: string) => deleteDoc(doc(papers, token))

/** The test open on a session right now, or null. Anyone with the session's token can read it. */
export function subscribePaper(token: string, onData: (p: Paper | null) => void, onError: (e: Error) => void = () => onData(null)) {
  return onSnapshot(doc(papers, token), (snap) => onData(snap.exists() ? (snap.data() as Paper) : null), onError)
}

/**
 * Participant side: hands in their answers. Each stage can be answered once; a second try is
 * refused by the rules, which here means "already answered".
 */
export async function submitAnswers(paper: Paper, rawStudentId: string, picked: number[]): Promise<'done' | 'already'> {
  const key = studentKey(rawStudentId)
  try {
    await setDoc(doc(answers, `${paper.classId}_${paper.stage}_${key}`), {
      classId: paper.classId,
      stage: paper.stage,
      studentKey: key,
      sessionId: paper.sessionId,
      token: paper.token,
      organisationId: paper.organisationId,
      ownerId: paper.ownerId,
      answers: picked,
      timestamp: serverTimestamp(),
    })
    return 'done'
  } catch (e) {
    if ((e as { code?: string }).code === 'permission-denied') return 'already'
    throw e
  }
}

/** Trainer side: every answer handed in for a course, live. */
export function subscribeAnswers(classId: string, organisationId: string, viewer: UserProfile, onData: (a: Answers[]) => void, onError: (e: Error) => void) {
  const mine = viewer.role === 'admin' ? [] : [where('ownerId', '==', viewer.id)]
  return onSnapshot(
    query(answers, where('organisationId', '==', organisationId), where('classId', '==', classId), ...mine),
    (snap) => onData(snap.docs.map((d) => {
      const x = d.data()
      return { classId: x.classId, stage: x.stage, studentKey: x.studentKey, answers: x.answers ?? [] }
    })),
    onError,
  )
}
