import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { drizzle } from 'drizzle-orm/d1';
import * as schema from './schema';
import type { Env } from './core';
export function auth(e: Env) {
  const local = e.MODE === 'local';
  if (!e.BETTER_AUTH_SECRET || e.BETTER_AUTH_SECRET.length < 32) throw Error('auth config');
  return betterAuth({
    baseURL: e.BASE_URL,
    secret: e.BETTER_AUTH_SECRET,
    database: drizzleAdapter(drizzle(e.DB, {
      schema
    }), {
      provider: 'sqlite',
      schema
    }),
    emailAndPassword: {
      enabled: local
    },
    socialProviders: local ? {} : {
      google: {
        clientId: e.GOOGLE_ID,
        clientSecret: e.GOOGLE_SECRET
      }
    },
    advanced: {
      useSecureCookies: !local
    },
    rateLimit: {
      enabled: true
    }
  });
}
