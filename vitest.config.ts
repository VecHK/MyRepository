import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const root_dir = fileURLToPath(new URL('.', import.meta.url))
const src_dir = path.resolve(root_dir, 'src')

export default defineConfig({
  resolve: {
    alias: [
      { find: /^web\//, replacement: `${src_dir}/web/` },
      { find: /^server\//, replacement: `${src_dir}/server/` },
      { find: /^src\//, replacement: `${src_dir}/` },
    ],
  },
  test: {
    environment: 'node',
    globals: true,
    include: [
      'test/server/**/*.test.ts',
      'test/web/**/*.test.ts',
    ],
    pool: 'forks',
    testTimeout: 10_000,
    hookTimeout: 10_000,
  },
})
