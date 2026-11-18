import { Router, Request, Response, NextFunction } from 'express';
import { register, login, getCurrentUser, logout } from '../controllers/authController';
import { ALLOW_PUBLIC_REGISTRATION } from '../config/env';
import { authenticateToken } from '../middleware/auth';
import { authAttemptLimiter } from '../middleware/authAttemptLimiter';
import { validateBody } from '../middleware/validation';
import { authLoginBodySchema, authRegisterBodySchema } from '../validation/schemas';

const router = Router();
router.use((_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });

router.get('/config', (_req, res) => { res.json({ publicRegistration: ALLOW_PUBLIC_REGISTRATION }); });

// Регистрация нового пользователя
router.post('/register', authAttemptLimiter, validateBody(authRegisterBodySchema), (req: Request, res: Response, next: NextFunction) => {
  register(req, res).catch(next);
});

// Вход в систему
router.post('/login', authAttemptLimiter, validateBody(authLoginBodySchema), (req: Request, res: Response, next: NextFunction) => {
  login(req, res).catch(next);
});

// Получить информацию о текущем пользователе
router.get('/me', authenticateToken, (req: Request, res: Response, next: NextFunction) => {
  getCurrentUser(req, res).catch(next);
});

// Выход из системы
router.post('/logout', authenticateToken, (req: Request, res: Response, next: NextFunction) => {
  logout(req, res).catch(next);
});

export default router;
