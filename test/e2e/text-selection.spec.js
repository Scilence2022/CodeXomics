'use strict';

const settingsDocument = require('./settings-document');

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');

const APP_ROOT = path.join(__dirname, '..', '..');

async function dragBetween(page, from, to, useCenter = false) {
  await from.scrollIntoViewIfNeeded();
  const start = await from.boundingBox();
  const end = await to.boundingBox();
  await page.mouse.move(start.x + (useCenter ? start.width / 2 : 2), start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(end.x + (useCenter ? end.width / 2 : end.width - 2), end.y + end.height / 2, { steps: 10 });
  await page.mouse.up();
}

test('workspace scopes text editing and preserves coordinate-based sequence copy', async () => {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'codexomics-selection-'));
  let app;
  try {
    const sequence = 'ACGTAAATGCCATGTA'.repeat(1024);
    const fixture = path.join(profile, 'selection.gbk');
    await fs.writeFile(
      fixture,
      [
        'LOCUS       SELECTION                16384 bp    DNA     linear   UNK 01-JAN-2000',
        'FEATURES             Location/Qualifiers',
        '     gene            2..12',
        '                     /gene="fixture_gene"',
        '                     /locus_tag="fixture_001"',
        'ORIGIN',
        sequence
          .match(/.{1,60}/g)
          .map((line, i) => `        ${i * 60 + 1} ${line}`)
          .join('\n'),
        '//',
        '',
      ].join('\n')
    );
    const bootstrap = path.join(profile, 'bootstrap.cjs');
    await fs.writeFile(
      bootstrap,
      `const { app } = require('electron');
app.setPath('userData', ${JSON.stringify(profile)});
app.setPath('temp', ${JSON.stringify(profile)});
app.setAppPath(${JSON.stringify(APP_ROOT)});
require(${JSON.stringify(path.join(APP_ROOT, 'src/main.js'))});
`
    );
    app = await electron.launch({
      args: [bootstrap, '--no-sandbox', '--disable-gpu', fixture],
      env: { ...process.env, NODE_ENV: 'test', CODEXOMICS_E2E: '1' },
    });

    let view;
    await expect
      .poll(() => {
        view = app.windows().find(page => new URL(page.url()).pathname.endsWith('/renderer/index.html'));
        return Boolean(view);
      })
      .toBe(true);
    await expect.poll(() => view.evaluate(() => window.genomeBrowser?.currentChromosome)).toBe('SELECTION');

    let chat;
    await expect
      .poll(() => {
        chat = app.windows().find(page => new URL(page.url()).pathname.endsWith('/renderer/workspace-chat.html'));
        return Boolean(chat);
      })
      .toBe(true);
    const setChatVisible = ({ visible }) =>
      (window.ipcRenderer || window.electronAPI.ipcRenderer).invoke('workspace-chat:set-visible', { visible });

    // Use Electron's actual menu callbacks on every platform. Playwright sends DOM
    // key events to WebContentsView, which can bypass native menu accelerators.
    const edit = (label, menuName = 'Edit') =>
      app.evaluate(
        // Electron executes menu roles against the focused webContents, so
        // pass it like Menu._executeCommand does instead of a stub event.
        ({ Menu, BrowserWindow, webContents }, { label, menuName }) => {
          const menu = Menu.getApplicationMenu().items.find(item => item.label.startsWith(menuName));
          const item = menu.submenu.items.find(entry => entry.label === label);
          if (!item.enabled) throw Error('Disabled edit command ' + label);
          if (process.platform === 'darwin' && item.role === 'selectall') {
            Menu.sendActionToFirstResponder('selectAll:');
            return;
          }
          item.click(item, BrowserWindow.getFocusedWindow(), webContents.getFocusedWebContents());
        },
        { label, menuName }
      );
    const selectedText = (page = view) => page.evaluate(() => window.getSelection().toString());
    // Menu edit commands reach an auxiliary view only while it holds webContents
    // focus, so focus the target view explicitly and verify it landed before
    // menu-driven steps. getURL() keeps the query string, so compare pathnames.
    const focusedPathname = () =>
      app.evaluate(({ webContents }) => {
        const focused = webContents.getFocusedWebContents();
        try {
          return focused ? new URL(focused.getURL()).pathname : null;
        } catch {
          return null;
        }
      });
    const focusView = async page => {
      await page.bringToFront();
      await expect.poll(focusedPathname).toBe(new URL(page.url()).pathname);
    };
    // Capture the exact text sent to the clipboard without modifying the desktop clipboard.
    const stubClipboard = page =>
      page.evaluate(() => {
        navigator.clipboard.writeText = async text => {
          window.copiedText = text;
        };
      });
    await stubClipboard(view);
    await stubClipboard(chat);
    const clipboardText = (page = view) => page.evaluate(() => window.copiedText?.trim());

    const search = view.locator('#searchInput');
    await search.fill('fixture_gene');
    await search.evaluate(input => input.setSelectionRange(0, 0));
    await edit('Select All');
    await expect.poll(() => search.evaluate(input => [input.selectionStart, input.selectionEnd])).toEqual([0, 12]);
    await edit('Copy');
    await expect.poll(clipboardText).toBe('fixture_gene');

    await search.evaluate(input => input.setSelectionRange(0, 0));
    const trackTitle = view.locator('#genomeViewer .track-title').first();
    await dragBetween(view, trackTitle, trackTitle);
    await expect.poll(selectedText).toBe('');
    await edit('Select All');
    await expect.poll(selectedText).toBe('');

    await view.evaluate(() => {
      const genome = window.genomeBrowser;
      genome.populateGeneDetails(genome.currentAnnotations.SELECTION[0]);
      genome.uiManager.revealSidebarPanel('geneDetailsSection');
      genome.showGeneDetailsPanel();
    });
    const locusTag = view
      .locator('#geneDetailsContent .gene-attribute-value')
      .getByText('fixture_001', { exact: true });
    await locusTag.focus();
    await edit('Select All');
    await expect.poll(selectedText).toBe('fixture_001');
    await edit('Copy');
    await expect.poll(clipboardText).toBe('fixture_001');

    await chat.evaluate(setChatVisible, { visible: true });
    // Docking the ChatBox resizes the genome view; wait for the layout to stop
    // changing so pixel-based drags measure the settled layout on both pages.
    const waitForGenomeLayout = async () => {
      let genomeWidth = 0;
      await expect
        .poll(async () => {
          const current = await view.evaluate(() => window.innerWidth);
          const settled = current === genomeWidth;
          genomeWidth = current;
          return settled;
        })
        .toBe(true);
    };
    await waitForGenomeLayout();
    const welcome = chat.locator('#chatMessages .welcome-hero-text h3');
    await dragBetween(chat, welcome, welcome);
    await expect.poll(() => selectedText(chat)).toBe('');
    await chat.evaluate(() => {
      window.genomeBrowser.chatManager.displayChatMessage(
        'A copyable reply with **formatted text**.',
        'assistant',
        null,
        'selection-reply'
      );
    });
    const reply = chat.locator('#selection-reply p');
    const strong = reply.locator('strong');
    await chat.evaluate(() => {
      const chatManager = window.genomeBrowser.chatManager;
      chatManager.showThinkingProcess = true;
      chatManager.addThinkingMessage('Layout comparison');
    });
    const messageLayout = await chat.locator('#selection-reply').evaluate(messageText => {
      const messageBounds = messageText.getBoundingClientRect();
      const activityBounds = document.querySelector('.thinking-process').getBoundingClientRect();
      const copyButton = messageText.parentElement.querySelector('.copy-message-btn');
      const copyBounds = copyButton.getBoundingClientRect();
      return {
        widthDifference: Math.abs(messageBounds.width - activityBounds.width),
        copyPosition: getComputedStyle(copyButton.parentElement).position,
        copyInsideMessage:
          copyBounds.left >= messageBounds.left &&
          copyBounds.top >= messageBounds.top &&
          copyBounds.right <= messageBounds.right &&
          copyBounds.bottom <= messageBounds.bottom,
      };
    });
    expect(messageLayout.widthDifference).toBeLessThan(1);
    expect(messageLayout.copyPosition).toBe('absolute');
    expect(messageLayout.copyInsideMessage).toBe(true);
    await chat.locator('#selection-reply').hover();
    await chat.locator('#selection-reply').locator('..').locator('.copy-message-btn').click();
    await expect.poll(() => clipboardText(chat)).toBe('A copyable reply with formatted text.');
    await reply.scrollIntoViewIfNeeded();
    // A wrapped paragraph's bounding-box midpoint can land on the second line.
    const dragStart = await reply.evaluate(paragraph => {
      const firstCharacter = document.createRange();
      firstCharacter.setStart(paragraph.firstChild, 0);
      firstCharacter.setEnd(paragraph.firstChild, 1);
      const rect = firstCharacter.getBoundingClientRect();
      return { x: rect.left + 1, y: rect.top + rect.height / 2 };
    });
    const dragEnd = await strong.evaluate(element => {
      const lastLine = Array.from(element.getClientRects()).at(-1);
      return { x: lastLine.right - 2, y: lastLine.top + lastLine.height / 2 };
    });
    await chat.mouse.move(dragStart.x, dragStart.y);
    await chat.mouse.down();
    await chat.mouse.move(dragEnd.x, dragEnd.y, { steps: 10 });
    await chat.mouse.up();
    await expect.poll(() => selectedText(chat)).toMatch(/^A .+/);
    await chat.locator('#selection-reply').focus();
    await focusView(chat);
    await expect(chat.locator('#selection-reply')).toBeFocused();
    await edit('Select All');
    await expect
      .poll(() =>
        chat.evaluate(() => ({
          tag: document.activeElement.id,
          scope: document.activeElement.hasAttribute('data-selectable-text'),
          selection: window.getSelection().toString().trim(),
        }))
      )
      .toEqual({ tag: 'selection-reply', scope: true, selection: 'A copyable reply with formatted text.' });
    await focusView(chat);
    await edit('Copy');
    await expect.poll(() => clipboardText(chat)).toBe('A copyable reply with formatted text.');
    await chat.evaluate(setChatVisible, { visible: false });
    await waitForGenomeLayout();
    // Hand webContents focus back so later menu edits target the genome view.
    await focusView(view);
    // Give the re-rendered sequence viewport two animation frames to settle.
    await view.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));

    const bottom = view.locator('#sequenceContent');
    const lines = bottom.locator('.sequence-line-group');
    const bases = '.main-strand-row .sequence-bases span[data-position]';
    const from = lines.nth(0).locator(bases).nth(2);
    const to = lines.nth(1).locator(bases).nth(6);
    await expect(to).toBeVisible();
    const start = Number(await from.getAttribute('data-position'));
    const end = Number(await to.getAttribute('data-position'));
    await dragBetween(view, from, to, true);
    await expect
      .poll(() => view.evaluate(() => window.genomeBrowser.currentSequenceSelection))
      .toMatchObject({
        start: start + 1,
        end: end + 1,
        length: end - start + 1,
        source: 'sequence-track',
      });
    await expect.poll(selectedText).toBe('');
    await edit('Copy');
    await expect.poll(clipboardText).toBe(sequence.slice(start, end + 1));

    const renderedSequence = bottom.locator('.virtual-viewport');
    await expect(renderedSequence).toHaveCount(1);
    await bottom.evaluate(panel => {
      panel.scrollTop = panel.scrollHeight;
    });
    await expect(bottom.locator(`${bases}[data-position="${start}"]`)).toHaveCount(0);
    await bottom.evaluate(panel => {
      panel.scrollTop = 0;
    });
    await expect(from).toHaveClass(/sequence-selected/);
    const copyButton = view.locator('#copySequenceHeaderBtn');
    await copyButton.click();
    await expect.poll(clipboardText).toBe(sequence.slice(start, end + 1));

    const complements = { A: 'T', C: 'G', G: 'C', T: 'A' };
    const reverseComplement = sequence
      .slice(start, end + 1)
      .split('')
      .reverse()
      .map(base => complements[base])
      .join('');
    await copyButton.click({ modifiers: ['Shift'] });
    await expect.poll(clipboardText).toBe(reverseComplement);

    await view.evaluate(() => window.settingsCenter.open('blast'));
    const settingsPage = await settingsDocument(app);
    const settingsTitle = settingsPage.locator('#settingsCenterTitle');
    await dragBetween(settingsPage, settingsTitle, settingsTitle);
    await expect.poll(() => selectedText(settingsPage)).toBe('');
    const settingsSearch = settingsPage.locator('#settingsCenterSearch');
    await focusView(settingsPage);
    await settingsSearch.fill('BLAST');
    await settingsSearch.evaluate(input => input.setSelectionRange(0, 0));
    await edit('Select All');
    await expect.poll(() => settingsSearch.evaluate(input => input.selectionEnd)).toBe(5);
    await expect(settingsPage.locator('.settings-center-close')).toHaveCount(0);
    const host = app.windows().find(page => new URL(page.url()).pathname.endsWith('/workspace-host.html'));
    await host.locator('.workspace-tab[data-document-id] .workspace-tab-close').click();
    await expect.poll(() => settingsPage.isClosed()).toBe(true);

    const configOpened = app.waitForEvent('window', page =>
      new URL(page.url()).pathname.endsWith('/blast-config.html')
    );
    await view.evaluate(() => window.ipcRenderer.send('open-blast-config-window'));
    const blastConfig = await configOpened;
    const config = blastConfig.locator('#currentConfig');
    await expect(config).not.toHaveText('Loading current configuration...');
    // Focusing a DOM node alone does not activate the native macOS menu.
    await app.evaluate(({ BrowserWindow }) => {
      const tool = BrowserWindow.getAllWindows().find(win => win.webContents.getURL().endsWith('/blast-config.html'));
      tool.focus();
      // Background macOS runners may have no key window. Exercise the same
      // registered focus handler without taking focus away from the desktop.
      if (process.platform === 'darwin' && !BrowserWindow.getFocusedWindow()) tool.emit('focus');
    });
    await expect
      .poll(() => app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.some(item => item.label === 'Edit')))
      .toBe(true);
    await config.focus();
    await edit('Select All');
    await expect
      .poll(() =>
        blastConfig.evaluate(() => {
          const selection = window.getSelection();
          const region = document.getElementById('currentConfig');
          return (
            !selection.isCollapsed && region.contains(selection.anchorNode) && region.contains(selection.focusNode)
          );
        })
      )
      .toBe(true);
  } finally {
    await app?.close();
    await fs.rm(profile, { recursive: true, force: true });
  }
});
