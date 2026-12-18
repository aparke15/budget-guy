import { useChanges } from '@kit/budget-core/data/hooks'
import { Button, Card, Screen, showToast, Txt } from '@kit/ui-native'
import { useState, useSyncExternalStore } from 'react'
import { Alert } from 'react-native'
import { useRefresh } from '../../../use-refresh.ts'
import { auth } from '../../../supabase.ts'

const changes = (count: number) => (count === 1 ? '1 change' : `${count} changes`)

/** Who is signed in, what hasn't reached the server, and the way out. Settings come later. */
export default function More() {
  const state = useSyncExternalStore(auth!.subscribe, auth!.getState)
  const { waiting, setAside, trouble } = useChanges()
  const [leaving, setLeaving] = useState(false)
  const refused = setAside.reduce((count, { entries }) => count + entries.length, 0)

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
      <Card heading="on this phone">
        <Txt>
          {waiting.length === 0 && refused === 0
            ? 'everything has reached the server.'
            : [waiting.length > 0 && `${changes(waiting.length)} waiting to be sent`, refused > 0 && `${changes(refused)} the server refused`]
                .filter(Boolean)
                .join(', ') + '.'}
        </Txt>
        {trouble !== null && waiting.length > 0 && (
          <Txt tone="dim">{trouble === 'unreachable' ? "they'll go when the server can be reached." : "the server isn't taking them right now."}</Txt>
        )}
      </Card>
      <Card heading="signed in as">
        <Txt>{state.status === 'signedIn' ? (state.session.email ?? 'someone with no email') : ''}</Txt>
        <Button variant="danger" label="sign out" busy={leaving} onPress={() => void signOut()} />
      </Card>
    </Screen>
  )
}
