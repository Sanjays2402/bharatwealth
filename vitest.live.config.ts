import { defineConfig } from 'vitest/config';
/** Talks to the real price feeds. Not part of CI: a feed being down is not a bug in the app. */
export default defineConfig({ test: { include: ['tests/live/**/*.test.ts'], environment: 'node', testTimeout: 60_000 } });
