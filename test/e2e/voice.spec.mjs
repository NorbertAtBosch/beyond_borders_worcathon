import { test, expect } from '@playwright/test';
import { installSpeechStub } from './speechStub.mjs';

function countAgent(page) {
  const counter = { n: 0 };
  page.on('request', (r) => {
    if (r.url().includes('/api/agent')) counter.n++;
  });
  return counter;
}

const instanceCount = (page) => page.evaluate(() => window.__speech.instances.length);

test.describe('voice input', () => {
  test('mic is hidden when speech recognition is unsupported', async ({ page }) => {
    await installSpeechStub(page, { supported: false });
    await page.goto('/');
    await expect(page.getByTestId('mic-button')).toHaveCount(0);
    await expect(page.getByTestId('voice-autosend')).toHaveCount(0);
    await page.getByTestId('chat-input').fill('A trip to Lisbon please');
    await page.getByTestId('chat-send').click();
    await expect(page.getByTestId('question-form')).toBeVisible();
  });

  test('first use shows the network notice; accept starts listening; notice not shown again', async ({ page }) => {
    await installSpeechStub(page);
    await page.goto('/');
    await page.getByTestId('mic-button').click();
    await expect(page.getByTestId('voice-notice')).toBeVisible();
    await expect(page.getByTestId('voice-notice')).toContainText('speech service');
    expect(await instanceCount(page)).toBe(0);
    await page.getByTestId('voice-notice-accept').click();
    await expect(page.getByTestId('mic-button')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('form.composer')).toHaveClass(/is-listening/);
    await expect(page.getByTestId('voice-status')).toContainText('Listening');
    await page.evaluate(() => window.__speech.end());
    await page.reload();
    await page.getByTestId('mic-button').click();
    await expect(page.getByTestId('voice-notice')).toHaveCount(0);
    await expect(page.getByTestId('mic-button')).toHaveAttribute('aria-pressed', 'true');
  });

  test('"Not now" closes the notice and returns focus to the mic', async ({ page }) => {
    await installSpeechStub(page);
    await page.goto('/');
    await page.getByTestId('mic-button').click();
    await page.getByTestId('voice-notice-dismiss').click();
    await expect(page.getByTestId('voice-notice')).toHaveCount(0);
    await expect(page.getByTestId('mic-button')).toBeFocused();
    expect(await instanceCount(page)).toBe(0);
  });

  test('interim text shows in the input; final text stays; no auto-send by default', async ({ page }) => {
    await installSpeechStub(page, { noticeAccepted: true });
    const agent = countAgent(page);
    await page.goto('/');
    const input = page.getByTestId('chat-input');
    await page.getByTestId('mic-button').click();
    await page.evaluate(() => window.__speech.say([{ text: 'a trip to', final: false }]));
    await expect(input).toHaveValue('a trip to');
    await expect(input).toHaveJSProperty('readOnly', true);
    await page.evaluate(() => window.__speech.say([{ text: 'A trip to Lisbon please', final: true }]));
    await page.evaluate(() => window.__speech.end());
    await expect(input).toHaveValue('A trip to Lisbon please');
    await expect(input).toHaveJSProperty('readOnly', false);
    await expect(page.getByTestId('mic-button')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByTestId('voice-status')).toContainText('Stopped listening');
    expect(agent.n).toBe(0);
  });

  test.describe('locale', () => {
    test.use({ locale: 'de-DE' });
    test('recognizer uses navigator.language', async ({ page }) => {
      await installSpeechStub(page, { noticeAccepted: true });
      await page.goto('/');
      await page.getByTestId('mic-button').click();
      const cfg = await page.evaluate(() => {
        const r = window.__speech.last;
        return { lang: r.lang, interim: r.interimResults, continuous: r.continuous };
      });
      expect(cfg).toEqual({ lang: 'de-DE', interim: true, continuous: false });
    });
  });

  test('second click and Escape stop listening', async ({ page }) => {
    await installSpeechStub(page, { noticeAccepted: true, autoSend: true });
    const agent = countAgent(page);
    await page.goto('/');
    const mic = page.getByTestId('mic-button');
    await mic.click();
    await expect(mic).toHaveAttribute('aria-pressed', 'true');
    await mic.click();
    await expect(mic).toHaveAttribute('aria-pressed', 'false');
    expect(await page.evaluate(() => window.__speech.last.stopped)).toBe(true);

    await mic.click();
    await expect(mic).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('chat-input').focus();
    await page.evaluate(() => window.__speech.say([{ text: 'A trip to Lisbon please', final: true }]));
    await page.keyboard.press('Escape');
    await expect(mic).toHaveAttribute('aria-pressed', 'false');
    expect(await page.evaluate(() => window.__speech.last.stopped)).toBe(true);
    await page.waitForTimeout(300);
    expect(agent.n).toBe(0);
  });

  test('auto-send submits a final transcript and flows into clarify and search', async ({ page }) => {
    await installSpeechStub(page, { noticeAccepted: true, autoSend: true });
    await page.goto('/');
    await expect(page.getByTestId('voice-autosend')).toBeChecked();
    await page.getByTestId('mic-button').click();
    await page.evaluate(() => window.__speech.say([{ text: 'A trip to Lisbon please', final: true }]));
    await page.evaluate(() => window.__speech.end());
    const form = page.getByTestId('question-form');
    await expect(form).toBeVisible();
    await expect(page.locator('.bubble--user').first()).toContainText('A trip to Lisbon please');
    await form.locator('input[type=date]').fill('2027-03-10');
    await form.locator('input[type=number]').fill('2');
    await page.getByTestId('send-answers').click();
    await expect(page.getByTestId('result-item').first()).toBeVisible();
    await expect(page.locator('.chat-col').getByTestId('mic-button')).toHaveCount(1);
  });

  test('auto-send checkbox persists', async ({ page }) => {
    await installSpeechStub(page);
    await page.goto('/');
    await page.getByTestId('voice-autosend').check();
    await page.reload();
    await expect(page.getByTestId('voice-autosend')).toBeChecked();
  });

  test('permissions API reporting denied disables the mic before any click', async ({ page }) => {
    await installSpeechStub(page, { noticeAccepted: true });
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'permissions', {
        value: { query: async () => ({ state: 'denied' }) },
        configurable: true,
      });
    });
    await page.goto('/');
    const mic = page.getByTestId('mic-button');
    await expect(mic).toHaveAttribute('aria-disabled', 'true');
    await expect(mic).toHaveAttribute('title', /blocked/);
    await mic.click({ force: true });
    expect(await instanceCount(page)).toBe(0);
  });

  test('Escape closes the notice and returns focus to the mic', async ({ page }) => {
    await installSpeechStub(page);
    await page.goto('/');
    await page.getByTestId('mic-button').click();
    await expect(page.getByTestId('voice-notice')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('voice-notice')).toHaveCount(0);
    await expect(page.getByTestId('mic-button')).toBeFocused();
  });

  test('accepting the notice keeps focus so Escape stops listening', async ({ page }) => {
    await installSpeechStub(page);
    await page.goto('/');
    await page.getByTestId('mic-button').click();
    await page.getByTestId('voice-notice-accept').click();
    await expect(page.getByTestId('mic-button')).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('mic-button')).toHaveAttribute('aria-pressed', 'false');
  });

  test('permission denied disables the mic with a reason', async ({ page }) => {
    await installSpeechStub(page, { noticeAccepted: true });
    await page.goto('/');
    const mic = page.getByTestId('mic-button');
    await mic.click();
    await page.evaluate(() => window.__speech.fail('not-allowed'));
    await expect(mic).toHaveAttribute('aria-disabled', 'true');
    await expect(mic).toHaveAttribute('title', /blocked/);
    await expect(page.getByTestId('voice-message')).toContainText('Microphone access is blocked');
    await expect(page.getByTestId('voice-status')).toContainText('blocked');
    const before = await instanceCount(page);
    await mic.click({ force: true });
    expect(await instanceCount(page)).toBe(before);
  });

  test('mic is disabled while the agent is thinking', async ({ page }) => {
    await installSpeechStub(page, { noticeAccepted: true });
    await page.route('**/api/agent', async (route) => {
      await new Promise((r) => setTimeout(r, 500));
      await route.continue();
    });
    await page.goto('/');
    await page.getByTestId('chat-input').fill('A trip to Lisbon please');
    await page.getByTestId('chat-send').click();
    await expect(page.locator('.chat-col').getByTestId('mic-button')).toBeDisabled();
  });

  test('reduced motion keeps a static listening ring', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await installSpeechStub(page, { noticeAccepted: true });
    await page.goto('/');
    const mic = page.getByTestId('mic-button');
    await mic.click();
    await expect(mic).toHaveAttribute('aria-pressed', 'true');
    const name = await mic.evaluate((n) => getComputedStyle(n).animationName);
    expect(name).toBe('none');
  });
});
