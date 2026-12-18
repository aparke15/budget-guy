import { describe, expect, it } from 'vitest'
import { formatCents, knowsNegative, parseCents, typedCents } from './money.ts'

describe('formatCents', () => {
  it('keeps the sign in the text', () => {
    expect(formatCents(-450, 'USD')).toBe('-$4.50')
    expect(formatCents(123_456, 'USD')).toBe('$1,234.56')
    expect(formatCents(450, 'USD', { plus: true })).toBe('+$4.50')
    expect(formatCents(-450, 'USD', { plus: true })).toBe('-$4.50')
    expect(formatCents(0, 'USD', { plus: true })).toBe('$0.00')
  })
  it('never shows a minus on zero', () => {
    expect(formatCents(-0, 'USD')).toBe('$0.00')
  })
})

describe('parseCents', () => {
  it.each([
    ['4', 400],
    ['4.5', 450],
    ['4.50', 450],
    ['.5', 50],
    ['4.', 400],
    ['$1,234.56', 123_456],
    ['1,234', 123_400],
    ['12,5', 1250],
    ['4,50', 450],
    [' 1 234.56 ', 123_456],
    ['0', 0],
    // Where floats go wrong: 1.15 * 100 is 114.99999999999999.
    ['1.15', 115],
    ['99999999999.99', 9_999_999_999_999],
  ])('reads %j', (text, cents) => {
    expect(parseCents(text)).toBe(cents)
  })
  it.each(['', ' ', '.', '$', 'four', '4.505', '-4', '1.2.3', '1,2,3', '12,34,567', '4e2', '99999999999999999'])('refuses %j', (text) => {
    expect(parseCents(text)).toBeNull()
  })
  it('reads back what it writes', () => {
    for (const cents of [0, 1, 99, 115, 123_456]) expect(parseCents(typedCents(cents))).toBe(cents)
    expect(typedCents(-450)).toBe('4.50')
  })
})

it("writes amounts on an engine that doesn't know the newest way to leave a plus off", () => {
  expect(knowsNegative()).toBe(true)
  expect(
    knowsNegative(() => {
      throw new RangeError('negative')
    }),
  ).toBe(false)
  // What such an engine is given instead writes a minus before a zero that has one, so it never gets one.
  expect(formatCents(-0, 'USD')).toBe('$0.00')
  const older = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', signDisplay: 'auto' })
  for (const cents of [-450, 0, 450]) expect(older.format(cents / 100 || 0)).toBe(formatCents(cents, 'USD'))
})
