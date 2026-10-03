import path from 'path';
type NodeEnv = 'development' | 'test' | 'production';

const rawNodeEnv = process.env.NODE_ENV ?? 'development';

export const NODE_ENV: NodeEnv = (
  rawNodeEnv === 'production' || rawNodeEnv === 'test' ? rawNodeEnv : 'development'
);

export const isProduction = NODE_ENV === 'production';
export const isTest = NODE_ENV === 'test';

const parsedPort = Number(process.env.PORT ?? 3001);
export const PORT = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 3001;

const parseBoolean = (value: string | undefined, defaultValue: boolean): boolean => {
  if (value === undefined) {
    return defaultValue;
  }

  const normalized = value.trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(normalized)) {
    return true;
  }

  if (['0', 'false', 'no', 'off'].includes(normalized)) {
    return false;
  }

  return defaultValue;
};

const parseCorsOrigins = (value: string | undefined): string[] => {
  const defaultOrigins = ['http://localhost:3000', 'http://localhost:3001', 'http://localhost:3002'];
  if (!value?.trim()) {
    return defaultOrigins;
  }

  return value
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);
};

export const CORS_ORIGINS = parseCorsOrigins(process.env.CORS_ORIGINS);
export const ALLOW_PUBLIC_REGISTRATION = parseBoolean(
  process.env.ALLOW_PUBLIC_REGISTRATION,
  false
);

let cachedJwtSecret: string | null = null;

export const getJwtSecret = (): string => {
  if (cachedJwtSecret) {
    return cachedJwtSecret;
  }

  const envSecret = process.env.JWT_SECRET?.trim();
  if (envSecret) {
    cachedJwtSecret = envSecret;
    return cachedJwtSecret;
  }

  if (isProduction) {
    throw new Error('JWT_SECRET is required in production');
  }

  cachedJwtSecret = 'dev-only-insecure-jwt-secret';
  return cachedJwtSecret;
};

export const assertRequiredEnv = (): void => {
  void getJwtSecret();
  if(isProduction){for(const name of ['DATABASE_PATH','STORAGE_DIR'] as const){if(!process.env[name]||!path.isAbsolute(process.env[name]!))throw new Error(`${name} must be an absolute persistent path in production`);}}
};
