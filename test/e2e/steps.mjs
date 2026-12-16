import { expect } from '@playwright/test';

export async function goToStep(page, key) {
  const step = page.getByTestId('step-' + key);
  await step.click();
  await expect(step).toHaveAttribute('aria-current', 'step');
}

export async function addOffer(page, id) {
  const card = page.locator(`.result-item[data-offer-id="${id}"]`);
  const kind = await card.getAttribute('data-kind');
  await goToStep(page, kind === 'flight' || kind === 'hotel' ? kind : 'activity');
  await card.getByTestId('add-to-trip').click();
}

export async function openReview(page) {
  await goToStep(page, 'review');
  await expect(page.getByTestId('basket')).toBeVisible();
}
