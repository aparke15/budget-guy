import { useEffect, useRef, useState } from 'react'
import { makeNonce } from './google-support.ts'

/*
 * Google's own "Sign in with Google" button (Google Identity Services). Google signs the person in
 * to this site, so its screen names this site and not the Supabase project, and hands back an ID
 * token that Supabase checks.
 *
 * Each page makes a random nonce. Google puts its SHA-256 in the token, Supabase gets the raw
 * value and checks that they match, so a token lifted from somewhere else is no use here.
 */

interface GoogleId {
  initialize(config: {
    client_id: string
    nonce: string
    callback: (response: { credential: string }) => void
    ux_mode: 'popup'
    auto_select: boolean
  }): void
  renderButton(
    el: HTMLElement,
    options: { type: 'standard'; theme: string; size: 'large'; text: 'continue_with'; shape: 'pill'; width: number },
  ): void
}

declare global {
  interface Window {
    google?: { accounts?: { id?: GoogleId } }
  }
}

const SCRIPT = 'https://accounts.google.com/gsi/client'
/** A script that is blocked without an error would otherwise leave "loading" up for good. */
const LOAD_TIMEOUT_MS = 8000
let loading: Promise<GoogleId> | undefined

function load(): Promise<GoogleId> {
  const ready = window.google?.accounts?.id
  if (ready) return Promise.resolve(ready)
  loading ??= new Promise<GoogleId>((resolve, reject) => {
    const script = document.createElement('script')
    const fail = () => {
      loading = undefined
      script.remove()
      reject(new Error("google's sign-in didn't load"))
    }
    const timer = setTimeout(fail, LOAD_TIMEOUT_MS)
    script.src = SCRIPT
    script.async = true
    script.onload = () => {
      clearTimeout(timer)
      const id = window.google?.accounts?.id
      if (id) resolve(id)
      else fail()
    }
    script.onerror = () => {
      clearTimeout(timer)
      fail()
    }
    document.head.appendChild(script)
  })
  return loading
}

interface Prepared {
  google: GoogleId
  nonce: { raw: string; hashed: string }
}

// Google asks for `initialize` to be called once a page, so it is, and every button drawn after
// that shares the nonce made then. The token goes to whichever button is on the page.
const preparedFor = new WeakMap<GoogleId, Promise<Prepared>>()
let deliver: (idToken: string) => void = () => undefined

async function prepare(clientId: string): Promise<Prepared> {
  const google = await load()
  let prepared = preparedFor.get(google)
  if (!prepared) {
    prepared = makeNonce().then((nonce) => {
      google.initialize({
        client_id: clientId,
        nonce: nonce.hashed,
        callback: (response) => deliver(response.credential),
        ux_mode: 'popup',
        auto_select: false,
      })
      return { google, nonce }
    })
    preparedFor.set(google, prepared)
  }
  return prepared
}

// Google draws the button at a width in pixels, between these.
const MIN_WIDTH = 200
const MAX_WIDTH = 400

export function GoogleButton({
  clientId,
  scheme,
  onCredential,
  onUnavailable,
}: {
  clientId: string
  /** Whether the page around the button is light or dark. */
  scheme: 'light' | 'dark'
  onCredential: (idToken: string, rawNonce: string) => void
  /** Google's script didn't load, so the button can't be shown. */
  onUnavailable: () => void
}) {
  const slot = useRef<HTMLDivElement>(null)
  const [ready, setReady] = useState(false)
  const handlers = useRef({ onCredential, onUnavailable })
  useEffect(() => {
    handlers.current = { onCredential, onUnavailable }
  })

  useEffect(() => {
    let gone = false
    void (async () => {
      try {
        const { google, nonce } = await prepare(clientId)
        const el = slot.current
        if (gone || !el) return
        deliver = (idToken) => handlers.current.onCredential(idToken, nonce.raw)
        el.replaceChildren()
        google.renderButton(el, {
          type: 'standard',
          theme: scheme === 'dark' ? 'filled_black' : 'outline',
          size: 'large',
          text: 'continue_with',
          shape: 'pill',
          width: Math.round(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, el.clientWidth || MIN_WIDTH))),
        })
        setReady(true)
      } catch {
        if (!gone) handlers.current.onUnavailable()
      }
    })()
    return () => {
      gone = true
    }
  }, [clientId, scheme])

  return (
    <div className="flex min-h-12 flex-col items-center justify-center">
      {/* Google draws into this. React never puts anything in it. */}
      <div ref={slot} className="flex w-full justify-center" />
      {!ready && <p className="text-sm text-dim">loading google's button…</p>}
    </div>
  )
}

/** Google's "G", as its sign-in branding asks for, on the button that goes to its sign-in page. */
export function GoogleLogo() {
  return (
    <svg viewBox="0 0 48 48" className="size-5" aria-hidden="true">
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  )
}
