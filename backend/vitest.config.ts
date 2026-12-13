import { defineConfig } from 'vitest/config';
import 'dotenv/config';
import { generateVAPIDKeys } from 'web-push';

const vapid = generateVAPIDKeys();

// Integration tests use TEST_DATABASE_URL (a disposable database). Unit tests need no DB.
const testDb = process.env.TEST_DATABASE_URL;

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
    env: {
      NODE_ENV: 'test',
      JWT_ACCESS_SECRET: 'test-secret-test-secret-test-secret-0123456789',
      DATABASE_URL: testDb ?? 'postgresql://unused:unused@localhost:5432/unused',
      CORS_ORIGINS: 'http://localhost:5173',
      APP_URL: 'http://localhost:5173',
      EMAIL_PROVIDER: 'console',
      GROK_API_KEY: '',
      GOOGLE_CLIENT_ID: 'test-client-id',
      GOOGLE_CLIENT_SECRET: 'test-client-secret',
      INTEGRATION_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
      OUTREACH_MIN_GAP_SECONDS: '0',
      // A throwaway pair for each run, so no key is stored in the repository.
      VAPID_PUBLIC_KEY: vapid.publicKey,
      VAPID_PRIVATE_KEY: vapid.privateKey,
      GROQ_API_KEY: '',
      GROQ_FALLBACK_KEYS: '',
    },
  },
});
