import type { AccountPreferencesDto, AccountUserDto } from '../../server/src/contracts/accounts';
import { test, expect } from './fixture';

const stamp = '2026-11-18T09:00:00.000Z';
const user: AccountUserDto = { id: 1, username: 'Инженер', role: 'user', email: 'engineer@example.test', isActive: true, createdAt: stamp, updatedAt: stamp };

test('account preferences apply at project entry and preserve an explicit device URL', async ({ page }) => {
  let preferences: AccountPreferencesDto = { startSection: 'devices', devicePageSize: 50, updatedAt: null };
  const writes: unknown[] = [];
  await page.route('**/api/v2/account', route => route.fulfill({ json: { user, preferences } }));
  await page.route('**/api/v2/account/preferences', async route => {
    const input = route.request().postDataJSON();
    writes.push(input);
    preferences = { startSection: input.startSection, devicePageSize: input.devicePageSize, updatedAt: stamp };
    await route.fulfill({ json: preferences });
  });
  await page.goto('/projects/1/devices');
  await page.getByRole('button', { name: 'Инженер', exact: true }).click();
  await page.getByRole('menuitem', { name: /Аккаунт$/ }).click();
  await expect(page.getByRole('heading', { name: 'Аккаунт', exact: true })).toBeVisible();
  await page.getByRole('radio', { name: 'Обзор', exact: true }).check();
  await page.getByRole('radio', { name: '100', exact: true }).check();
  await page.getByRole('button', { name: 'Сохранить настройки', exact: true }).click();
  await expect(page.getByText('Настройки сохранены', { exact: true })).toBeVisible();
  expect(writes).toEqual([{ startSection: 'overview', devicePageSize: 100, expectedUpdatedAt: null }]);
  await page.getByRole('link', { name: 'К рабочему месту', exact: true }).click();
  await expect(page).toHaveURL(/\/projects\/1\/overview$/);
  const list = page.waitForRequest(req => req.method() === 'GET' && new URL(req.url()).pathname === '/api/v2/projects/1/devices');
  await page.getByText('Устройства', { exact: true }).first().click();
  expect(new URL((await list).url()).searchParams.get('limit')).toBe('100');
  const explicit = page.waitForRequest(req => new URL(req.url()).pathname === '/api/v2/projects/1/devices');
  await page.goto('/projects/1/devices?limit=200&page=2');
  expect(Object.fromEntries(new URL((await explicit).url()).searchParams)).toMatchObject({ limit: '200', offset: '200' });
  await page.goto('/projects/1');
  await expect(page).toHaveURL(/\/projects\/1\/overview$/);
});

test('account revokes another session and exits after a password change', async ({ page }) => {
  const current = { id: 'afeabc01-038a-489e-a9b7-2c1a448d4fab', current: true, createdAt: stamp, expiresAt: stamp, userAgent: 'Firefox' };
  const laptop = { ...current, id: 'afeabc02-038a-489e-a9b7-2c1a448d4fab', current: false, userAgent: 'CLI synthetic session' };
  let items = [current, laptop];
  await page.route('**/api/v2/account/sessions?**', route => route.fulfill({ json: { items, total: items.length, limit: 10, offset: 0 } }));
  await page.route('**/api/v2/account/sessions/' + laptop.id, async route => {
    expect(route.request().method()).toBe('DELETE');
    items = [current];
    await route.fulfill({ status: 204 });
  });
  const currentPassword = 'synthetic-current-password', newPassword = 'synthetic-replacement-password';
  let submitted = false;
  await page.route('**/api/v2/account/password', async route => {
    expect(route.request().postDataJSON()).toEqual({ currentPassword, newPassword });
    submitted = true;
    await route.fulfill({ status: 204 });
  });
  await page.goto('/account');
  await expect(page.getByText('Текущая сессия', { exact: true })).toBeVisible();
  const other = page.getByRole('listitem').filter({ hasText: 'CLI synthetic session' });
  await other.getByRole('button', { name: /Завершить/ }).click();
  await page.getByRole('dialog', { name: 'Завершить сессию?' }).getByRole('button', { name: 'Завершить', exact: true }).click();
  await expect(other).toHaveCount(0);
  await expect(page.getByText('Текущая сессия', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Сменить пароль', exact: true }).click();
  const password = page.getByRole('dialog', { name: 'Смена пароля' });
  await password.getByLabel('Текущий пароль', { exact: true }).fill(currentPassword);
  await password.getByLabel('Новый пароль', { exact: true }).fill(newPassword);
  await password.getByLabel('Повторите новый пароль', { exact: true }).fill(newPassword);
  await page.setViewportSize({ width: 390, height: 900 });
  await password.getByRole('button', { name: 'Сменить пароль', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Войти', exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(submitted).toBe(true);
});

test('ordinary user cannot open the account administration route', async ({ page, state }) => {
  await page.goto('/admin/users');
  await expect(page.getByText('Требуются права администратора', { exact: true })).toBeVisible();
  expect(state.requests.filter(req => req.path.startsWith('/api/v2/admin/users'))).toEqual([]);
});

test('administrator creates an account and explicitly changes role and access', async ({ page, state }) => {
  state.role = 'admin';
  const admin = { ...user, role: 'admin' as const };
  const initial: AccountUserDto = { ...user, id: 2, username: 'Технолог', email: 'technologist@example.test' };
  let list = [admin, initial];
  await page.route('**/api/v2/admin/users?**', route => route.fulfill({ json: { items: list, total: list.length, limit: 15, offset: 0 } }));
  await page.route('**/api/v2/admin/users', async route => {
    const input = route.request().postDataJSON();
    expect(input).toEqual({ username: 'Новый инженер', email: 'new@example.test', password: 'synthetic-new-password', role: 'user' });
    const added = { ...initial, id: 3, username: input.username, email: input.email };
    list = [...list, added];
    await route.fulfill({ status: 201, json: added });
  });
  await page.route('**/api/v2/admin/users/2', async route => {
    const input = route.request().postDataJSON();
    expect(input).toEqual({ role: 'admin', isActive: false, expectedUpdatedAt: stamp });
    const result = { ...initial, role: 'admin' as const, isActive: false };
    list = list.map(row => row.id === 2 ? result : row);
    await route.fulfill({ json: result });
  });
  await page.goto('/admin/users');
  await expect(page.getByRole('heading', { name: 'Пользователи', exact: true })).toBeVisible();
  const own = page.getByRole('listitem').filter({ hasText: 'engineer@example.test' });
  await expect(own.getByRole('button', { name: 'Доступ и роль' })).toBeDisabled();
  await page.getByRole('button', { name: 'Создать пользователя' }).click();
  const add = page.getByRole('dialog', { name: 'Создать пользователя' });
  await add.getByLabel('Имя пользователя', { exact: true }).fill('Новый инженер');
  await add.getByLabel('Электронная почта', { exact: true }).fill('new@example.test');
  await add.getByLabel('Начальный пароль', { exact: true }).fill('synthetic-new-password');
  await add.getByRole('button', { name: 'Создать', exact: true }).click();
  await expect(page.getByText('new@example.test', { exact: true })).toBeVisible();
  const selected = page.getByRole('listitem').filter({ hasText: 'technologist@example.test' });
  await selected.getByRole('button', { name: 'Доступ и роль' }).click();
  const access = page.getByRole('dialog', { name: 'Доступ и роль' });
  await access.getByRole('radio', { name: 'Администратор', exact: true }).check();
  await access.getByRole('radio', { name: 'Отключён', exact: true }).check();
  await access.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(selected.getByText('Отключён', { exact: true })).toBeVisible();
  for (const width of [1440, 1280, 1024, 768, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(() => page.locator('.account-shell').evaluate(el => el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
});
