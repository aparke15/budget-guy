import { Button, Field, Sheet } from '@kit/ui'
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import type { Auth, Held } from '@kit/auth-core'
import { popUpCanWork } from './google-support.ts'
import { GoogleButton, GoogleLogo } from './google.tsx'
import type { Result } from '@kit/auth-core'
import { Turnstile } from './turnstile.tsx'

export interface SignInOptions {
  /** The app's name, as its heading. */
  appName: string
  /** Whether the app's theme is light or dark right now, for Google's button and the check. */
  scheme: 'light' | 'dark'
  /** Google's OAuth client id for this site. Unset: no Google sign-in. */
  googleClientId?: string | undefined
  /** Turnstile's site key. Unset: no check before a code is emailed. */
  turnstileSiteKey?: string | undefined
  /** Where the privacy policy is. */
  privacyHref?: string | undefined
}

const looksLikeEmail = (text: string) => /^\S+@\S+\.\S+$/.test(text.trim())
const changes = (count: number) => (count === 1 ? '1 change' : `${count} changes`)

/** The whole app while nobody is signed in. Signing in and making an account are the same step. */
export function SignInScreen({
  auth,
  notice,
  held,
  appName,
  scheme,
  googleClientId,
  turnstileSiteKey,
  privacyHref,
}: SignInOptions & { auth: Auth; notice?: string | undefined; held?: Held | undefined }) {
  const [email, setEmail] = useState(held?.email ?? '')
  const [code, setCode] = useState('')
  const [sentTo, setSentTo] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<{ at: 'email' | 'code' | 'google'; message: string }>()
  const [status, setStatus] = useState('')

  const [captcha, setCaptcha] = useState<string>()
  const [captchaUses, setCaptchaUses] = useState(0)
  const [captchaDown, setCaptchaDown] = useState(false)
  const waitingForCaptcha = turnstileSiteKey !== undefined && !captcha

  // Google's button where its pop-up can work and its script loads, and its sign-in page otherwise.
  const [buttonDown, setButtonDown] = useState(() => !popUpCanWork())
  const showButton = googleClientId !== undefined && !buttonDown

  const emailInput = useRef<HTMLInputElement>(null)
  const codeInput = useRef<HTMLInputElement>(null)
  // Follows the step: to the code once it's sent, and back to the email to change it.
  const step = sentTo ? 'code' : 'email'
  const shownStep = useRef(step)
  useEffect(() => {
    if (shownStep.current === step) return
    shownStep.current = step
    ;(step === 'code' ? codeInput : emailInput).current?.focus()
  }, [step])

  async function go(at: 'email' | 'code' | 'google', work: Promise<Result>): Promise<boolean> {
    setBusy(true)
    setProblem(undefined)
    setStatus('')
    const result = await work
    setBusy(false)
    if (!result.ok) setProblem({ at, message: result.message })
    return result.ok
  }

  async function sendCode() {
    const to = email.trim()
    const token = captcha
    // A token works once. The next one is for sending the code again.
    if (turnstileSiteKey) setCaptchaUses((n) => n + 1)
    if (!(await go(sentTo ? 'code' : 'email', auth.sendCode(to, token)))) return
    setSentTo(to)
    setCode('')
    setStatus(`a code is on its way to ${to}.`)
  }

  const submitEmail = (event: FormEvent) => {
    event.preventDefault()
    if (!looksLikeEmail(email)) return setProblem({ at: 'email', message: "that email address doesn't look right." })
    void sendCode()
  }

  const submitCode = (event: FormEvent) => {
    event.preventDefault()
    if (!sentTo) return
    if (code.length < 6) return setProblem({ at: 'code', message: 'the code is at least 6 digits.' })
    void go('code', auth.verifyCode(sentTo, code))
  }

  const problemAt = (at: 'email' | 'code' | 'google') => (problem?.at === at ? problem.message : undefined)

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 px-4 pt-[max(env(safe-area-inset-top),2rem)] pb-[max(env(safe-area-inset-bottom),2rem)]">
      <title>{`sign in · ${appName}`}</title>
      <div className="flex flex-col gap-1">
        <h1 className="text-4xl font-bold">{appName}</h1>
        <p className="text-dim">sign in or make an account. there's no password.</p>
      </div>

      {notice && <Notice>{notice}</Notice>}
      {held && <HeldChanges auth={auth} held={held} />}

      {googleClientId !== undefined && !sentTo && (
        <>
          {showButton ? (
            <>
              <GoogleButton
                clientId={googleClientId}
                scheme={scheme}
                onCredential={(token, nonce) => void go('google', auth.signInWithGoogleToken(token, nonce))}
                onUnavailable={() => setButtonDown(true)}
              />
              <button
                type="button"
                disabled={busy}
                onClick={() => void go('google', auth.signInWithGoogleRedirect())}
                className="-mt-2 min-h-11 self-center rounded-lg px-2 text-sm text-dim underline underline-offset-4 disabled:opacity-40"
              >
                button not working? use google's sign-in page
              </button>
            </>
          ) : (
            <Button
              size="lg"
              disabled={busy}
              onClick={() => void go('google', auth.signInWithGoogleRedirect())}
              className="flex items-center justify-center gap-3"
            >
              <GoogleLogo />
              continue with Google
            </Button>
          )}
          {problemAt('google') && <Notice>{problemAt('google')}</Notice>}
          <p className="flex items-center gap-3 text-sm text-dim">
            <span className="h-px flex-1 bg-line" aria-hidden="true" />
            or get a code by email
            <span className="h-px flex-1 bg-line" aria-hidden="true" />
          </p>
        </>
      )}

      {!sentTo ? (
        <form onSubmit={submitEmail} noValidate className="flex flex-col gap-4">
          <Field label="email" error={problemAt('email')}>
            {(control) => (
              <input
                {...control}
                ref={emailInput}
                type="email"
                name="email"
                inputMode="email"
                autoComplete="email"
                autoCapitalize="none"
                spellCheck={false}
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            )}
          </Field>
          <Button type="submit" variant="primary" size="lg" disabled={busy || waitingForCaptcha}>
            email me a code
          </Button>
        </form>
      ) : (
        <form onSubmit={submitCode} noValidate className="flex flex-col gap-4">
          <p className="text-dim">
            we sent a code to <span className="font-semibold break-all text-ink">{sentTo}</span>. it can take a minute,
            and it may be in spam.
          </p>
          <Field label="code from the email" error={problemAt('code')}>
            {(control) => (
              <input
                {...control}
                ref={codeInput}
                className={`${control.className} text-center text-2xl tracking-[0.3em]`}
                type="text"
                name="code"
                inputMode="numeric"
                pattern="[0-9]*"
                autoComplete="one-time-code"
                maxLength={10}
                required
                value={code}
                onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 10))}
              />
            )}
          </Field>
          <Button type="submit" variant="primary" size="lg" disabled={busy}>
            sign in
          </Button>
          <div className="flex gap-2">
            <Button variant="ghost" className="flex-1" disabled={busy || waitingForCaptcha} onClick={() => void sendCode()}>
              send a new code
            </Button>
            <Button
              variant="ghost"
              className="flex-1"
              disabled={busy}
              onClick={() => {
                setSentTo(undefined)
                setProblem(undefined)
                setStatus('')
              }}
            >
              change email
            </Button>
          </div>
        </form>
      )}

      {turnstileSiteKey !== undefined && (
        <div className="flex flex-col gap-1">
          <Turnstile
            siteKey={turnstileSiteKey}
            scheme={scheme}
            resetKey={captchaUses}
            onToken={(token) => {
              setCaptcha(token)
              if (token) setCaptchaDown(false)
            }}
            onUnavailable={() => setCaptchaDown(true)}
          />
          {captchaDown && (
            <Notice>
              the check that you're a person couldn't run, and a code can't be sent without it. check your connection,
              allow challenges.cloudflare.com if something blocks it, then reload.
            </Notice>
          )}
        </div>
      )}

      {/* Always on the page: screen readers only announce changes inside a region they already know. */}
      <p role="status" className="min-h-5 text-center text-sm text-dim">
        {busy ? 'working…' : status}
      </p>

      {privacyHref && (
        <p className="text-center text-sm text-dim">
          <a href={privacyHref} className="inline-flex min-h-11 items-center underline underline-offset-4">
            privacy policy
          </a>
        </p>
      )}
    </main>
  )
}

function Notice({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="rounded-xl border border-bad-line bg-raised px-3 py-2 text-sm text-bad">
      {children}
    </p>
  )
}

/** Changes the last person here made that never reached the server. They wait for that person. */
function HeldChanges({ auth, held }: { auth: Auth; held: Held }) {
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string>()
  const who = held.email ?? 'the same account'
  const one = held.count === 1
  // When they couldn't be counted, there may be some: it's said, and nothing is cleared unasked.
  const what = held.count === null ? 'anything unsaved' : changes(held.count)
  const it = held.count === null || one ? 'it' : 'them'

  async function discard() {
    setBusy(true)
    const result = await auth.discardHeld()
    setBusy(false)
    if (result.ok) setAsking(false)
    else setProblem(result.message)
  }

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-line bg-raised p-3 text-sm">
      {held.count === null ? (
        <p>
          you were signed out, and this device couldn&apos;t check whether everything you entered has been saved. sign
          in as <span className="font-semibold break-all">{who}</span> to keep anything that hasn&apos;t. signing in as
          anyone else discards it.
        </p>
      ) : (
        <p>
          you were signed out with {changes(held.count)} on this device that {one ? "hasn't" : "haven't"} been saved yet.
          sign in as <span className="font-semibold break-all">{who}</span> to keep {it}. signing in as anyone else
          discards {it}.
        </p>
      )}
      <Button size="sm" variant="danger" className="self-start" onClick={() => setAsking(true)}>
        {held.count === null ? 'discard anything unsaved' : `discard ${it}`}
      </Button>
      {asking && (
        <Sheet title={`discard ${what}?`} onClose={() => setAsking(false)}>
          <div className="flex flex-col gap-4">
            <p className="text-dim">
              {held.count === null ? 'anything made on this device that never reached the server goes.' : `${one ? 'it was' : 'they were'} made on this device and never reached the server.`}{' '}
              this can&apos;t be undone.
            </p>
            {problem && <Notice>{problem}</Notice>}
            <Button variant="danger" disabled={busy} onClick={() => void discard()}>
              discard {what}
            </Button>
            <Button data-autofocus disabled={busy} onClick={() => setAsking(false)}>
              keep {it}
            </Button>
          </div>
        </Sheet>
      )}
    </div>
  )
}
