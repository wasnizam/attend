import { describe, expect, it } from 'vitest'
import { cleanEvalUrl } from '../src/components/Evaluation'

describe('course evaluation link', () => {
  it('keeps plain https links, adds https to a bare address, refuses anything else', () => {
    expect(cleanEvalUrl(' https://example.com/form?id=1 ')).toBe('https://example.com/form?id=1')
    expect(cleanEvalUrl('forms.example.com/abc')).toBe('https://forms.example.com/abc')
    expect(cleanEvalUrl('http://example.com')).toBeNull()
    expect(cleanEvalUrl('javascript:alert(1)')).toBeNull()
    expect(cleanEvalUrl('not a link')).toBeNull()
    expect(cleanEvalUrl('')).toBeNull()
  })
})
