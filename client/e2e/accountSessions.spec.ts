import { test, expect } from './fixture';

test('logout asks the server to end the current session and retries an unconfirmed response', async ({ page }) => {
  const attempts: string[] = [];
  await page.route('**/api/auth/logout', async route => {
    attempts.push(route.request().headers().authorization ?? '');
    if (attempts.length === 1) {
      await route.fulfill({ status: 503, json: { error: { message: 'Не удалось подтвердить выход' } } });
    } else {
      await route.fulfill({ json: { message: 'Выход выполнен успешно' } });
    }
  });
  await page.goto('/projects/1/overview');
  await page.getByRole('button', { name: 'Инженер', exact: true }).click();
  await page.getByRole('menuitem', { name: /Выйти$/ }).click();
  await expect(page.getByText('Не удалось подтвердить выход', { exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => Boolean(localStorage.getItem('token')))).toBe(true);
  await page.getByRole('button', { name: 'Повторить', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Войти', exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
  await expect.poll(() => page.evaluate(() => localStorage.getItem('token'))).toBeNull();
  expect(attempts).toEqual(['Bearer test-token', 'Bearer test-token']);
});
