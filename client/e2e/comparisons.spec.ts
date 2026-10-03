import { test,expect } from './fixture';
for (const width of [1440,1280,1024,768]) test(`page comparison with incomplete extraction at ${width}px`,async({page},testInfo)=>{
  await page.setViewportSize({width,height:1000});await page.goto('/projects/1/documents');
  await page.getByRole('button',{name:'История версий: PDF 0001',exact:true}).click();
  await expect(page).toHaveURL(/documents\/5/);await page.getByRole('button',{name:'Отчёт сравнения версии 2',exact:true}).click();
  const report=page.getByRole('dialog',{name:'Сравнение: v1 → v2',exact:true});
  await expect(report.getByText('Частичное сравнение',{exact:true})).toBeVisible();await expect(report.locator('pre').filter({hasText:'30.09.2026'})).toBeVisible();
  await expect(report.locator('pre').filter({hasText:'01.10.2026'})).toBeVisible();await expect(report.getByText('Страница 2: возможно скан. OCR не выполнялся.')).toBeVisible();
  const selector=report.getByRole('combobox',{name:'Страница сравнения'});await selector.focus();await selector.press('ArrowDown');
  await expect(selector).toHaveAttribute('aria-expanded','true');
  await expect(page.locator('.ant-select-dropdown:visible .ant-select-item-option-active')).toHaveText('1 · изменена');
  await selector.press('ArrowDown');
  await expect(page.locator('.ant-select-dropdown:visible .ant-select-item-option-active')).toHaveText('2 · неполное извлечение');
  await selector.press('Enter');
  await expect(report.getByText('Текст этой страницы извлечён не полностью. Ниже показана только доступная часть.')).toBeVisible();await expect(report.getByText('Штамп 24 В',{exact:true})).toBeVisible();
  expect(await report.evaluate(element=>element.scrollWidth<=element.clientWidth)).toBe(true);await page.screenshot({path:testInfo.outputPath(`comparison-${width}.png`),animations:'disabled',fullPage:true});
});
