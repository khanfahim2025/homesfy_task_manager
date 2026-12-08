import type { PrismaClient, User } from './generated/prisma/client';
import type { LiveUpdates } from './live';

export interface Bindings {
  DB: D1Database;
  LIVE: DurableObjectNamespace<LiveUpdates>;
  ASSETS: Fetcher;
  /** Workers Rate Limiting bindings (see wrangler.jsonc). Optional so a missing binding never breaks the app. */
  LOGIN_LIMITER?: RateLimit;
  API_LIMITER?: RateLimit;

  APP_URL: string;
  ALLOWED_EMAIL_DOMAIN?: string;
  SESSION_SECRET: string;

  AWS_REGION: string;
  S3_BUCKET: string;
  AWS_ACCESS_KEY_ID: string;
  AWS_SECRET_ACCESS_KEY: string;
  MAX_UPLOAD_MB?: string;
  MAX_VIDEO_UPLOAD_MB?: string;

  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;

  /** Local measuring only ('1' adds X-D1-* headers, see lib/d1Stats). Never set in production. */
  DEBUG_D1_STATS?: string;
}

export interface Variables {
  db: PrismaClient;
  /** The D1 binding for hand-written SQL (counted when DEBUG_D1_STATS is on). */
  d1: D1Database;
  user?: User;
}

export type AppEnv = { Bindings: Bindings; Variables: Variables };

/** Env for routers mounted behind requireAuth, where `user` is always set. */
export type AuthedEnv = { Bindings: Bindings; Variables: Variables & { user: User } };
