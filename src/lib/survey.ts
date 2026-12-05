/**
 * Training: a course evaluation (how participants rate the course, the organisation, the trainer,
 * and whether they will use what they learned). It follows the widely used four-level model of
 * training evaluation: reaction (course, organisation, trainer) and intended application, with
 * the trainer's pre-test and post-test covering learning. The statements are Dobry's own, so any
 * trainer anywhere can use them, and the trainer can change them.
 */
import { t } from './i18n'

export type Section = 'course' | 'organiser' | 'trainer' | 'impact'
export const SECTIONS: Section[] = ['course', 'organiser', 'trainer', 'impact']
export const SECTION_LABEL: Record<Section, string> = {
  course: 'The course',
  organiser: 'Organisation and venue',
  trainer: 'The trainer',
  impact: 'Using what I learned',
}

/** 1 to 5, as on most evaluation forms. */
export const SCALE = [1, 2, 3, 4, 5] as const
export const SCALE_LABEL: Record<number, string> = { 1: 'Strongly disagree', 2: 'Disagree', 3: 'Not sure', 4: 'Agree', 5: 'Strongly agree' }

export interface Statement {
  section: Section
  text: string
}

/** The trainer's evaluation for a course, at evaluations/{classId}. */
export interface Survey {
  statements: Statement[]
  /** Open questions, answered in the participant's own words (optional to answer). */
  questions: string[]
}

/** What participants get while it is open, at evaluationForms/{session token}. */
export interface SurveyForm extends Survey {
  token: string
  sessionId: string
  classId: string
  organisationId: string
  ownerId: string
}

/** One participant's evaluation, at evaluationResponses/{classId}_{studentKey}. */
export interface SurveyResponse {
  studentKey: string
  ratings: number[]
  comments: string[]
}

export const MAX_STATEMENTS = 40
export const MAX_QUESTIONS = 5
export const STATEMENT_MAX = 300
export const COMMENT_MAX = 1000

const STANDARD: [Section, string][] = [
  ['course', 'The aims of the course were made clear at the start.'],
  ['course', 'The content was relevant to my work.'],
  ['course', 'The notes and materials were useful and easy to follow.'],
  ['course', 'The time given was right for what was covered.'],
  ['course', 'The activities and exercises helped me learn.'],
  ['organiser', 'The training was well organised.'],
  ['organiser', 'The venue or online platform suited the training.'],
  ['organiser', 'I got the information I needed about the course in good time.'],
  ['organiser', 'Equipment and materials were ready when needed.'],
  ['trainer', 'The trainer knew the subject well.'],
  ['trainer', 'The trainer explained things clearly.'],
  ['trainer', 'The trainer welcomed questions and got everyone involved.'],
  ['trainer', 'The trainer kept to time.'],
  ['impact', 'I gained new knowledge or skills.'],
  ['impact', 'I am confident I can use what I learned in my work.'],
  ['impact', 'I would recommend this course to a colleague.'],
]
const STANDARD_QUESTIONS = ['What did you find most useful?', 'What could be improved?']

/** The standard evaluation, in the trainer's language (it is saved as they see it). */
export const standardSurvey = (): Survey => ({
  statements: STANDARD.map(([section, text]) => ({ section, text: t(text) })),
  questions: STANDARD_QUESTIONS.map((q) => t(q)),
})

/** As saved: trimmed, empty ones dropped, within the limits. */
export function tidySurvey(s: Survey): Survey {
  return {
    statements: s.statements
      .map((x) => ({ section: x.section, text: x.text.trim().slice(0, STATEMENT_MAX) }))
      .filter((x) => x.text && SECTIONS.includes(x.section))
      .slice(0, MAX_STATEMENTS),
    questions: s.questions.map((q) => q.trim().slice(0, STATEMENT_MAX)).filter(Boolean).slice(0, MAX_QUESTIONS),
  }
}

const round1 = (n: number) => Math.round(n * 10) / 10
const mean = (list: number[]) => (list.length ? round1(list.reduce((s, x) => s + x, 0) / list.length) : null)
const valid = (n: unknown): n is number => typeof n === 'number' && n >= 1 && n <= 5

export interface SurveySummary {
  responses: number
  /** Average of every rating, 1 to 5. */
  overall: number | null
  /** Share of ratings that were 4 or 5, 0 to 100. */
  agree: number | null
  sections: { section: Section; average: number | null }[]
  statements: { section: Section; text: string; average: number | null; agree: number | null }[]
  /** Each open question with the answers given. */
  comments: { question: string; answers: string[] }[]
}

export function summarise(s: Survey, responses: SurveyResponse[]): SurveySummary {
  const all: number[] = []
  const per = s.statements.map((st, i) => {
    const r = responses.map((x) => x.ratings[i]).filter(valid)
    all.push(...r)
    return { ...st, ratings: r }
  })
  const agreeOf = (r: number[]) => (r.length ? round1((r.filter((x) => x >= 4).length / r.length) * 100) : null)
  return {
    responses: responses.length,
    overall: mean(all),
    agree: agreeOf(all),
    sections: SECTIONS.filter((sec) => per.some((p) => p.section === sec)).map((sec) => ({ section: sec, average: mean(per.filter((p) => p.section === sec).flatMap((p) => p.ratings)) })),
    statements: per.map((p) => ({ section: p.section, text: p.text, average: mean(p.ratings), agree: agreeOf(p.ratings) })),
    comments: s.questions.map((question, i) => ({ question, answers: responses.map((x) => x.comments[i]?.trim()).filter((x): x is string => !!x) })),
  }
}
