import { hash } from 'node:crypto'
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [
    vue(),
    {
      name: 'epic-build-id',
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
          this.error('Missing index.html head for the EPIC Web build ID')
        const id = hash('sha256', page.source)
        page.source = page.source.replace(
          '</head>',
          `  <meta name="epic-build" content="${id}">\n  </head>`,
        )
        this.emitFile({ type: 'asset', fileName: 'build.txt', source: id })
      },
    },
  ],
  build: {
    license: { fileName: 'dependencies.txt' },
    assetsInlineLimit: 0,
  },
})
