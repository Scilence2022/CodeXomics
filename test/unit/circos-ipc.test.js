import { expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { pathToFileURL } from 'node:url';
import { bindCircosSource, registerCircosIpc } from '../../src/main/circos-ipc';

function setup() {
  const handlers = new Map();
  const registry = new Map();
  const addTab = name => {
    const tab = {
      isDestroyed: () => false,
      focus: vi.fn(),
      webContents: { isDestroyed: () => false, executeJavaScript: vi.fn().mockResolvedValue({ success: true }) },
    };
    registry.set(name, { window: tab, genomeName: name });
    return tab;
  };
  const a = addTab('A');
  const b = addTab('B');
  const senderFrame = { url: pathToFileURL('src/circos-plotter.html').href };
  const sender = { id: 12, mainFrame: senderFrame };
  const plotter = Object.assign(new EventEmitter(), { webContents: sender });
  bindCircosSource(plotter, a);
  registerCircosIpc({ handle: (name, handler) => handlers.set(name, handler) }, registry);
  const invoke = (name, input) => handlers.get(name)({ sender, senderFrame }, input);
  return { a, b, plotter, invoke, load: id => invoke('get-circos-genome-data', id) };
}

it('keeps refresh, tracks and navigation on the chosen genome even after a failed selection', async () => {
  const { a, b, plotter, invoke, load } = setup();
  expect(await load()).toMatchObject({ windowId: 'A' });
  expect(await load('B')).toMatchObject({ genomeName: 'B' });
  expect(a.webContents.executeJavaScript).toHaveBeenLastCalledWith(expect.stringContaining('close('));
  expect(await load('missing')).toMatchObject({ success: false });
  a.webContents.executeJavaScript.mockResolvedValueOnce({ success: false });
  await load('A');
  expect(await load()).toMatchObject({ windowId: 'B' });
  await invoke('get-circos-tracks', { windowSize: 1000 });
  expect(b.webContents.executeJavaScript).toHaveBeenLastCalledWith(expect.stringContaining('.tracks('));
  await invoke('circos-navigate', { chromosome: 'chr1' });
  expect(b.focus).toHaveBeenCalledOnce();
  plotter.emit('closed');
  expect(b.webContents.executeJavaScript).toHaveBeenLastCalledWith(expect.stringContaining('close('));
});

it('discards a slow earlier load without rebinding the plotter', async () => {
  const { a, load } = setup();
  let finish;
  a.webContents.executeJavaScript.mockReturnValueOnce(
    new Promise(resolve => {
      finish = resolve;
    })
  );
  const first = load('A');
  await load('B');
  finish({ success: true });
  expect(await first).toMatchObject({ success: false });
  expect(await load()).toMatchObject({ windowId: 'B' });
});
