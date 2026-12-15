import { useEffect, useRef } from 'react'

/*
 * Cloudflare Turnstile: the check Supabase asks for before it emails a code, so the sign-in form
 * can't be scripted into sending email to strangers. It is only shown when the build has a site
 * key, and Supabase's CAPTCHA setting must hold the secret that goes with it.
 */

interface TurnstileApi {
  render(
    el: HTMLElement,
    options: {
      sitekey: string
      theme: 'light' | 'dark'
      size: 'flexible'
      action: string
      callback: (token: string) => void
      'expired-callback': () => void
      'timeout-callback': () => void
      'error-callback': () => boolean
    },
  ): string
  reset(id: string): void
  remove(id: string): void
}

declare global {
  interface Window {
    turnstile?: TurnstileApi
  }
}

const SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
let loading: Promise<TurnstileApi> | undefined

function load(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile)
  loading ??= new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement('script')
    const fail = () => {
      loading = undefined
      script.remove()
      reject(new Error("the check didn't load"))
    }
    script.src = SCRIPT
    script.async = true
    script.onload = () => (window.turnstile ? resolve(window.turnstile) : fail())
    script.onerror = fail
    document.head.appendChild(script)
  })
  return loading
}

/**
 * Calls `onToken` with a fresh token, or with nothing when there isn't one: it ran out, or the
 * check couldn't run. A token works once, so add one to `resetKey` after using it.
 */
export function Turnstile({
  siteKey,
  scheme,
  resetKey,
  onToken,
  onUnavailable,
}: {
  siteKey: string
  scheme: 'light' | 'dark'
  resetKey: number
  onToken: (token: string | undefined) => void
  /** The check couldn't load or run. */
  onUnavailable: () => void
}) {
  const slot = useRef<HTMLDivElement>(null)
  const widget = useRef<{ api: TurnstileApi; id: string } | undefined>(undefined)
  const handlers = useRef({ onToken, onUnavailable })
  useEffect(() => {
    handlers.current = { onToken, onUnavailable }
  })

  useEffect(() => {
    let gone = false
    void load()
      .then((api) => {
        if (gone || !slot.current) return
        const id = api.render(slot.current, {
          sitekey: siteKey,
          theme: scheme,
          size: 'flexible',
          action: 'sign-in',
          callback: (token) => handlers.current.onToken(token),
          'expired-callback': () => handlers.current.onToken(undefined),
          'timeout-callback': () => handlers.current.onToken(undefined),
          'error-callback': () => {
            handlers.current.onToken(undefined)
            handlers.current.onUnavailable()
            // Handled here, so Turnstile doesn't also log it.
            return true
          },
        })
        widget.current = { api, id }
      })
      .catch(() => {
        if (!gone) handlers.current.onUnavailable()
      })
    return () => {
      gone = true
      widget.current?.api.remove(widget.current.id)
      widget.current = undefined
    }
  }, [siteKey, scheme])

  useEffect(() => {
    if (resetKey === 0 || !widget.current) return
    handlers.current.onToken(undefined)
    widget.current.api.reset(widget.current.id)
  }, [resetKey])

  // Tall enough for the widget from the start, so nothing below it jumps when it arrives.
  return <div ref={slot} className="min-h-[65px] w-full" />
}
