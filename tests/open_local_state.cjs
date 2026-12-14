module.exports = async function openLocalState(page) {
  if (await page.locator('.local-state-controls').isVisible()) return;
  if (await page.locator('.settings-panel').isVisible()) await page.locator('.settings-collapse').click();
  if (await page.locator('.analysis-panel').isHidden()) await page.locator('.activity-launcher').click();
  await page.locator('.insights-launcher').click();
};
