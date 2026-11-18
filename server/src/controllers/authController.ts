import { Request, Response } from 'express';
import { User } from '../models/User';
import { ALLOW_PUBLIC_REGISTRATION } from '../config/env';
import { ApiError } from '../errors/ApiError';

import { accountSession } from '../middleware/auth';
import { Accounts } from '../services/Accounts';

/**
 * @swagger
 * tags:
 *   - name: Auth
 *     description: Аутентификация пользователей
 */

/**
 * @swagger
 * components:
 *   schemas:
 *     LoginRequest:
 *       type: object
 *       required:
 *         - username
 *         - password
 *       properties:
 *         username:
 *           type: string
 *           description: Имя пользователя
 *         password:
 *           type: string
 *           description: Пароль
 *     RegisterRequest:
 *       type: object
 *       required:
 *         - username
 *         - email
 *         - password
 *       properties:
 *         username:
 *           type: string
 *           description: Имя пользователя
 *         email:
 *           type: string
 *           description: Email адрес
 *         password:
 *           type: string
 *           description: Пароль
 *     AuthResponse:
 *       type: object
 *       properties:
 *         token:
 *           type: string
 *           description: JWT токен
 *         user:
 *           $ref: '#/components/schemas/User'
 *     User:
 *       type: object
 *       properties:
 *         id:
 *           type: integer
 *         username:
 *           type: string
 *         email:
 *           type: string
 *         role:
 *           type: string
 *           enum: [admin, user]
 *         isActive:
 *           type: boolean
 */

/**
 * @swagger
 * /api/auth/register:
 *   post:
 *     summary: Регистрация нового пользователя
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/RegisterRequest'
 *     responses:
 *       201:
 *         description: Пользователь зарегистрирован
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/AuthResponse'
 *       400:
 *         description: Ошибка валидации
 *       409:
 *         description: Пользователь уже существует
 */
export const register = async (req: Request, res: Response) => {
  if (!ALLOW_PUBLIC_REGISTRATION) throw new ApiError(403, 'REGISTRATION_DISABLED', 'Публичная регистрация отключена');
  const { username, email, password } = req.body;
  res.status(201).json(await new Accounts(User.sequelize!).register({ username, email, password }, req.get('user-agent') ?? ''));
};

/**
 * @swagger
 * /api/auth/login:
 *   post:
 *     summary: Вход в систему
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/LoginRequest'
 *     responses:
 *       200:
 *         description: Успешный вход
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/AuthResponse'
 *       400:
 *         description: Неверные учетные данные
 *       401:
 *         description: Пользователь не активен
 */
export const login = async (req: Request, res: Response) => {
  const { username, password } = req.body;
  res.json(await new Accounts(User.sequelize!).login(username, password, req.get('user-agent') ?? ''));
};

/**
 * @swagger
 * /api/auth/me:
 *   get:
 *     summary: Получить информацию о текущем пользователе
 *     tags: [Auth]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Информация о пользователе
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/User'
 *       401:
 *         description: Не авторизован
 */
export const getCurrentUser = async (req: Request, res: Response) => {
  res.json(req.user);
};

/**
 * @swagger
 * /api/auth/logout:
 *   post:
 *     summary: Выход из системы
 *     tags: [Auth]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Успешный выход
 */
export const logout = async (req: Request, res: Response) => {
  const current = accountSession(req);
  await new Accounts(User.sequelize!).revokeOne(current, current.id);
  res.json({ message: 'Выход выполнен успешно' });
};
