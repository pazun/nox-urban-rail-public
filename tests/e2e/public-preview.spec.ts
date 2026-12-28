import { expect, test } from '@playwright/test';
import { signIn } from './helpers.ts';

test('home, source-specific coverage and updates work in the local preview',async({page})=>{
  await page.goto('/');
  await expect(page.getByRole('heading',{name:'Where are you riding?'})).toBeVisible();
  await page.getByRole('link',{name:'Coverage',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Coverage',exact:true})).toBeVisible();
  await expect(page.getByText(/Public source preview: only bundled/)).toBeVisible();
  await page.getByLabel('Filter networks').fill('aalborg');
  await page.getByRole('link',{name:'Aalborg',exact:true}).click();
  await expect(page).toHaveURL(/\/aalborg$/);
  await expect(page.getByRole('application')).toBeVisible();
  await page.goto('/coverage/updates');
  await expect(page.getByRole('heading',{name:'Coverage & updates'})).toBeVisible();
  await expect(page.getByText(/public source preview, not the full production atlas/)).toBeVisible();
  await expect(page.locator('.update-item')).toHaveCount(0);
});
test('local editor is available after sign-in',async({page})=>{
  await signIn(page);
  await expect(page.getByRole('heading',{name:'Networks'})).toBeVisible();
  await expect(page.getByText('Aalborg',{exact:true}).first()).toBeVisible();
});
