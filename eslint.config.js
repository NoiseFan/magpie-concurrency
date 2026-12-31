import antfu from '@antfu/eslint-config'
import noisefan from '@noisefan/eslint-plugin'

export default antfu(
  {
    antislop: true,
    pnpm: { yaml: false },
  },
  ...noisefan.configs.all,
  {
    files: ['src/boot/boot.js'],
    languageOptions: {
      globals: { magpie: 'readonly' },
    },
  },
)
