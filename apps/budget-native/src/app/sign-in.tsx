import { BAD_EMAIL, looksLikeEmail } from '@kit/auth-core'
import { Button, Field, Input, Txt, useTheme } from '@kit/ui-native'
import { useState, useSyncExternalStore } from 'react'
import { Alert, KeyboardAvoidingView, ScrollView, StyleSheet, View } from 'react-native'
import { APP_NAME } from '../name.ts'
import { auth } from '../supabase.ts'

/** Signing in with a code from an email. The root only shows this when there is a project to sign in to. */
export default function SignIn() {
  const { colors } = useTheme()
  const state = useSyncExternalStore(auth!.subscribe, auth!.getState)
  // Changes held for someone wait for that person, so the form starts with them.
  const [email, setEmail] = useState(() => (state.status === 'signedOut' ? (state.held?.email ?? '') : ''))
  const [code, setCode] = useState('')
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  async function run(step: () => Promise<{ ok: true } | { ok: false; message: string }>, then: () => void = () => undefined) {
    if (busy) return
    setBusy(true)
    setProblem(null)
    const result = await step()
    setBusy(false)
    if (result.ok) then()
    else setProblem(result.message)
  }

  const sendCode = () => {
    // A slip, or a simulator that dropped what was typed, is said here and never sent.
    if (!looksLikeEmail(email)) return setProblem(BAD_EMAIL)
    return run(
      () => auth!.sendCode(email),
      () => {
        setSentTo(email.trim())
        setCode('')
      },
    )
  }
  const verify = () => run(() => auth!.verifyCode(sentTo ?? '', code))
  const held = state.status === 'signedOut' ? state.held : undefined
  // When they couldn't be counted, there may be some: it's said, and nothing is cleared unasked.
  const isUnknown = held?.count === null
  const one = held?.count === 1
  const it = isUnknown || one ? 'it' : 'them'
  const heldChanges = isUnknown ? 'anything unsaved' : one ? '1 change' : `${held?.count} changes`
  const discard = () =>
    Alert.alert(
      `discard ${heldChanges}?`,
      `${isUnknown ? 'anything made on this phone that never reached the server goes.' : `${one ? 'it was' : 'they were'} made on this phone and never reached the server.`} this can't be undone.`,
      [
        { text: 'keep', style: 'cancel' },
        { text: 'discard', style: 'destructive', onPress: () => void run(() => auth!.discardHeld()) },
      ],
    )
  const notice = state.status === 'signedOut' ? state.notice : undefined

  return (
    <KeyboardAvoidingView behavior="padding" style={[styles.fill, { backgroundColor: colors.base }]}>
      <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
        <Txt size="title" accessibilityRole="header">
          {APP_NAME}
        </Txt>

        {held && (
          <View style={[styles.box, { borderColor: colors.line, backgroundColor: colors.panel }]}>
            {isUnknown ? (
              <Txt>
                you were signed out, and this phone couldn&apos;t say whether everything has reached the server. sign in as{' '}
                <Txt size="strong">{held.email ?? 'the same account'}</Txt> to keep anything that hasn&apos;t. signing in as anyone else discards it.
              </Txt>
            ) : (
              <Txt>
                you were signed out with {heldChanges} on this phone that {one ? "hasn't" : "haven't"} been saved yet. sign in as{' '}
                <Txt size="strong">{held.email ?? 'the same account'}</Txt> to keep {it}. signing in as anyone else discards {it}.
              </Txt>
            )}
            <Button variant="danger" size="sm" label={isUnknown ? 'discard anything unsaved' : `discard ${it}`} disabled={busy} onPress={discard} />
          </View>
        )}
        {notice && !held && <Txt tone="dim">{notice}</Txt>}

        {sentTo === null ? (
          <>
            <Field label="email" error={problem ?? undefined} hint="we'll email you a code to sign in with.">
              <Input
                accessibilityLabel="email"
                invalid={problem !== null}
                value={email}
                onChangeText={setEmail}
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="email"
                keyboardType="email-address"
                textContentType="emailAddress"
                returnKeyType="send"
                onSubmitEditing={() => void sendCode()}
              />
            </Field>
            <Button variant="primary" label="email me a code" busy={busy} disabled={email.trim() === ''} onPress={() => void sendCode()} />
          </>
        ) : (
          <>
            <Field label="code" error={problem ?? undefined} hint={`from the email sent to ${sentTo}.`}>
              <Input
                accessibilityLabel="code"
                invalid={problem !== null}
                value={code}
                onChangeText={setCode}
                autoFocus
                keyboardType="number-pad"
                // iOS offers the code from the email above the keyboard.
                textContentType="oneTimeCode"
                autoComplete="one-time-code"
                onSubmitEditing={() => void verify()}
              />
            </Field>
            <Button variant="primary" label="sign in" busy={busy} disabled={code.trim() === ''} onPress={() => void verify()} />
            <Button
              variant="ghost"
              label="use a different email"
              disabled={busy}
              onPress={() => {
                setSentTo(null)
                setProblem(null)
              }}
            />
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  page: { flexGrow: 1, justifyContent: 'center', padding: 24, gap: 16 },
  box: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 14, padding: 14, gap: 12 },
})
