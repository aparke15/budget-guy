import { describe, expect, it } from 'vitest'
import { formatCents } from './money.ts'

describe('formatCents', () => {
  it('keeps the sign, so color is never the only clue', () => {
    expect(formatCents(-450, 'USD')).toBe('-$4.50')
    expect(formatCents(450, 'USD')).toBe('$4.50')
  })

  it('marks money coming in when asked', () => {
    expect(formatCents(450, 'USD', { plus: true })).toBe('+$4.50')
    expect(formatCents(0, 'USD', { plus: true })).toBe('$0.00')
  })
})
