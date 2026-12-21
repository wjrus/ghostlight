// Deliberately no fetch handler or offline cache. The worker receives only an ID.
self.addEventListener('push', (event) => {
  const { kind, id } = event.data.json()
  if (!Number.isSafeInteger(id) || id <= 0) return
  event.waitUntil(
    self.registration.showNotification('EPIC', {
      icon: '/epic-192.png',
      tag: kind === 'watch' ? 'epic-watch-' + id : 'epic-' + id,
      data: kind === 'watch' ? { watch: id } : id,
      body:
        kind === 'watch'
          ? 'An IRC watch matched.'
          : kind === 'reminder'
            ? 'You have a reminder.'
            : 'New activity on IRC.',
    }),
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
      const tab = tabs.find((client) => new URL(client.url).pathname === '/')
      if (tab) {
        await tab.focus()
        tab.postMessage({ type: watch ? 'epic-watch' : 'epic-message', id })
      } else await self.clients.openWindow((watch ? '/#watch=' : '/#message=') + id)
    })(),
  )
})
