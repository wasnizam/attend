import { describe, expect, it } from 'vitest'
import { standardSurvey, summarise, tidySurvey } from '../src/lib/survey'

describe('course evaluation', () => {
  it('starts from a standard set covering the course, organisation, trainer and use of learning', () => {
    const s = standardSurvey()
    expect(new Set(s.statements.map((x) => x.section))).toEqual(new Set(['course', 'organiser', 'trainer', 'impact']))
    expect(s.questions.length).toBe(2)
  })

  it('drops empty statements and questions when saved', () => {
    expect(tidySurvey({ statements: [{ section: 'course', text: '  Good  ' }, { section: 'trainer', text: ' ' }], questions: ['', 'Why?'] })).toEqual({
      statements: [{ section: 'course', text: 'Good' }],
      questions: ['Why?'],
    })
  })

  it('averages each statement and section, and counts agreement (4 or 5)', () => {
    const s = { statements: [{ section: 'course' as const, text: 'A' }, { section: 'trainer' as const, text: 'B' }], questions: ['Comments?'] }
    const sum = summarise(s, [
      { studentKey: 'P1', ratings: [5, 4], comments: ['Great'] },
      { studentKey: 'P2', ratings: [3, 2], comments: [' '] },
    ])
    expect(sum.responses).toBe(2)
    expect(sum.statements.map((x) => x.average)).toEqual([4, 3])
    expect(sum.statements.map((x) => x.agree)).toEqual([50, 50])
    expect(sum.sections).toEqual([{ section: 'course', average: 4 }, { section: 'trainer', average: 3 }])
    expect(sum.overall).toBe(3.5)
    expect(sum.comments).toEqual([{ question: 'Comments?', answers: ['Great'] }])
  })
})
