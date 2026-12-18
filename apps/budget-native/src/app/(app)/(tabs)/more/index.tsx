import { useDeleteBudget, useLastBackup } from '@kit/budget-core/data/hooks'
import { newId } from '@kit/budget-core/data/ids'
import { Trouble } from '@kit/budget-core/data/server'
import { formatTime } from '@kit/budget-core/dates'
import { Button, Card, Group, Row, Screen, showToast, Txt } from '@kit/ui-native'
import { useRouter } from 'expo-router'
import { useState, useSyncExternalStore } from 'react'
import { Alert, StyleSheet, View } from 'react-native'
import { Changes } from '../../../../changes.tsx'
import { auth } from '../../../../supabase.ts'
import { ThemePicker } from '../../../../theme-picker.tsx'
import { useRefresh } from '../../../../use-refresh.ts'

const changes = (count: number) => (count === 1 ? '1 change' : `${count} changes`)

/** Everything that isn't a tab of its own: categories, recurring transactions, the theme, the budget and who is signed in. */
export default function More() {
  const state = useSyncExternalStore(auth!.subscribe, auth!.getState)
  const [leaving, setLeaving] = useState(false)
  const router = useRouter()

  async function leave() {
    setLeaving(true)
    const result = await auth!.signOut()
    // Signed out, this screen is gone. It's only still here if that didn't work.
    if (!result.ok) {
      setLeaving(false)
      showToast(result.message)
    }
  }

  async function signOut() {
    if (leaving) return
    // Signing out clears the phone, and what never reached the server goes with it.
    // Not knowing isn't the same as none: it's said, and the person decides.
    const unsaved = await auth!.unsavedChanges().catch(() => null)
    if (unsaved === 0) return leave()
    Alert.alert(
      unsaved === null ? 'changes may be lost' : `${changes(unsaved)} will be lost`,
      unsaved === null
        ? "the phone couldn't say whether everything has reached the server. signing out clears this phone, and anything that hasn't goes with it."
        : `${unsaved === 1 ? "it hasn't" : "they haven't"} reached the server yet, and signing out clears this phone.`,
      [
        { text: 'stay signed in', style: 'cancel' },
        { text: 'sign out anyway', style: 'destructive', onPress: () => void leave() },
      ],
    )
  }

  return (
    <Screen title="more" refresh={useRefresh()}>
      <Group>
        <Row title="categories" onPress={() => router.push('/more/categories')} />
        <Row title="recurring transactions" onPress={() => router.push('/more/recurring')} />
      </Group>
      <Changes />
      <View style={styles.section}>
        <Txt size="label" tone="dim" accessibilityRole="header">
          theme
        </Txt>
        <ThemePicker />
      </View>
      <Card heading="budget">
        <LastBackup />
        <DeleteBudget />
      </Card>
      <Card heading="signed in as">
        <Txt>{state.status === 'signedIn' ? (state.session.email ?? 'someone with no email') : ''}</Txt>
        <Button variant="danger" label="sign out" busy={leaving} onPress={() => void signOut()} />
      </Card>
    </Screen>
  )
}

/** When everything was last backed up. */
function LastBackup() {
  const backup = useLastBackup()
  if (!backup) return null
  if (backup.isOld) {
    return (
      <Txt accessibilityRole="alert">
        <Txt size="strong" tone="bad">
          backups have stopped.
        </Txt>{' '}
        the last one was {formatTime(backup.at!)}.
      </Txt>
    )
  }
  return (
    <Txt size="small" tone="dim">
      {backup.at === null ? 'not backed up yet.' : `last backup: ${formatTime(backup.at)}.`}
    </Txt>
  )
}

const CONFIRM_WORD = 'delete'

// No answer isn't a no: the server may have deleted it and the answer got lost on the way back.
const WHY_NOT = {
  unreachable: { title: 'your budget may not be deleted', message: "the server didn't answer, so this phone can't tell. try again once there's a connection: trying again is safe." },
  'signed-out': { title: 'your budget was not deleted', message: 'sign in again first.' },
  broken: { title: 'your budget was not deleted', message: "that didn't work. try again." },
}

/**
 * Starts over with an empty budget, and keeps the login. It asks in iOS' own box, not in a sheet:
 * deleting takes every screen down and puts them back, and a sheet would be left open over them.
 */
function DeleteBudget() {
  const deleteBudget = useDeleteBudget()
  // One id for every try: when only the answer was lost, trying again can't delete what came after.
  const [commandId] = useState(newId)
  const [busy, setBusy] = useState(false)

  async function go(typed: string | undefined) {
    if (typed?.trim().toLowerCase() !== CONFIRM_WORD) return Alert.alert('nothing was deleted', `that wasn't the word "${CONFIRM_WORD}".`)
    setBusy(true)
    try {
      await deleteBudget(commandId)
      // This screen is gone by now, and a new one is on its way.
      showToast('your budget is deleted. this is a new one.')
    } catch (error) {
      setBusy(false)
      const { title, message } = WHY_NOT[error instanceof Trouble ? error.kind : 'broken']
      Alert.alert(title, message)
    }
  }

  const ask = () =>
    Alert.prompt(
      'delete your budget?',
      `this deletes your accounts, categories, transactions, plans and recurring transactions, for good, on every device. you stay signed in, with an empty budget.\n\ntype ${CONFIRM_WORD} to go ahead.`,
      [
        { text: 'keep my budget', style: 'cancel' },
        { text: 'delete my budget', style: 'destructive', onPress: (typed) => void go(typed) },
      ],
      'plain-text',
    )
  return <Button variant="danger" label="delete budget" busy={busy} style={styles.start} onPress={ask} />
}

const styles = StyleSheet.create({
  section: { gap: 8 },
  start: { alignSelf: 'flex-start' },
})
