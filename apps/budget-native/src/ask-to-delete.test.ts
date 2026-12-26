import { beforeEach, expect, it, vi } from 'vitest'
import { askToDelete } from './ask-to-delete.ts'

interface Choice {
  text: string
  style: string
  onPress?: (typed?: string) => void
}
const { alert, prompt } = vi.hoisted(() => ({ alert: vi.fn(), prompt: vi.fn() }))
vi.mock('react-native', () => ({ Alert: { alert, prompt } }))

const onConfirm = vi.fn()
beforeEach(() => vi.clearAllMocks())

function ask(): Choice[] {
  askToDelete({ title: 'delete it?', message: 'for good.', keep: 'keep it', confirm: 'delete it', onConfirm })
  expect(prompt).toHaveBeenCalledWith('delete it?', 'for good.\n\ntype delete to go ahead.', expect.anything(), 'plain-text')
  return prompt.mock.lastCall![2] as Choice[]
}

it.each(['delete', ' Delete '])('goes ahead when %j is typed', (typed) => {
  const [keep, confirm] = ask()
  expect([keep, confirm]).toMatchObject([
    { text: 'keep it', style: 'cancel' },
    { text: 'delete it', style: 'destructive' },
  ])
  expect(keep!.onPress).toBeUndefined()
  confirm!.onPress!(typed)
  expect(onConfirm).toHaveBeenCalledOnce()
  expect(alert).not.toHaveBeenCalled()
})

it.each(['delet', '', undefined])('deletes nothing when %j is typed, and says so', (typed) => {
  ask()[1]!.onPress!(typed)
  expect(onConfirm).not.toHaveBeenCalled()
  expect(alert).toHaveBeenCalledWith('nothing was deleted', expect.any(String))
})
