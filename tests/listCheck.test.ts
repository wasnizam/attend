import { describe, expect, it } from 'vitest'
import { idClashes, nameWords, renamed, sameName } from '../src/lib/listCheck'
import { toRoster } from '../src/lib/rosterImport'

describe('approved list checks', () => {
  it('treats case, accents, punctuation, spacing and word order as the same name', () => {
    expect(sameName('Ahmad bin Ali', 'AHMAD  BIN ALI')).toBe(true)
    expect(sameName("Nur 'Ain", 'nur ain')).toBe(true)
    expect(sameName('José Tan', 'JOSE TAN')).toBe(true)
    expect(sameName('Tan Mei Ling', 'Mei Ling Tan')).toBe(true)
    expect(nameWords(' a.b ')).toBe('A B')
  })

  it('flags a different spelling or a different person', () => {
    expect(sameName('Ahmad bin Ali', 'Ahmad b. Ali')).toBe(false)
    expect(sameName('Muhammad Faiz', 'Mohd Faiz')).toBe(false)
    expect(sameName('Siti Aminah', 'Ahmad bin Ali')).toBe(false)
  })

  it('finds IDs listed twice under different names, and ignores exact repeats', () => {
    const rows = [
      ['ID', 'Name'],
      ['P001', 'Ahmad bin Ali'],
      ['P002', 'Siti Aminah'],
      ['P001', 'Lim Wei Jie'],
      ['P002', 'SITI AMINAH'],
    ]
    const keep = toRoster(rows, 0, 1)
    expect(keep).toHaveLength(2)
    expect(idClashes(rows, 0, 1, keep)).toEqual([{ studentId: 'P001', names: ['Ahmad bin Ali', 'Lim Wei Jie'] }])
  })

  it('lists people an upload would rename', () => {
    const current = toRoster([['P001', 'Ahmad bin Ali'], ['P002', 'Siti Aminah']], 0, 1)
    const incoming = toRoster([['P001', 'AHMAD BIN ALI'], ['P002', 'Siti Aminah binti Omar'], ['P003', 'Lim Wei Jie']], 0, 1)
    expect(renamed(incoming, current)).toEqual([{ studentId: 'P002', before: 'Siti Aminah', after: 'Siti Aminah binti Omar' }])
  })
})
