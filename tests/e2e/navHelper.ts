import type { Page } from '@playwright/test';

/**
 * Navigates between primary tabs via the real user flow:
 * - Inside an immersive mobile Theater stage (where Stage 6C dismisses the bottom Dock to
 *   eliminate the double-chin), first taps `btn-theater-back-lobby` ("‹ 书案") to return to
 *   the Theater Lobby so the floating Dock slides back in, then clicks the target tab.
 * - When returning to `tab-theater` in legacy tests that expect the active stage directly,
 *   taps `btn-lobby-continue-lead` ("推门续写") if currently in the Lobby.
 * - When navigating to `tab-tavern` in legacy tests that expect the classic 6-shelf list view
 *   directly (where Stage 6D defaults to the Full-3D Workbench), taps `workshop-view-list` ("清单").
 */
export async function clickMainTab(
  page: Page,
  tabId: string,
  enterStageIfLobby = true,
  preferClassicWorkshopList = true,
): Promise<void> {
  const tab = page.getByTestId(tabId);
  if (!(await tab.isVisible())) {
    const backLobby = page.getByTestId('btn-theater-back-lobby');
    if (await backLobby.isVisible()) {
      await backLobby.click();
    }
  }
  await tab.click();
  if (tabId === 'tab-theater' && enterStageIfLobby) {
    const continueLead = page.getByTestId('btn-lobby-continue-lead');
    if (await continueLead.isVisible()) {
      await continueLead.click();
    }
  }
  if (tabId === 'tab-tavern' && preferClassicWorkshopList) {
    const listToggle = page.getByTestId('workshop-view-list');
    await listToggle.waitFor({ state: 'visible', timeout: 8000 }).catch(() => {});
    if ((await listToggle.isVisible()) && (await listToggle.getAttribute('aria-pressed')) !== 'true') {
      await listToggle.click();
    }
  }
}
