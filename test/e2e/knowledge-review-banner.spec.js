'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');

const ROOT = path.join(__dirname, '..', '..');

test('Knowledge Base shows review actions only while the selected record requires review', async () => {
  test.setTimeout(90_000);
  const profile = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'cx-kb-review-')));
  const bootstrap = path.join(profile, 'bootstrap.cjs');
  let app;
  try {
    await fs.writeFile(
      bootstrap,
      `const { app } = require('electron');
app.setPath('userData', ${JSON.stringify(profile)});
app.setPath('temp', ${JSON.stringify(profile)});
app.setAppPath(${JSON.stringify(ROOT)});
require(${JSON.stringify(path.join(ROOT, 'src/main.js'))});
`
    );
    app = await electron.launch({
      args: [bootstrap, '--no-sandbox', '--disable-gpu'],
      env: { ...process.env, NODE_ENV: 'test', CODEXOMICS_E2E: '1' },
    });
    let genome;
    await expect
      .poll(() => {
        genome = app.windows().find(page => new URL(page.url()).pathname.endsWith('/renderer/index.html'));
        return Boolean(genome);
      })
      .toBe(true);
    await genome.waitForFunction(() => Boolean(window.electronAPI?.upsertLongTermMemory));
    const call = (method, args = {}) =>
      genome.evaluate(([name, options]) => window.electronAPI[name](options), [method, args]);
    const upsert = async entry => {
      const result = await call('upsertLongTermMemory', {
        domain: 'knowledge',
        scope: 'global',
        entryType: 'finding',
        forceNew: true,
        ...entry,
      });
      expect(result.success).toBe(true);
      return result.memory;
    };
    const extracted = await upsert({
      title: 'Example extracted note',
      content: 'Example source-backed note.',
      summary: 'Example extracted note summary.',
      actor: 'assistant',
      writeMode: 'semi_auto',
      provenance: { sourceKind: 'chat', documentTitle: 'Example source' },
    });
    expect(extracted.status).toBe('ai_extracted');
    const verified = await upsert({
      title: 'Example manual note',
      content: 'Example manual text.',
      actor: 'user',
    });
    expect(verified.status).toBe('verified');

    expect(await call('openKnowledgeBaseManager')).toMatchObject({ success: true });
    let kb;
    await expect
      .poll(() => {
        kb = app.windows().find(page => new URL(page.url()).pathname.endsWith('/knowledge-base.html'));
        return Boolean(kb);
      })
      .toBe(true);
    const banner = kb.locator('#kbReviewBanner');
    const select = async title => {
      await kb.locator('#kbListContainer').getByText(title, { exact: true }).click();
      await expect(kb.locator('#kbDetailHeading')).toHaveText(title);
    };
    const assertHidden = async () => {
      await expect(banner).toBeHidden();
      await expect(banner).toHaveCSS('display', 'none');
      await expect(banner.locator('button')).toHaveCount(0);
      await expect(banner).toBeEmpty();
    };
    const assertPending = async (approve, reject) => {
      await expect(banner).toBeVisible();
      await expect(banner).toHaveCSS('display', 'flex');
      await expect(banner.getByRole('button', { name: approve, exact: true })).toBeVisible();
      await expect(banner.getByRole('button', { name: reject, exact: true })).toBeVisible();
    };
    const assertVerified = async () => {
      await expect(kb.locator('#kbDetailBody .kb-meta-strip .status-verified')).toHaveText('Verified');
      await expect(kb.locator('#kbCountPending')).toHaveText('0');
      await assertHidden();
    };
    const get = async id => (await call('getLongTermMemory', { domain: 'knowledge', id })).memory;

    await select(extracted.title);
    await assertPending('Mark Verified', 'Reject');
    await expect(banner).toContainText('AI Extracted');
    await expect(kb.locator('#kbCountPending')).toHaveText('1');
    await select(verified.title);
    await assertHidden();
    await select(extracted.title);
    await assertPending('Mark Verified', 'Reject');
    await banner.getByRole('button', { name: 'Mark Verified', exact: true }).click();
    await assertVerified();
    expect(await get(extracted.id)).toMatchObject({
      status: 'verified',
      pendingUpdate: null,
      provenance: extracted.provenance,
      content: extracted.content,
    });
    await expect(kb.locator('#kbDetailBody .kb-provenance-box')).toContainText('Example source');

    // An already verified note can still have a genuinely pending update.
    const propose = async summary => {
      const result = await upsert({
        id: extracted.id,
        actor: 'assistant',
        writeMode: 'semi_auto',
        summary,
        content: summary,
        changeNote: 'Example proposal',
      });
      expect(result).toMatchObject({ status: 'verified' });
      expect(result.pendingUpdate).toBeTruthy();
      await kb.locator('#kbRefreshBtn').click();
      await assertPending('Approve Update', 'Reject Update');
      await expect(banner).toContainText(summary);
      await expect(kb.locator('#kbCountPending')).toHaveText('1');
    };
    await propose('First proposed note');
    await banner.getByRole('button', { name: 'Reject Update', exact: true }).click();
    await assertVerified();
    expect(await get(extracted.id)).toMatchObject({
      status: 'verified',
      content: extracted.content,
      pendingUpdate: null,
    });
    await propose('Second proposed note');
    await banner.getByRole('button', { name: 'Approve Update', exact: true }).click();
    await assertVerified();
    expect(await get(extracted.id)).toMatchObject({
      status: 'verified',
      summary: 'Second proposed note',
      pendingUpdate: null,
    });

    // The emptied Review Inbox must not retain prior actions either.
    await kb.locator('[data-kb-view="pending"]').click();
    await expect(kb.locator('#kbDetailHeading')).toHaveText('Select or create a knowledge entry');
    await assertHidden();
  } finally {
    if (app) await app.close();
    await fs.rm(profile, { recursive: true, force: true });
  }
});
