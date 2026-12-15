// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { Field } from './field.tsx'

afterEach(cleanup)

const note = (input: HTMLElement) => document.getElementById(input.getAttribute('aria-describedby') ?? '')?.textContent

it('ties the label, hint and error to the control', () => {
  const { rerender } = render(
    <Field label="name" hint="as it appears on your statement">
      {(control) => <input {...control} />}
    </Field>,
  )
  const input = screen.getByLabelText('name')
  expect(note(input)).toBe('as it appears on your statement')
  expect(input.getAttribute('aria-invalid')).toBeNull()

  rerender(
    <Field label="name" hint="as it appears on your statement" error="give it a name.">
      {(control) => <input {...control} />}
    </Field>,
  )
  expect(note(input)).toBe('give it a name.')
  expect(input.getAttribute('aria-invalid')).toBe('true')
  expect(screen.getByRole('alert').textContent).toBe('give it a name.')
})
