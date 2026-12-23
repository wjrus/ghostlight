import { readFileSync } from 'node:fs'
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [
    vue(),
    {
      name: 'stage-artwork',
      generateBundle() {
        for (const fileName of [
          'ghostlight.svg',
          'stage.webp',
          'ghostlight-license.txt',
          'plex-license.txt',
        ])
          this.emitFile({ type: 'asset', fileName, source: readFileSync('public/' + fileName) })
      },
    },
  ],
  build: {
    outDir: 'dist/stage',
    copyPublicDir: false,
    assetsInlineLimit: 0,
    license: { fileName: 'dependencies.txt' },
    rolldownOptions: { input: 'stage.html' },
  },
})
