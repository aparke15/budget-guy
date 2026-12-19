import { expect, it } from 'vitest'
import { looksLikeEmail } from './email.ts'

it('takes what could be an email address, with space around it', () => {
  for (const text of ['ann@example.test', ' ann@example.test ', 'a.b+c@mail.example.co.uk']) expect(looksLikeEmail(text), text).toBe(true)
})

it('turns down what is plainly not one', () => {
  // `i` is what a simulator once sent, after dropping the rest of what was typed.
  for (const text of ['', ' ', 'i', 'ann', 'ann@', 'ann@example', '@example.test', 'ann@example.', 'ann @example.test', 'ann@exa mple.test']) {
    expect(looksLikeEmail(text), JSON.stringify(text)).toBe(false)
  }
})
