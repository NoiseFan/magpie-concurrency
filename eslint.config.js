import antfu from '@antfu/eslint-config'
import noisefan from '@noisefan/eslint-plugin'

export default antfu({
  antislop: true,
  // The workspace file controls hook installation and uses pnpm's default policies.
  pnpm: { yaml: false },
}, ...noisefan.configs.all, {
  files: ['boot/boot.js'],
  languageOptions: {
    globals: { magpie: 'readonly' },
  },
})
