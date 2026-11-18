import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { User } from '../models/User';
import { getJwtSecret } from '../config/env';
import { ApiError } from '../errors/ApiError';
import { authSessionIdSchema } from '../contracts/accounts';
import { numericId } from '../contracts/devices';
import { Accounts, type SessionIdentity } from '../services/Accounts';

const JWT_SECRET = getJwtSecret();

// Расширяем интерфейс Request для добавления пользователя
declare global {
  namespace Express {
    interface Request {
      user?: {
        id: number;
        username: string;
        email: string;
        role: string;
      };
      authSession?: SessionIdentity;
      requestId?: string;
    }
  }
}

export interface AuthRequest extends Request {
  user?: {
    id: number;
    username: string;
    email: string;
    role: string;
  };
}

/**
 * Middleware для аутентификации JWT токена
 */
export const authenticateToken = async (req: AuthRequest, _res: Response, next: NextFunction): Promise<void> => {
  try {
    const token = /^Bearer ([^\s]+)$/i.exec(req.headers.authorization ?? '')?.[1];
    if (!token) throw new ApiError(401, 'UNAUTHORIZED', 'Требуется авторизация');
    const claims = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
    if (typeof claims === 'string' || !Number.isSafeInteger(claims.exp)) {
      throw new ApiError(401, 'INVALID_TOKEN', 'Неверный токен авторизации');
    }
    if (claims.sid === undefined) throw new ApiError(401, 'SESSION_REAUTH_REQUIRED', 'Войдите заново после обновления сервиса');
    const id = authSessionIdSchema.safeParse(claims.sid), subject = numericId.safeParse(claims.sub);
    if (!id.success || !subject.success) throw new ApiError(401, 'INVALID_TOKEN', 'Неверный токен авторизации');
    const identity = { userId: subject.data, id: id.data };
    req.user = await new Accounts(User.sequelize!).authenticate(identity);
    req.authSession = identity;
    next();
  } catch (error) {
    if (error instanceof jwt.TokenExpiredError) {
      next(new ApiError(401, 'TOKEN_EXPIRED', 'Токен авторизации истёк'));
    } else if (error instanceof jwt.JsonWebTokenError) {
      next(new ApiError(401, 'INVALID_TOKEN', 'Неверный токен авторизации'));
    } else {
      next(error);
    }
  }
};

export function accountSession(req: Request): SessionIdentity {
  if (!req.authSession) throw new ApiError(401, 'UNAUTHORIZED', 'Требуется авторизация');
  return req.authSession;
}

/**
 * Middleware для проверки роли администратора
 */
export const requireAdmin = (req: AuthRequest, res: Response, next: NextFunction): void => {
  if (!req.user) {
    next(new ApiError(401, 'UNAUTHORIZED', 'Требуется авторизация'));
    return;
  }

  if (req.user.role !== 'admin') {
    next(new ApiError(403, 'FORBIDDEN', 'Требуются права администратора'));
    return;
  }

  next();
};

/**
 * Middleware для проверки роли пользователя (admin или user)
 */
export const requireUser = (req: AuthRequest, res: Response, next: NextFunction): void => {
  if (!req.user) {
    next(new ApiError(401, 'UNAUTHORIZED', 'Требуется авторизация'));
    return;
  }

  next();
};
