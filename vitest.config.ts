import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'worker-contracts',
          environment: 'node',
          include: ['tests/worker/**/*.test.ts'],
        },
      },
      {
        plugins: [react()],
        test: {
          name: 'interface',
          environment: 'jsdom',
          environmentOptions: { jsdom: { url: 'http://localhost:5173' } },
          setupFiles: ['tests/setup.ts'],
          include: ['tests/ui/**/*.test.tsx'],
        },
      },
    ],
  },
})
