// Complete the first-use form with synthetic answers in a test browser.
module.exports = async function completeTestCheckIn(page) {
  await page.locator('#daily-sleep').fill('8');
  await page.locator('[name="daily-feeling"][value="good"]').check();
  await page.locator('.daily-checkin-save').click();
  await page.locator('.daily-checkin-overlay').waitFor({state:'hidden'});
};
