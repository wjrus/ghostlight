import { hash } from 'node:crypto'
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [
    vue(),
    {
      name: 'ghostlight-build-id',
      enforce: 'post',
      generateBundle(_, bundle) {
        // The built HTML references Vite's content-hashed JS and CSS. Identical
        // builds get the same ID, independent of the package version or date.
        const page = bundle['index.html']
        if (
          page?.type !== 'asset' ||
          typeof page.source !== 'string' ||
          !page.source.includes('</head>')
        )
          this.error('Missing index.html head for the Ghostlight build ID')
        const id = hash('sha256', page.source)
        page.source = page.source.replace(
          '</head>',
          `  <meta name="ghostlight-build" content="${id}">\n  </head>`,
        )
        this.emitFile({ type: 'asset', fileName: 'build.txt', source: id })
      },
    },
  ],
  build: {
    license: { fileName: 'dependencies.txt' },
    assetsInlineLimit: 0,
    // Cache the framework, passkey library, theme engine and Lounge helpers across app releases.
    // Import them eagerly so an already open tab needs no old chunks later.
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'irc',
              test: /\/(?:contract|irc-rules|roster|signoffs|chat|whois)\.ts$|\/lounge\/[^/]+\.(?:ts|json)$/,
            },
            {
              name: 'themes',
              test: /\/(?:theme|themes|themePresets|compat)\.ts$|\/themes\/.*\.json$/,
            },
            {
              name: 'hosting',
              test: /\/(?:HostingSettings|FriendsSettings|FriendDetails|PublicAccounts)\.vue/,
            },
            { name: 'scripts', test: /\/Script\w+\.vue/ },
            { name: 'libraries', test: /node_modules\/(?:@?vue|@simplewebauthn|@lucide)\// },
          ],
        },
      },
    },
  },
})
