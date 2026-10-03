import rateLimit from 'express-rate-limit';
import { isTest } from '../config/env';
import { ApiError } from '../errors/ApiError';

/** Login and registration attempts share a budget. Session/config reads use
 * the general API budget and must not exhaust the brute-force protection. */
export const authAttemptLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 50,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => isTest,
  handler: (_req, _res, next) => next(new ApiError(429, 'AUTH_RATE_LIMITED', 'Слишком много попыток входа. Повторите позже.')),
});
