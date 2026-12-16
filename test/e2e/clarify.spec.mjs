import { test, expect } from '@playwright/test';

test.describe('chat and clarification', () => {
  test('clarify, answer, summary, search, results', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('chat-input').fill('A trip to Lisbon please');
    await page.getByTestId('chat-send').click();

    const form = page.getByTestId('question-form');
    await expect(form).toBeVisible();
    await form.locator('input[type=date]').fill('2027-03-10');
    await form.locator('input[type=number]').fill('2');
    await page.getByTestId('send-answers').click();

    await expect(page.getByTestId('summary')).toContainText('Lisbon');
    await page.getByTestId('search-button').click();
    await expect(page.getByTestId('result-item').first()).toBeVisible();
    await expect(page.getByTestId('map')).toBeVisible();
    await expect(page.getByTestId('add-to-trip').first()).toBeVisible();
  });

  test('forced error shows banner; Retry succeeds when the error was one-shot', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('chat-input').fill(`__force_error_once__ ${Date.now()}`);
    await page.getByTestId('chat-send').click();
    await expect(page.getByTestId('error-banner')).toContainText(/try again|rephrase/i);
    await page.getByTestId('retry').click();
    await expect(page.getByTestId('error-banner')).toHaveCount(0);
    await expect(page.getByTestId('question-form')).toBeVisible();
  });

  test('persistent error keeps the banner; start over recovers', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('chat-input').fill('__force_error__');
    await page.getByTestId('chat-send').click();
    await expect(page.getByTestId('error-banner')).toBeVisible();
    await page.getByTestId('retry').click();
    await expect(page.getByTestId('error-banner')).toBeVisible();

    await page.getByTestId('start-over').click();
    await expect(page.getByTestId('error-banner')).toHaveCount(0);
    await page.getByTestId('chat-input').fill('Lisbon trip');
    await page.getByTestId('chat-send').click();
    await expect(page.getByTestId('question-form')).toBeVisible();
  });

  test('reload keeps the clarify form, then the summary and search button', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('chat-input').fill('A trip to Lisbon please');
    await page.getByTestId('chat-send').click();
    await expect(page.getByTestId('question-form')).toBeVisible();
    await page.reload();
    const form = page.getByTestId('question-form');
    await expect(form).toBeVisible();
    await form.locator('input[type=date]').fill('2027-03-10');
    await form.locator('input[type=number]').fill('2');
    await page.getByTestId('send-answers').click();
    await expect(page.getByTestId('summary')).toContainText('Lisbon');
    await page.reload();
    await expect(page.getByTestId('summary')).toContainText('Lisbon');
    await expect(page.getByTestId('search-button')).toBeVisible();
  });
});
