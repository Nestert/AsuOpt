import { randomUUID } from 'node:crypto';
import { QueryTypes, type Sequelize, Transaction } from 'sequelize';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { getJwtSecret } from '../config/env';
import {
  defaultAccountPreferences, type AccountPage, type AccountPreferences, type AccountPreferencesDto, type AccountProfileDto,
  type AccountSessionsPage, type AccountUserDto, type AdminUsersList, type ChangePassword, type CreateAccountUser,
  type RevokeAccountSessions, type UpdateAccountPreferences, type UpdateAccountUser, type UserRole,
} from '../contracts/accounts';
import type { Page } from '../contracts/devices';
import { ApiError } from '../errors/ApiError';
import { ProjectAccess } from './ProjectAccess';
import { User } from '../models/User';

export type SessionIdentity = { userId: number; id: string };
type UserRow = { id: number; username: string; email: string; role: UserRole; is_active: number; created_at: string | null; updated_at: string | null };
type SessionRow = { id: string; created_at: number; expires_at: number; user_agent: string };
type PreferencesRow = { start_section: AccountPreferences['startSection']; device_page_size: AccountPreferences['devicePageSize']; updated_at: string };
const userColumns = 'u.id,u.username,u.email,u.role,u.is_active,u.created_at,u.updated_at';
const jwtSecret = getJwtSecret();
const sessionSeconds = 24 * 60 * 60;
const immediate = { type: Transaction.TYPES.IMMEDIATE };
const nowSeconds = () => Math.floor(Date.now() / 1000);

function asIso(value: string | null) {
  if (!value) return null;
  const utc = /^\d{4}-\d{2}-\d{2} \d\d:\d\d:\d\d(?:\.\d+)?$/.test(value) ? value.replace(' ', 'T') + 'Z' : value;
  const time = Date.parse(utc);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}
const nextStamp = (old: string | null) => new Date(Math.max(Date.now(), old ? Date.parse(old) + 1 : 0)).toISOString();
const userDto = (user: UserRow): AccountUserDto => ({
  id: user.id, username: user.username, email: user.email, role: user.role, isActive: Boolean(user.is_active),
  createdAt: asIso(user.created_at), updatedAt: asIso(user.updated_at),
});
const invalidCredentials = () => new ApiError(400, 'INVALID_CREDENTIALS', 'Неверное имя пользователя или пароль');
const invalidSession = () => new ApiError(401, 'SESSION_REVOKED', 'Сессия завершена. Войдите заново');

export class Accounts {
  constructor(private readonly database: Sequelize) {}

  private read<T extends object>(sql: string, replacements: Record<string, unknown>, transaction?: Transaction) {
    return this.database.query<T>(sql, { type: QueryTypes.SELECT, replacements, transaction });
  }
  private async write(sql: string, replacements: Record<string, unknown>, transaction: Transaction) {
    await this.database.query(sql, { replacements, transaction });
  }
  private async account(id: number, transaction: Transaction) {
    const [row] = await this.read<UserRow>(`SELECT ${userColumns} FROM users u WHERE u.id=:id`, { id }, transaction);
    if (!row) throw new ApiError(404, 'ACCOUNT_NOT_FOUND', 'Учётная запись не найдена');
    return userDto(row);
  }

  async authenticate(session: SessionIdentity, transaction?: Transaction) {
    const [row] = await this.read<UserRow>(`SELECT ${userColumns} FROM auth_sessions s JOIN users u ON u.id=s.user_id
      WHERE s.id=:id AND s.user_id=:userId AND s.expires_at>:now AND u.is_active=1 AND u.role IN ('admin','user')`, { ...session, now: nowSeconds() }, transaction);
    if (!row) throw invalidSession();
    return userDto(row);
  }
  private async admin(session: SessionIdentity, transaction: Transaction) {
    const actor = await this.authenticate(session, transaction);
    if (actor.role !== 'admin') throw new ApiError(403, 'FORBIDDEN', 'Требуются права администратора');
  }

  private async issue(user: AccountUserDto, userAgent: string, transaction: Transaction) {
    const now = nowSeconds(), expiresAt = now + sessionSeconds, id = randomUUID();
    await this.write('DELETE FROM auth_sessions WHERE expires_at<=:now', { now }, transaction);
    await this.write('INSERT INTO auth_sessions (id,user_id,created_at,expires_at,user_agent) VALUES (:id,:user,:now,:expiresAt,:userAgent)',
      { id, user: user.id, now, expiresAt, userAgent: [...userAgent].slice(0, 255).join('') }, transaction);
    return { token: jwt.sign({ sub: String(user.id), sid: id, iat: now, exp: expiresAt }, jwtSecret, { algorithm: 'HS256' }), user };
  }

  async login(username: string, password: string, userAgent: string) {
    const original = await User.findOne({ where: { username } });
    if (!original) throw invalidCredentials();
    if (!original.isActive) throw new ApiError(401, 'ACCOUNT_INACTIVE', 'Аккаунт пользователя не активен');
    if (!(await original.checkPassword(password))) throw invalidCredentials();
    return this.database.transaction(immediate, async transaction => {
      const current = await User.findByPk(original.id, { transaction });
      if (!current?.isActive || current.password !== original.password) throw invalidCredentials();
      return this.issue(await this.account(current.id, transaction), userAgent, transaction);
    });
  }

  private async prepare(input: CreateAccountUser) {
    const user = User.build({ ...input, isActive: true });
    await user.validate();
    await user.hashPassword();
    return user;
  }
  private async insert(user: User, transaction: Transaction) {
    const [duplicate] = await this.read<{ id: number }>('SELECT id FROM users WHERE username=:username OR email=:email COLLATE NOCASE LIMIT 1',
      { username: user.username, email: user.email }, transaction);
    if (duplicate) throw new ApiError(409, 'ACCOUNT_DUPLICATE', 'Пользователь с таким именем или email уже существует');
    await user.save({ hooks: false, transaction });
    return this.account(user.id, transaction);
  }
  async register(input: Omit<CreateAccountUser, 'role'>, userAgent: string) {
    const user = await this.prepare({ ...input, role: 'user' });
    return this.database.transaction(immediate, async transaction => this.issue(await this.insert(user, transaction), userAgent, transaction));
  }
  async create(session: SessionIdentity, input: CreateAccountUser) {
    const user = await this.prepare(input);
    return this.database.transaction(immediate, async transaction => {
      await this.admin(session, transaction);
      return this.insert(user, transaction);
    });
  }
  async list(session: SessionIdentity, input: AdminUsersList): Promise<Page<AccountUserDto>> {
    return this.database.transaction(async transaction => {
      await this.admin(session, transaction);
      const replacements = { q: input.q, role: input.role ?? null, active: input.status ? Number(input.status === 'active') : null,
        limit: input.limit, offset: input.offset };
      const where = `FROM users u WHERE (:q='' OR instr(lower(u.username),lower(:q))>0 OR instr(lower(u.email),lower(:q))>0)
        AND (:role IS NULL OR u.role=:role) AND (:active IS NULL OR u.is_active=:active)`;
      const [{ total }] = await this.read<{ total: number }>('SELECT COUNT(*) total ' + where, replacements, transaction);
      const rows = await this.read<UserRow>(`SELECT ${userColumns} ${where} ORDER BY u.username COLLATE NOCASE,u.id LIMIT :limit OFFSET :offset`, replacements, transaction);
      return { items: rows.map(userDto), total, limit: input.limit, offset: input.offset };
    });
  }

  async update(session: SessionIdentity, target: number, input: UpdateAccountUser) {
    return this.database.transaction(immediate, async transaction => {
      await this.admin(session, transaction);
      const before = await this.account(target, transaction);
      if (before.updatedAt !== input.expectedUpdatedAt) throw new ApiError(409, 'ACCOUNT_STALE', 'Учётная запись изменилась. Откройте актуальную версию');
      const role = input.role ?? before.role, active = input.isActive ?? before.isActive;
      if (role === before.role && active === before.isActive) return before;
      if (session.userId === target) throw new ApiError(409, 'ACCOUNT_SELF_MANAGEMENT', 'Свою роль и активность изменяет другой администратор');
      await this.write('UPDATE users SET role=:role,is_active=:active,updated_at=:stamp WHERE id=:target',
        { role, active: Number(active), stamp: nextStamp(before.updatedAt), target }, transaction);
      if (!active && before.isActive) {
        await new ProjectAccess(this.database).preserveOwnersOnDeactivation(target, session.userId, transaction);
      }
      await this.removeSessions(target, null, transaction);
      return this.account(target, transaction);
    });
  }

  private async preferences(userId: number, transaction: Transaction): Promise<AccountPreferencesDto> {
    const [row] = await this.read<PreferencesRow>('SELECT start_section,device_page_size,updated_at FROM account_preferences WHERE user_id=:userId',
      { userId }, transaction);
    return row ? { startSection: row.start_section, devicePageSize: row.device_page_size, updatedAt: row.updated_at }
      : { ...defaultAccountPreferences, updatedAt: null };
  }
  async profile(session: SessionIdentity): Promise<AccountProfileDto> {
    return this.database.transaction(async transaction => ({
      user: await this.authenticate(session, transaction), preferences: await this.preferences(session.userId, transaction),
    }));
  }
  async updatePreferences(session: SessionIdentity, input: UpdateAccountPreferences): Promise<AccountPreferencesDto> {
    return this.database.transaction(immediate, async transaction => {
      await this.authenticate(session, transaction);
      const current = await this.preferences(session.userId, transaction);
      if (current.updatedAt !== input.expectedUpdatedAt) throw new ApiError(409, 'ACCOUNT_PREFERENCES_STALE', 'Настройки изменились. Загрузите актуальную версию');
      const { startSection, devicePageSize } = input, updatedAt = nextStamp(current.updatedAt);
      await this.write(`INSERT INTO account_preferences(user_id,start_section,device_page_size,updated_at) VALUES(:userId,:startSection,:devicePageSize,:updatedAt)
        ON CONFLICT(user_id) DO UPDATE SET start_section=excluded.start_section,device_page_size=excluded.device_page_size,updated_at=excluded.updated_at`,
      { userId: session.userId, startSection, devicePageSize, updatedAt }, transaction);
      return { startSection, devicePageSize, updatedAt };
    });
  }
  async changePassword(session: SessionIdentity, input: ChangePassword) {
    const original = await User.findByPk(session.userId);
    if (!original || !original.isActive) throw invalidSession();
    if (!(await original.checkPassword(input.currentPassword))) {
      throw new ApiError(400, 'ACCOUNT_PASSWORD_WRONG', 'Текущий пароль неверен', undefined, { currentPassword: ['Текущий пароль неверен'] });
    }
    if (await original.checkPassword(input.newPassword)) {
      throw new ApiError(400, 'ACCOUNT_PASSWORD_UNCHANGED', 'Введите другой пароль', undefined, { newPassword: ['Введите другой пароль'] });
    }
    const hash = await bcrypt.hash(input.newPassword, 12);
    await this.database.transaction(immediate, async transaction => {
      const actor = await this.authenticate(session, transaction);
      const current = await User.findByPk(session.userId, { transaction });
      if (!current || current.password !== original.password) throw invalidSession();
      await this.write('UPDATE users SET password=:hash,updated_at=:stamp WHERE id=:userId',
        { hash, stamp: nextStamp(actor.updatedAt), userId: session.userId }, transaction);
      await this.removeSessions(session.userId, null, transaction);
    });
  }

  async sessions(session: SessionIdentity, input: AccountPage): Promise<AccountSessionsPage> {
    return this.database.transaction(async transaction => {
      await this.authenticate(session, transaction);
      const replacements = { userId: session.userId, now: nowSeconds(), ...input };
      const where = 'FROM auth_sessions WHERE user_id=:userId AND expires_at>:now';
      const [{ total }] = await this.read<{ total: number }>('SELECT COUNT(*) total ' + where, replacements, transaction);
      const rows = await this.read<SessionRow>(`SELECT id,created_at,expires_at,user_agent ${where} ORDER BY created_at DESC,id LIMIT :limit OFFSET :offset`,
        replacements, transaction);
      return { items: rows.map(row => ({ id: row.id, current: row.id === session.id, createdAt: new Date(row.created_at * 1000).toISOString(),
        expiresAt: new Date(row.expires_at * 1000).toISOString(), userAgent: row.user_agent })), total, ...input };
    });
  }
  async revokeOne(session: SessionIdentity, id: string) {
    await this.database.transaction(immediate, async transaction => {
      await this.authenticate(session, transaction);
      const replacements = { userId: session.userId, id };
      const [target] = await this.read<{ id: string }>('SELECT id FROM auth_sessions WHERE id=:id AND user_id=:userId', replacements, transaction);
      if (!target) throw new ApiError(404, 'ACCOUNT_SESSION_NOT_FOUND', 'Сессия не найдена');
      await this.write('DELETE FROM auth_sessions WHERE id=:id AND user_id=:userId', replacements, transaction);
    });
  }
  private async removeSessions(userId: number, except: string | null, transaction: Transaction) {
    const replacements = { userId, except, now: nowSeconds() };
    const where = 'FROM auth_sessions WHERE user_id=:userId AND (:except IS NULL OR id<>:except)';
    const [{ total }] = await this.read<{ total: number }>('SELECT COUNT(*) total ' + where + ' AND expires_at>:now', replacements, transaction);
    await this.write('DELETE ' + where, replacements, transaction);
    return { revoked: total };
  }
  async revokeMine(session: SessionIdentity, input: RevokeAccountSessions) {
    return this.database.transaction(immediate, async transaction => {
      await this.authenticate(session, transaction);
      return this.removeSessions(session.userId, input.scope === 'others' ? session.id : null, transaction);
    });
  }
  async revokeUser(session: SessionIdentity, target: number) {
    return this.database.transaction(immediate, async transaction => {
      await this.admin(session, transaction);
      await this.account(target, transaction);
      return this.removeSessions(target, null, transaction);
    });
  }
}
