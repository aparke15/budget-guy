import { react } from '../../eslint.base.js'

export default [
  ...react,
  {
    // Expo Router reads a layout's settings from an export beside its component.
    files: ['src/app/**/_layout.tsx'],
    rules: { 'react-refresh/only-export-components': ['error', { allowExportNames: ['unstable_settings'] }] },
  },
]
