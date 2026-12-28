import { Alert } from 'react-native'

const CONFIRM_WORD = 'delete'

/** Asks in iOS' own box, and goes ahead only once the word `delete` has been typed. */
export function askToDelete({
  title,
  message,
  keep,
  confirm,
  onConfirm,
}: {
  title: string
  message: string
  /** The button that calls it off. */
  keep: string
  /** The button that goes ahead. */
  confirm: string
  onConfirm: () => void
}): void {
  const go = (typed: string | undefined) => {
    if (typed?.trim().toLowerCase() === CONFIRM_WORD) return onConfirm()
    Alert.alert('nothing was deleted', `that wasn't the word "${CONFIRM_WORD}".`)
  }
  Alert.prompt(
    title,
    `${message}\n\ntype ${CONFIRM_WORD} to go ahead.`,
    [
      { text: keep, style: 'cancel' },
      { text: confirm, style: 'destructive', onPress: go },
    ],
    'plain-text',
  )
}
