// Deliberately no fetch handler or offline cache. The worker receives only an ID.
self.addEventListener('push', (event) => {
  const { kind, id } = event.data.json()
  if (!Number.isSafeInteger(id) || id <= 0) return
  event.waitUntil(
    self.registration.showNotification('EPIC', {
      icon: '/epic-192.png',
      tag: 'epic-' + id,
      data: id,
      body: kind === 'reminder' ? 'You have a reminder.' : 'New activity on IRC.',
    }),
  )
})
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  event.waitUntil(
    (async () => {
      const id = event.notification.data
      const tabs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      const tab = tabs.find((client) => new URL(client.url).pathname === '/')
      if (tab) {
        await tab.focus()
        tab.postMessage({ type: 'epic-message', id })
      } else await self.clients.openWindow('/#message=' + id)
    })(),
  )
})
