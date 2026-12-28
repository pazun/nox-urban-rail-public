import { expect, type Locator, type Page } from '@playwright/test';
import { TEST_EDITOR } from '../../playwright.config.ts';

export async function signIn(page: Page) {
  await page.goto('/admin'); await page.getByLabel('Username').fill(TEST_EDITOR.username); await page.getByLabel('Password').fill(TEST_EDITOR.password); await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Networks' })).toBeVisible();
}
/** Position of a drawn station symbol on screen, found through its label. */
export async function at(canvas: Locator, x: number, y: number) { const b = (await canvas.boundingBox())!; return { x: b.x + x, y: b.y + y }; }
export async function noErrors(page: Page, f: () => Promise<void>) { const bad: string[] = []; page.on('pageerror', (e) => bad.push(String(e))); page.on('console', (m) => { if (m.type() === 'error' && !/tiles\.openfreemap|Failed to load resource|401/.test(m.text())) bad.push(m.text()); }); await f(); expect(bad).toEqual([]); }
