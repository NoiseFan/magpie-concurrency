import { magpiePage } from './scripts/magpie-page.ts'

export default {
  entry: ['src/main.ts', 'src/server/index.ts'],
  alias: { vue: 'vue/dist/vue.runtime.esm-browser.prod.js' },
  copy: 'src/boot',
  minify: true,
  css: { splitting: true, minify: true },
  plugins: magpiePage,
} satisfies import('tsdown').UserConfig
