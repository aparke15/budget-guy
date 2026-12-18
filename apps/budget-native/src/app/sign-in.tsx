import { Button, Field, Input, Txt, useTheme } from '@kit/ui-native'
import { useState, useSyncExternalStore } from 'react'
import { KeyboardAvoidingView, ScrollView, StyleSheet, View } from 'react-native'
import { APP_NAME } from '../name.ts'
import { auth } from '../supabase.ts'

/** Signing in with a code from an email. The root only shows this when there is a project to sign in to. */
export default function SignIn() {
  const { colors } = useTheme()
  const state = useSyncExternalStore(auth!.subscribe, auth!.getState)
  const [email, setEmail] = useState('')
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

  const sendCode = () =>
    run(
      () => auth!.sendCode(email),
      () => {
        setSentTo(email.trim())
        setCode('')
      },
    )
  const verify = () => run(() => auth!.verifyCode(sentTo ?? '', code))
  const held = state.status === 'signedOut' ? state.held : undefined
  const notice = state.status === 'signedOut' ? state.notice : undefined

  return (
    <KeyboardAvoidingView behavior="padding" style={[styles.fill, { backgroundColor: colors.base }]}>
      <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
        <Txt size="title" accessibilityRole="header">
          {APP_NAME}
        </Txt>

        {held && (
          <View style={[styles.box, { borderColor: colors.line, backgroundColor: colors.panel }]}>
            <Txt>
              {held.count === 1 ? '1 change' : `${held.count} changes`} from {held.email ?? 'the last person signed in'} never reached the server. sign
              in as them to send {held.count === 1 ? 'it' : 'them'}.
            </Txt>
            <Button variant="danger" size="sm" label={held.count === 1 ? 'give it up' : 'give them up'} disabled={busy} onPress={() => void run(() => auth!.discardHeld())} />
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
