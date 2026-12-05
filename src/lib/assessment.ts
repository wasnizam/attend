/**
 * Training: a pre-test and a post-test with the trainer's own multiple-choice questions. The
 * same questions are asked before and after, so each participant's improvement can be shown.
 * The correct answers stay with the trainer: participants only ever get the questions.
 */
export type Stage = 'pre' | 'post'
export const STAGES: Stage[] = ['pre', 'post']
export const STAGE_LABEL: Record<Stage, string> = { pre: 'Pre-test', post: 'Post-test' }

export interface Question {
  text: string
  options: string[]
  /** Index of the correct option. */
  answer: number
}

/** The trainer's questions and passing mark, at assessments/{classId}. Private. */
export interface Assessment {
  questions: Question[]
  passMark: number
}

/** What participants see while a test is open, at assessmentPapers/{session token}: no answers. */
export interface Paper {
  token: string
  sessionId: string
  classId: string
  organisationId: string
  ownerId: string
  stage: Stage
  questions: { text: string; options: string[] }[]
}

/** One participant's answers to one stage, at assessmentAnswers/{classId}_{stage}_{studentKey}. */
export interface Answers {
  classId: string
  stage: Stage
  studentKey: string
  answers: number[]
  /** Made by the participant's phone (post-test): where their own scores are written for them. */
  receipt?: string
}

/** One participant's own result, at assessmentScores/{receipt}: what their phone shows them. */
export interface MyScore {
  pre: number | null
  post: number
  passMark: number
  passed: boolean
}

export const DEFAULT_PASS = 50
export const MAX_QUESTIONS = 50
export const MAX_OPTIONS = 6
export const QUESTION_MAX = 500
export const OPTION_MAX = 200

/** A question is ready when it has text, at least two options, and a correct one chosen. */
export const ready = (q: Question) => q.text.trim() !== '' && q.options.filter((o) => o.trim()).length >= 2 && q.options[q.answer]?.trim() !== '' && q.answer >= 0 && q.answer < q.options.length

/** The questions as saved: trimmed, empty options dropped (the correct one follows its option). */
export function tidyQuestions(list: Question[]): Question[] {
  return list.filter(ready).slice(0, MAX_QUESTIONS).map((q) => {
    const kept = q.options.map((o, i) => [o.trim().slice(0, OPTION_MAX), i] as const).filter(([o]) => o)
    return { text: q.text.trim().slice(0, QUESTION_MAX), options: kept.map(([o]) => o), answer: kept.findIndex(([, i]) => i === q.answer) }
  })
}

/** The paper participants get: the questions without the answers. */
export const paperOf = (a: Assessment) => a.questions.map(({ text, options }) => ({ text, options }))

/** Share of questions answered correctly, 0–100 (one decimal). */
export function score(answers: number[], questions: Question[]): number | null {
  if (!questions.length) return null
  const right = questions.filter((q, i) => answers[i] === q.answer).length
  return Math.round((right / questions.length) * 1000) / 10
}

export interface AssessmentRow {
  key: string
  studentId: string
  studentName: string
  pre: number | null
  post: number | null
  /** Post-test minus pre-test, in points. Null unless both were taken. */
  change: number | null
  /** Passed the post-test. Null until it is taken. */
  passed: boolean | null
}

/** Each participant's before and after, for the course report. */
export function assessmentRows(people: { key: string; studentId: string; studentName: string }[], answers: Answers[], a: Assessment): AssessmentRow[] {
  const by = new Map(answers.map((x) => [`${x.stage}_${x.studentKey}`, x]))
  const seen = new Map(people.map((p) => [p.key, p]))
  // Someone who answered but is not (or no longer) in the report still shows up.
  for (const x of answers) if (!seen.has(x.studentKey)) seen.set(x.studentKey, { key: x.studentKey, studentId: x.studentKey, studentName: x.studentKey })
  return [...seen.values()].map((p) => {
    const pre = by.has(`pre_${p.key}`) ? score(by.get(`pre_${p.key}`)!.answers, a.questions) : null
    const post = by.has(`post_${p.key}`) ? score(by.get(`post_${p.key}`)!.answers, a.questions) : null
    return {
      ...p,
      pre,
      post,
      change: pre !== null && post !== null ? Math.round((post - pre) * 10) / 10 : null,
      passed: post === null ? null : post >= a.passMark,
    }
  })
}

/** Averages for the top of the results. */
export function averages(rows: AssessmentRow[]) {
  const avg = (list: (number | null)[]) => {
    const v = list.filter((x): x is number => x !== null)
    return v.length ? Math.round((v.reduce((s, x) => s + x, 0) / v.length) * 10) / 10 : null
  }
  return { pre: avg(rows.map((r) => r.pre)), post: avg(rows.map((r) => r.post)), passed: rows.filter((r) => r.passed).length, took: rows.filter((r) => r.post !== null).length }
}

/** For each post-test handed in with a receipt: the scores to put on that participant's phone. */
export function scoresFor(answers: Answers[], a: Assessment): { receipt: string; studentKey: string; score: MyScore }[] {
  const pre = new Map(answers.filter((x) => x.stage === 'pre').map((x) => [x.studentKey, x]))
  return answers.flatMap((x) => {
    if (x.stage !== 'post' || !x.receipt) return []
    const post = score(x.answers, a.questions)
    if (post === null) return []
    const before = pre.get(x.studentKey)
    return [{ receipt: x.receipt, studentKey: x.studentKey, score: { pre: before ? score(before.answers, a.questions) : null, post, passMark: a.passMark, passed: post >= a.passMark } }]
  })
}
