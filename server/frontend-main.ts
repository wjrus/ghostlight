import { createFrontend } from './frontend.ts'

const frontend = createFrontend({
  communityOrigin:
    process.env.HOSTING === '1' ? process.env.COMMUNITY_ORIGIN || undefined : undefined,
  origin: process.env.ORIGIN ?? '',
  publicDir: '/app/public',
})
frontend.server.listen(8080, '0.0.0.0', () =>
  console.log('Ghostlight frontend listening on port 8080.'),
)
process.once('SIGTERM', frontend.close)
process.once('SIGINT', frontend.close)
