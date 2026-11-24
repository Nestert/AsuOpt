import { test, expect } from './fixture';
import type { OperationsStatus } from '../../server/src/contracts/operations';

test('shows backup age, recovery and partial readiness to an admin only', async ({ page, state }) => {
  state.role = 'admin';
  let requests = 0;
  const checkedAt = '2026-11-24T07:00:00.000Z';
  const data: OperationsStatus = {
    checkedAt,
    readiness: { status: 'not_ready', checkedAt, checks: [
      { name: 'schema', code: 'OK', ready: true },
      { name: 'pdf_worker', code: 'PDF_WORKER_UNAVAILABLE', ready: false },
    ] },
    jobs: { status: 'available', counts: { queued: 2, running: 1, failed: 1, completed: 12, cancelled: 0, cancel_requested: 0 } },
    backup: {
      status: 'available', backupMaxAgeHours: 24, restoreMaxAgeHours: 720, generatedAt: checkedAt,
      snapshot: { status: 'stale', createdAt: '2026-11-20T10:00:00.000Z', checkedAt, files: 12 },
      restore: { status: 'fresh', restoredAt: checkedAt, checkedAt, files: 8, matchesLatest: true },
    },
  };
  await page.route('**/api/v2/admin/operations', route => {
    requests++;
    return route.fulfill({ json: data });
  });
  await page.goto('/admin/operations');
  await expect(page.getByRole('heading', { name: 'Состояние сервиса' })).toBeVisible();
  await expect(page.getByText('PDF_WORKER_UNAVAILABLE', { exact: true })).toBeVisible();
  await expect(page.getByText('Просрочена', { exact: true })).toBeVisible();
  await expect(page.getByText('Восстановление подтверждено', { exact: true })).toBeVisible();
  await expect(page.getByText('Использована указанная резервная копия')).toBeVisible();
  await page.getByRole('button', { name: 'Обновить' }).click();
  await expect.poll(() => requests).toBe(2);
  state.role = 'user';
  await page.reload();
  await expect(page).toHaveURL(/\/account$/);
  expect(requests).toBe(2);
});
