import path from 'node:path'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

const root_dir = fileURLToPath(new URL('.', import.meta.url))
const src_dir = path.resolve(root_dir, 'src')

function normalizeBase(input: string | undefined): string {
  if (!input) {
    return '/'
  }
  if (!input.startsWith('/')) {
    throw new Error('VITE_BASE_PATH must start with "/"')
  }
  return input.endsWith('/') ? input : `${input}/`
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  return {
    base: normalizeBase(env.VITE_BASE_PATH),
    plugins: [react()],
    resolve: {
      alias: [
        { find: /^web\//, replacement: `${src_dir}/web/` },
        { find: /^server\//, replacement: `${src_dir}/server/` },
        { find: /^src\//, replacement: `${src_dir}/` },
      ],
      dedupe: ['react', 'react-dom'],
    },
    build: {
      outDir: 'build',
      emptyOutDir: true,
    },
  }
})
