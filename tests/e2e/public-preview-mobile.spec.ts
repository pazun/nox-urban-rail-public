import {expect,test} from '@playwright/test';
test('mobile preview reports subset scope and readable updates', async({page})=>{
  await page.goto('/coverage/updates');
  await expect(page.getByRole('heading',{name:'Coverage & updates'})).toBeVisible();
  await expect(page.getByText(/public source preview, not the full production atlas/)).toBeVisible();
  const widths=await page.evaluate(()=>({body:document.documentElement.scrollWidth,view:innerWidth}));
  expect(widths.body).toBeLessThanOrEqual(widths.view+1);
});
