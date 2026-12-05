import { collection, deleteDoc, doc, onSnapshot, query, serverTimestamp, setDoc, where } from 'firebase/firestore'
import { db } from '../lib/firebase'
import { studentKey } from '../lib/format'
import type { Survey, SurveyForm, SurveyResponse } from '../lib/survey'
import type { Session, UserProfile, WeeklyClass } from '../lib/types'

const surveys = collection(db, 'evaluations')
const forms = collection(db, 'evaluationForms')
const responses = collection(db, 'evaluationResponses')

/** The course's evaluation, or null when the trainer has not set one up (they do not use it). */
export function subscribeSurvey(classId: string, onData: (s: Survey | null) => void, onError: (e: Error) => void) {
  return onSnapshot(
    doc(surveys, classId),
    (snap) => onData(snap.exists() ? { statements: snap.data().statements ?? [], questions: snap.data().questions ?? [] } : null),
    onError,
  )
}

export const saveSurvey = (cls: Pick<WeeklyClass, 'id' | 'organisationId' | 'ownerId'>, s: Survey) =>
  setDoc(doc(surveys, cls.id), { statements: s.statements, questions: s.questions, organisationId: cls.organisationId, ownerId: cls.ownerId, updatedAt: serverTimestamp() })

/** Stops using the evaluation for this course. Answers already given are kept. */
export const removeSurvey = (classId: string) => deleteDoc(doc(surveys, classId))

/** Opens the evaluation on a live session (usually the last day): everyone who checked in can answer. */
export const openSurvey = (session: Pick<Session, 'id' | 'token' | 'classId' | 'organisationId' | 'ownerId'>, s: Survey) =>
  setDoc(doc(forms, session.token!), {
    token: session.token,
    sessionId: session.id,
    classId: session.classId,
    organisationId: session.organisationId,
    ownerId: session.ownerId,
    statements: s.statements,
    questions: s.questions,
  })

export const closeSurvey = (token: string) => deleteDoc(doc(forms, token))

export function subscribeSurveyForm(token: string, onData: (f: SurveyForm | null) => void) {
  return onSnapshot(doc(forms, token), (snap) => onData(snap.exists() ? (snap.data() as SurveyForm) : null), () => onData(null))
}

/** Participant side: hands in the evaluation, once. A second go is refused: "already". */
export async function submitSurvey(form: SurveyForm, rawStudentId: string, ratings: number[], comments: string[]): Promise<'done' | 'already'> {
  const key = studentKey(rawStudentId)
  try {
    await setDoc(doc(responses, `${form.classId}_${key}`), {
      classId: form.classId,
      studentKey: key,
      sessionId: form.sessionId,
      token: form.token,
      organisationId: form.organisationId,
      ownerId: form.ownerId,
      ratings,
      comments,
      timestamp: serverTimestamp(),
    })
    return 'done'
  } catch (e) {
    if ((e as { code?: string }).code === 'permission-denied') return 'already'
    throw e
  }
}

/** Trainer side: every evaluation handed in for a course, live. */
export function subscribeResponses(classId: string, organisationId: string, viewer: UserProfile, onData: (r: SurveyResponse[]) => void, onError: (e: Error) => void) {
  const mine = viewer.role === 'admin' ? [] : [where('ownerId', '==', viewer.id)]
  return onSnapshot(
    query(responses, where('organisationId', '==', organisationId), where('classId', '==', classId), ...mine),
    (snap) => onData(snap.docs.map((d) => ({ studentKey: d.data().studentKey, ratings: d.data().ratings ?? [], comments: d.data().comments ?? [] }))),
    onError,
  )
}
