// The tests of the beta seed (scripts/preview-seed.test.mjs). Kept apart from the app's unit suite, whose config
// takes src/ only:  npx vitest run -c scripts/preview-seed.vitest.mts
import path from 'path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  root: path.resolve(__dirname, '..'),
  resolve: { alias: { '@': path.resolve(__dirname, '../src') } },
  test: { environment: 'node', include: ['scripts/preview-seed.test.mjs'] },
})
