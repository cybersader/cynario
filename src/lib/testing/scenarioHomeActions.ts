/**
 * Scenario Home keeps its AI actions in a collapsed "Use with AI" group, and on
 * narrow screens the groups sit behind "More ways to work". Browser gates that
 * use those actions open the same disclosures a person would.
 */
import type { Page } from 'playwright';

export async function revealScenarioHomeAiActions(page: Page): Promise<void> {
  const actions = page.locator('section[aria-labelledby="scenario-actions-heading"]');
  await actions.waitFor({ state: 'visible' });
  const more = actions.getByRole('button', { name: 'More ways to work' });
  if ((await more.isVisible()) && (await more.getAttribute('aria-expanded')) !== 'true') {
    await more.click();
  }
  const summary = actions.locator('summary[aria-label="Use with AI"]');
  await summary.waitFor({ state: 'visible' });
  const open = await summary.evaluate(
    (element) => (element.parentElement as HTMLDetailsElement).open
  );
  if (!open) await summary.click();
}
