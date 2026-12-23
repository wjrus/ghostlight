// Deliberately no fetch handler or offline cache. The worker receives only an ID.
// This worker handles only notifications. Activate new quiet-hour behavior
// without waiting for every old chat tab to close.
self.addEventListener('install', (event) => event.waitUntil(self.skipWaiting()))

function member() {
  return self.location && new URL(self.location.href).searchParams.has('member')
}

// Mirror alert-device.ts. The classic worker has no access to localStorage
// and must still deliver a visible notification even if storage is blocked.
async function quiet() {
  if (!('indexedDB' in self)) return false
  return new Promise((resolve, reject) => {
    const request = self.indexedDB.open(
      member() ? 'ghostlight-member-alerts' : 'ghostlight-alerts',
      1,
    )
    const timeout = setTimeout(() => resolve(true), 1500)
    request.onupgradeneeded = () => request.result.createObjectStore('settings')
    request.onerror = () => {
      clearTimeout(timeout)
      resolve(true)
    }
    request.onsuccess = () => {
      const db = request.result
      try {
        const get = db.transaction('settings').objectStore('settings').get('options')
        get.onerror = request.onerror
        get.onsuccess = () => {
          clearTimeout(timeout)
          // Before the first upgraded tab imports this device's quiet hours,
          // deliver silently, just as when settings cannot be read.
          if (!get.result) return resolve(true)
          const { enabled, start, end, until } = get.result
          const now = new Date()
          const time = now.toTimeString().slice(0, 5)
          resolve(
            until > now.getTime() ||
              (enabled === true &&
                start !== end &&
                (start < end ? time >= start && time < end : time >= start || time < end)),
          )
        }
      } catch (error) {
        clearTimeout(timeout)
        reject(error)
      } finally {
        db.close()
      }
    }
  }).catch(() => true)
}

self.addEventListener('push', (event) => {
  const { kind, id } = event.data.json()
  if (!Number.isSafeInteger(id) || id <= 0) return
  event.waitUntil(
    quiet().then((silent) =>
      self.registration.showNotification('Ghostlight', {
        ...(silent ? { silent: true } : {}),
        icon: '/ghostlight-192.png',
        tag:
          (member() ? 'ghostlight-member-' : 'ghostlight-') +
          (kind === 'watch' ? 'watch-' : '') +
          id,
        data: kind === 'watch' ? { watch: id } : id,
        body:
          kind === 'watch'
            ? 'An IRC watch matched.'
            : kind === 'reminder'
              ? 'You have a reminder.'
              : 'New activity on IRC.',
      }),
    ),
  )
})
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  event.waitUntil(
    (async () => {
      const data = event.notification.data
      const watch = Number.isSafeInteger(data?.watch)
      const id = watch ? data.watch : data
      const tabs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      const home = member()
        ? '/chat'
        : new URL(self.location.href).searchParams.has('owner')
          ? '/owner'
          : '/'
      const tab = tabs.find((client) => {
        const path = new URL(client.url).pathname
        return path === home || (member() && (path === '/chat/' || path === '/chat.html'))
      })
      if (tab) {
        await tab.focus()
        tab.postMessage({
          type: watch ? 'ghostlight-watch' : 'ghostlight-message',
          id,
          ...(member() && { member: true }),
        })
      } else await self.clients.openWindow(home + (watch ? '#watch=' : '#message=') + id)
    })(),
  )
})
