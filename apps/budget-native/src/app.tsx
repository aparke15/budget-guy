import type { Session } from '@supabase/auth-js'
import { StatusBar } from 'expo-status-bar'
import { useCallback, useEffect, useState } from 'react'
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context'
import type { Ledger } from '@kit/budget-core/data/rows'
import { formatCents } from '@kit/budget-core/money'
import { loadDashboard, type Dashboard } from './dashboard.ts'
import { supabase } from './supabase.ts'
import { useColors, type Colors } from './theme.ts'

/*
 * The Expo test app: sign in with an emailed code against the shared Supabase project, then show
 * what `budget.dashboard()` says. It's here to prove the pieces work on a phone, not to be the app.
 */

export function App() {
  const colors = useColors()
  return (
    <SafeAreaProvider>
      <StatusBar style={colors.scheme === 'dark' ? 'light' : 'dark'} />
      <SafeAreaView style={[styles.fill, { backgroundColor: colors.base }]}>
        <Root colors={colors} />
      </SafeAreaView>
    </SafeAreaProvider>
  )
}

function Root({ colors }: { colors: Colors }) {
  const [session, setSession] = useState<Session | null | undefined>(undefined)

  useEffect(() => {
    if (!supabase) return
    void supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data } = supabase.auth.onAuthStateChange((_event, next) => setSession(next))
    return () => data.subscription.unsubscribe()
  }, [])

  if (!supabase) {
    return (
      <Centered>
        <Text style={[styles.body, { color: colors.ink }]}>
          sign-in isn't set up: copy .env.example to .env.local and start again.
        </Text>
      </Centered>
    )
  }
  if (session === undefined) {
    return (
      <Centered>
        <ActivityIndicator color={colors.dim} />
      </Centered>
    )
  }
  return session ? <DashboardScreen colors={colors} /> : <SignIn colors={colors} />
}

function SignIn({ colors }: { colors: Colors }) {
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  async function sendCode() {
    if (!supabase) return
    setBusy(true)
    setProblem(null)
    const { error } = await supabase.auth.signInWithOtp({ email: email.trim(), options: { shouldCreateUser: true } })
    setBusy(false)
    if (error) setProblem(error.message)
    else setSentTo(email.trim())
  }

  async function checkCode() {
    if (!supabase || !sentTo) return
    setBusy(true)
    setProblem(null)
    const { error } = await supabase.auth.verifyOtp({ email: sentTo, token: code.trim(), type: 'email' })
    setBusy(false)
    if (error) setProblem(error.message)
  }

  const input = [styles.input, { color: colors.ink, borderColor: colors.line, backgroundColor: colors.panel }]
  return (
    <KeyboardAvoidingView behavior="padding" style={[styles.fill, styles.signIn]}>
      <Text style={[styles.title, { color: colors.ink }]}>budget guy</Text>
      {sentTo === null ? (
        <>
          <Text style={[styles.body, { color: colors.dim }]}>sign in with a code sent to your email.</Text>
          <TextInput
            style={input}
            value={email}
            onChangeText={setEmail}
            placeholder="email"
            placeholderTextColor={colors.faint}
            autoCapitalize="none"
            autoComplete="email"
            keyboardType="email-address"
            textContentType="emailAddress"
            returnKeyType="send"
            onSubmitEditing={sendCode}
          />
          <Button colors={colors} label="send code" busy={busy} disabled={!email.includes('@')} onPress={sendCode} />
        </>
      ) : (
        <>
          <Text style={[styles.body, { color: colors.dim }]}>type the code sent to {sentTo}.</Text>
          <TextInput
            style={input}
            value={code}
            onChangeText={setCode}
            placeholder="code"
            placeholderTextColor={colors.faint}
            keyboardType="number-pad"
            textContentType="oneTimeCode"
            autoComplete="one-time-code"
            autoFocus
            returnKeyType="done"
            onSubmitEditing={checkCode}
          />
          <Button colors={colors} label="sign in" busy={busy} disabled={code.trim().length < 6} onPress={checkCode} />
          <Pressable onPress={() => setSentTo(null)} accessibilityRole="button">
            <Text style={[styles.link, { color: colors.dim }]}>use another email</Text>
          </Pressable>
        </>
      )}
      {problem && (
        <Text style={[styles.body, { color: colors.bad }]} accessibilityLiveRegion="polite">
          {problem}
        </Text>
      )}
    </KeyboardAvoidingView>
  )
}

function DashboardScreen({ colors }: { colors: Colors }) {
  const [read, setRead] = useState<{ ledger: Ledger; dashboard: Dashboard } | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)

  const load = useCallback(
    () =>
      supabase
        ? loadDashboard(supabase).then(
            (next) => {
              setRead(next)
              setProblem(null)
            },
            (error: unknown) => setProblem(error instanceof Error ? error.message : String(error)),
          )
        : Promise.resolve(),
    [],
  )

  async function refresh() {
    setRefreshing(true)
    await load()
    setRefreshing(false)
  }

  useEffect(() => {
    void load()
  }, [load])

  const money = (cents: number) => formatCents(cents, read?.ledger.currency ?? 'USD')
  const names = new Map(read?.dashboard.accounts.map((account) => [account.id, account.name]))

  return (
    <ScrollView
      contentContainerStyle={styles.page}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.dim} />}
    >
      <Text style={[styles.title, { color: colors.ink }]}>dashboard</Text>
      {problem && <Text style={[styles.body, { color: colors.bad }]}>{problem}</Text>}
      {!read && !problem && <ActivityIndicator color={colors.dim} />}
      {read && (
        <>
          <Section colors={colors} title="net worth">
            <Row colors={colors} label="now" value={money(read.dashboard.totals.now.net_cents)} />
            <Row colors={colors} label={`by ${read.dashboard.totals.through}`} value={money(read.dashboard.totals.projected.net_cents)} />
          </Section>

          <Section colors={colors} title="accounts">
            {read.dashboard.accounts.length === 0 && <Text style={[styles.body, { color: colors.dim }]}>no accounts yet.</Text>}
            {read.dashboard.accounts.map((account) => (
              <Row
                key={account.id}
                colors={colors}
                label={account.name}
                detail={`low ${money(account.low_cents)} on ${account.low_date}${account.overdue_count ? ` · ${account.overdue_count} overdue` : ''}`}
                value={money(account.current_cents)}
              />
            ))}
          </Section>

          <Section colors={colors} title="next 14 days">
            {read.dashboard.coming_up.next.length === 0 && <Text style={[styles.body, { color: colors.dim }]}>nothing coming up.</Text>}
            {read.dashboard.coming_up.next.map((item, index) => (
              <Row
                key={`${item.date}-${item.name}-${index}`}
                colors={colors}
                label={item.name}
                detail={`${item.date} · ${names.get(item.account_id) ?? ''}${item.pending ? ' · scheduled' : ''}`}
                value={formatCents(item.amount_cents, read.ledger.currency, { plus: true })}
              />
            ))}
          </Section>
        </>
      )}
      <Button colors={colors} label="sign out" onPress={() => void supabase?.auth.signOut()} />
    </ScrollView>
  )
}

function Section({ colors, title, children }: { colors: Colors; title: string; children: React.ReactNode }) {
  return (
    <View style={[styles.section, { backgroundColor: colors.panel, borderColor: colors.line }]}>
      <Text style={[styles.heading, { color: colors.dim }]} accessibilityRole="header">
        {title}
      </Text>
      {children}
    </View>
  )
}

function Row({ colors, label, detail, value }: { colors: Colors; label: string; detail?: string; value: string }) {
  return (
    <View style={styles.row}>
      <View style={styles.fill}>
        <Text style={[styles.body, { color: colors.ink }]}>{label}</Text>
        {detail && <Text style={[styles.small, { color: colors.faint }]}>{detail}</Text>}
      </View>
      <Text style={[styles.amount, { color: colors.ink }]}>{value}</Text>
    </View>
  )
}

function Button({
  colors,
  label,
  onPress,
  busy = false,
  disabled = false,
}: {
  colors: Colors
  label: string
  onPress: () => void
  busy?: boolean
  disabled?: boolean
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={busy || disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled: busy || disabled, busy }}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: pressed ? colors['ink-pressed'] : colors.ink, opacity: disabled ? 0.5 : 1 },
      ]}
    >
      {busy ? <ActivityIndicator color={colors['on-ink']} /> : <Text style={[styles.buttonText, { color: colors['on-ink'] }]}>{label}</Text>}
    </Pressable>
  )
}

function Centered({ children }: { children: React.ReactNode }) {
  return <View style={[styles.fill, styles.centered]}>{children}</View>
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  centered: { alignItems: 'center', justifyContent: 'center', padding: 24 },
  signIn: { justifyContent: 'center', padding: 24, gap: 16 },
  page: { padding: 16, gap: 16 },
  title: { fontSize: 28, fontWeight: '700' },
  heading: { fontSize: 13, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.5 },
  body: { fontSize: 16 },
  small: { fontSize: 13, marginTop: 2 },
  link: { fontSize: 15, textAlign: 'center', padding: 8 },
  amount: { fontSize: 16, fontVariant: ['tabular-nums'] },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 17 },
  button: { borderRadius: 12, paddingVertical: 14, alignItems: 'center', minHeight: 48, justifyContent: 'center' },
  buttonText: { fontSize: 17, fontWeight: '600' },
  section: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 14, padding: 14, gap: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
})
