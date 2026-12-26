import { LOGIN_NAME } from '@kit/auth-core'
import { useDeleteBudget, useLastBackup } from '@kit/budget-core/data/hooks'
import { newId } from '@kit/budget-core/data/ids'
import { Trouble } from '@kit/budget-core/data/server'
import { formatTime } from '@kit/budget-core/dates'
import { Button, Card, Group, Row, Screen, showToast, Txt, useTheme } from '@kit/ui-native'
import { useRouter } from 'expo-router'
import { useState, useSyncExternalStore } from 'react'
import { Alert, StyleSheet, View } from 'react-native'
import { askToDelete } from '../../../../ask-to-delete.ts'
import { Changes } from '../../../../changes.tsx'
import { auth } from '../../../../supabase.ts'
import { ThemePicker } from '../../../../theme-picker.tsx'
import { useRefresh } from '../../../../use-refresh.ts'

const changes = (count: number) => (count === 1 ? '1 change' : `${count} changes`)

/** Everything that isn't a tab of its own: categories, recurring transactions, the theme, the budget and who is signed in. */
export default function More() {
  const state = useSyncExternalStore(auth!.subscribe, auth!.getState)
  // One at a time: signing out and deleting the login both end with this screen gone.
  const [leaving, setLeaving] = useState<'signOut' | 'delete'>()
  const router = useRouter()
  const { colors } = useTheme()

  async function leave() {
    setLeaving('signOut')
    const result = await auth!.signOut()
    // Signed out, this screen is gone. It's only still here if that didn't work.
    if (!result.ok) {
      setLeaving(undefined)
      showToast(result.message)
    }
  }

  async function deleteLogin() {
    setLeaving('delete')
    const result = await auth!.deleteAccount()
    // Deleted, the sign-in screen says so.
    if (result.ok) return
    setLeaving(undefined)
    // No answer isn't a no: the server may have deleted it and the answer got lost on the way back.
    Alert.alert(
      `your ${LOGIN_NAME} may not be deleted`,
      "the server didn't say that it was, so this phone can't tell. check your connection and try again: trying again is safe.",
    )
  }

  // It asks what the web app asks (packages/auth/src/account.tsx).
  const askToDeleteLogin = () =>
    askToDelete({
      title: `delete your ${LOGIN_NAME}?`,
      message: `this deletes your ${LOGIN_NAME} and everything kept under it, for good: everything in this app, and everything in any other app you sign in to the same way. it can't be undone.`,
      keep: `keep my ${LOGIN_NAME}`,
      confirm: 'delete everything',
      onConfirm: () => void deleteLogin(),
    })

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
        <Button variant="danger" label="sign out" busy={leaving === 'signOut'} disabled={leaving === 'delete'} onPress={() => void signOut()} />
      </Card>
      {/* Last and set apart, because it's the one thing here that takes everything with it. */}
      <Card heading="danger zone" style={{ borderWidth: 1, borderColor: colors['bad-line'] }}>
        <View style={styles.about}>
          <Txt size="strong">delete your {LOGIN_NAME}</Txt>
          <Txt size="small" tone="dim">
            this deletes your sign-in and everything kept under it, in this app and any other you sign in to the same way. it can&apos;t be undone.
          </Txt>
        </View>
        <Button variant="danger" label={`delete ${LOGIN_NAME}`} busy={leaving === 'delete'} disabled={leaving === 'signOut'} style={styles.start} onPress={askToDeleteLogin} />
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

  async function go() {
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
    askToDelete({
      title: 'delete your budget?',
      message:
        'this deletes your accounts, categories, transactions, plans and recurring transactions, for good, on every device. you stay signed in, with an empty budget.',
      keep: 'keep my budget',
      confirm: 'delete my budget',
      onConfirm: () => void go(),
    })
  return <Button variant="danger" label="delete budget" busy={busy} style={styles.start} onPress={ask} />
}

const styles = StyleSheet.create({
  section: { gap: 8 },
  about: { gap: 4 },
  start: { alignSelf: 'flex-start' },
})
