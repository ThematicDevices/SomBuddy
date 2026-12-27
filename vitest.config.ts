import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: [
      'src/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}',
      // Server tests live outside api/ on purpose: Vercel turns files in
      // api/ into public functions, so a test there risks becoming a route.
      'tests/**/*.test.ts',
    ],
  },
});
