'use strict';

const { expect } = require('@playwright/test');

module.exports = async function settingsDocument(app) {
  let page;
  await expect.poll(() => {
    page = app.windows().find(candidate => new URL(candidate.url()).searchParams.has('settingsDocument'));
    return Boolean(page);
  }).toBe(true);
  await page.waitForFunction(() => window.settingsCenter?.isOpen);
  return page;
};
