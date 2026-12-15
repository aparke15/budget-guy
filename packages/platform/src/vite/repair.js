/*
 * When the app's code can't load (a broken saved copy), the page would stay blank, and the only way
 * out would be deleting the app and everything it keeps on the device. This offers to fetch the app
 * again instead. It only removes the saved copy of the app: data and sign-in stay.
 *
 * Plain JavaScript, loaded on its own before everything else, so it works when the rest doesn't.
 * %APP% is the app's name.
 */
;(function () {
  var showing = false

  function offer(message, canDismiss) {
    if (showing) return
    showing = true
    var box = document.createElement('div')
    box.setAttribute('role', 'alertdialog')
    box.setAttribute('aria-modal', 'true')
    box.setAttribute('aria-label', 'repair')
    box.setAttribute('aria-describedby', 'kit-repair-message')
    box.style.cssText =
      'position:fixed;inset:0;z-index:2147483647;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;padding:24px;text-align:center;font:17px system-ui,sans-serif;background:#000;color:#fff'
    var text = document.createElement('p')
    text.id = 'kit-repair-message'
    text.textContent = message
    var start = button('repair', '#fff', '#000', repairNow)
    box.append(text, start)
    if (canDismiss) {
      box.append(
        button('not now', '#000', '#fff', function () {
          showing = false
          box.remove()
        }),
      )
    }
    document.body.append(box)
    // It covers the page, so the keyboard has to move to it.
    start.focus()

    function repairNow() {
      this.disabled = true
      repair().catch(() => {
        this.disabled = false
        text.textContent =
          "couldn't reach %APP%. check your connection, then repair again. everything on this device is still here."
      })
    }
  }

  function button(label, background, color, onClick) {
    var el = document.createElement('button')
    el.type = 'button'
    el.textContent = label
    el.style.cssText =
      'min-height:48px;padding:0 24px;border:0;border-radius:12px;font:inherit;font-weight:700;background:' +
      background +
      ';color:' +
      color
    el.onclick = onClick
    return el
  }

  async function repair() {
    // Never saved by the service worker, so this only works online. Offline, keep what there is.
    var live = await fetch('/sw.js', { cache: 'no-store' })
    if (!live.ok) throw new Error('offline')
    // A browser that can't save a copy has none to remove, and only needs the reload.
    if ('serviceWorker' in navigator) {
      var registrations = await navigator.serviceWorker.getRegistrations()
      await Promise.all(registrations.map((r) => r.unregister()))
    }
    if ('caches' in window) {
      // Only the saved copy of the app. Any other cache is the app's own.
      var names = (await caches.keys()).filter((n) => n.includes('-precache-'))
      await Promise.all(names.map((n) => caches.delete(n)))
    }
    location.reload()
  }

  // A script that fails to load doesn't bubble, so listen on the way down.
  addEventListener(
    'error',
    function (e) {
      if (!(e.target instanceof HTMLScriptElement) || e.target.type !== 'module') return
      var start = () => offer("%APP% didn't start. repair downloads the app again and keeps everything on this device.", false)
      if (document.body) start()
      else addEventListener('DOMContentLoaded', start)
    },
    true,
  )

  // From reloadOnChunkError, when reloading didn't help.
  addEventListener('kit:repair', function () {
    offer("part of %APP% won't load. repair downloads the app again and keeps everything on this device.", true)
  })
})()
