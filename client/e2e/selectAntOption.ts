import { expect,type Page } from '@playwright/test';

/** Follow the active accessible option; clicking virtual rows can scroll them out of the DOM. */
export async function selectOpenAntOption(page:Page,text:string){
 const input=page.locator('input[role="combobox"][aria-expanded="true"]');
 await expect(input).toHaveCount(1);
 await expect(input).toHaveAttribute('aria-activedescendant',/.+/);
 for(let step=0;step<100;step++){
  const active=await input.getAttribute('aria-activedescendant');
  const label=active?await page.locator('[id="'+active+'"]').getAttribute('aria-label'):null;
  if(label?.includes(text)){await input.press('Enter');return;}
  await input.press('ArrowDown');
 }
 throw new Error('В загруженных вариантах не найдена опция: '+text);
}
