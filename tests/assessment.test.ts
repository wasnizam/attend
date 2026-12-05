import { describe, expect, it } from 'vitest'
import { assessmentRows, averages, paperOf, score, scoresFor, tidyQuestions } from '../src/lib/assessment'

const q = (answer: number, options = ['A', 'B', 'C', 'D']) => ({ text: 'Q', options, answer })
const a = { questions: [q(0), q(1), q(2), q(3)], passMark: 50 }
const people = [{ key: 'P1', studentId: 'P1', studentName: 'Aisyah' }, { key: 'P2', studentId: 'P2', studentName: 'Ben' }, { key: 'P3', studentId: 'P3', studentName: 'Chandra' }]

describe('pre-test and post-test', () => {
  it('marks answers against the trainer’s key', () => {
    expect(score([0, 1, 2, 3], a.questions)).toBe(100)
    expect(score([0, 0, 0, 0], a.questions)).toBe(25)
    expect(score([9, -1, 2], a.questions)).toBe(25)
  })

  it('never hands the answers to participants', () => {
    expect(JSON.stringify(paperOf(a))).not.toContain('answer')
  })

  it('shows each participant’s before, after, change and result', () => {
    const rows = assessmentRows(people, [
      { classId: 'c', stage: 'pre', studentKey: 'P1', answers: [0, 0, 0, 0] },
      { classId: 'c', stage: 'post', studentKey: 'P1', answers: [0, 1, 2, 0] },
      { classId: 'c', stage: 'pre', studentKey: 'P2', answers: [1, 1, 1, 1] },
      { classId: 'c', stage: 'post', studentKey: 'P2', answers: [1, 1, 1, 1] },
    ], a)
    expect(rows.find((r) => r.key === 'P1')).toMatchObject({ pre: 25, post: 75, change: 50, passed: true })
    expect(rows.find((r) => r.key === 'P2')).toMatchObject({ pre: 25, post: 25, change: 0, passed: false })
    expect(rows.find((r) => r.key === 'P3')).toMatchObject({ pre: null, post: null, change: null, passed: null })
    expect(averages(rows)).toEqual({ pre: 25, post: 50, passed: 1, took: 2 })
  })

  it('keeps only finished questions, and the correct answer follows its option when blanks are dropped', () => {
    const saved = tidyQuestions([
      { text: ' What is PPE? ', options: ['', 'Gloves', '', 'Lunch'], answer: 1 },
      { text: '', options: ['a', 'b'], answer: 0 },
      { text: 'Only one option', options: ['a', ''], answer: 0 },
      { text: 'Blank tick', options: ['a', 'b', ''], answer: 2 },
    ])
    expect(saved).toEqual([{ text: 'What is PPE?', options: ['Gloves', 'Lunch'], answer: 0 }])
  })

  it('gives each post-test handed in with a receipt its owner’s own scores', () => {
    const list = scoresFor(
      [
        { classId: 'c', stage: 'pre', studentKey: 'P1', answers: [0, 0, 0, 0] },
        { classId: 'c', stage: 'post', studentKey: 'P1', answers: [0, 1, 2, 0], receipt: 'R1' },
        { classId: 'c', stage: 'post', studentKey: 'P2', answers: [1, 1, 1, 1], receipt: 'R2' },
        { classId: 'c', stage: 'post', studentKey: 'P3', answers: [0, 1, 2, 3] },
      ],
      a,
    )
    expect(list).toEqual([
      { receipt: 'R1', studentKey: 'P1', score: { pre: 25, post: 75, passMark: 50, passed: true } },
      { receipt: 'R2', studentKey: 'P2', score: { pre: null, post: 25, passMark: 50, passed: false } },
    ])
  })
})
