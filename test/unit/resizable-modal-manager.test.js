/**
 * ResizableModalManager: size limits follow the viewport.
 *
 * Modals register for resizing at startup, while the window is still at its
 * opening size. A stylesheet cap written in vw units must be read again for
 * every drag, and a responsive stylesheet width must stay responsive, so that
 * maximizing the window later also widens what the modal may become.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../src/renderer/modules/ResizableModalManager.js';

const realGetComputedStyle = window.getComputedStyle;
let innerWidth;
let innerHeight;

function mountModal(id, attributes = '') {
  document.body.insertAdjacentHTML(
    'beforeend',
    `<div id="${id}" class="modal">
      <div class="modal-content resizable" ${attributes}>
        <div class="modal-header"></div>
        <div class="resize-handle resize-handle-e"></div>
      </div>
    </div>`
  );
  return document.querySelector(`#${id} .modal-content`);
}

/** Stylesheet: width 1152px, max-width calc(100vw - 16px) !important. */
function stubComputedStyle(content) {
  window.getComputedStyle = vi.fn(element => {
    if (element !== content) return realGetComputedStyle(element);
    return {
      width: '1152px',
      minWidth: '620px',
      maxWidth: element.style.getPropertyValue('max-width') ? 'none' : `${window.innerWidth - 16}px`,
      minHeight: '420px',
      maxHeight: `${window.innerHeight - 16}px`,
      position: 'relative',
    };
  });
}

function dragEast(resizer, content, handle, { left, width, delta }) {
  content.getBoundingClientRect = () => ({ left, top: 100, width, height: 824 });
  const edge = left + width;
  handle.dispatchEvent(new MouseEvent('mousedown', { clientX: edge, clientY: 500, bubbles: true }));
  document.dispatchEvent(new MouseEvent('mousemove', { clientX: edge + delta, clientY: 500, bubbles: true }));
  const result = content.style.width;
  document.dispatchEvent(new MouseEvent('mouseup', { clientX: edge + delta, clientY: 500, bubbles: true }));
  return result;
}

beforeEach(() => {
  innerWidth = window.innerWidth;
  innerHeight = window.innerHeight;
});

afterEach(() => {
  window.getComputedStyle = realGetComputedStyle;
  window.innerWidth = innerWidth;
  window.innerHeight = innerHeight;
  delete window.resizableModalManager;
  document.body.innerHTML = '';
});

describe('ResizableModalManager viewport limits', () => {
  it('does not cache the stylesheet cap or pin a responsive width at registration', () => {
    const content = mountModal('probeModal');
    stubComputedStyle(content);
    window.innerWidth = 1400;
    const resizer = new window.ResizableModalManager();

    resizer.makeResizable('#probeModal');

    expect(content.hasAttribute('data-max-width')).toBe(false);
    expect(content.style.width).toBe('');
    expect(resizer.getResizeConstraints(content).maxWidth).toBe(1368);
  });

  it('lets the modal grow with the viewport after the window is maximized', () => {
    const content = mountModal('probeModal');
    stubComputedStyle(content);
    window.innerWidth = 1400;
    const resizer = new window.ResizableModalManager();
    resizer.makeResizable('#probeModal');
    const handle = content.querySelector('.resize-handle-e');

    expect(dragEast(resizer, content, handle, { left: 124, width: 1152, delta: 1000 })).toBe('1260px');

    window.innerWidth = 1920;
    expect(resizer.getResizeConstraints(content).maxWidth).toBe(1888);
    expect(dragEast(resizer, content, handle, { left: 124, width: 1152, delta: 1000 })).toBe('1780px');
  });

  it('still clamps to a stylesheet cap in fixed pixels', () => {
    const content = mountModal('probeModal');
    window.getComputedStyle = vi.fn(element =>
      element === content
        ? { width: '1080px', minWidth: '520px', maxWidth: '900px', minHeight: '300px', maxHeight: 'none' }
        : realGetComputedStyle(element)
    );
    window.innerWidth = 1920;
    const resizer = new window.ResizableModalManager();

    resizer.makeResizable('#probeModal');

    expect(content.style.width).toBe('900px');
    expect(resizer.getResizeConstraints(content).maxWidth).toBe(900);
  });

  it('keeps an authored data-max-width over the stylesheet cap', () => {
    const content = mountModal('probeModal', 'data-max-width="1000"');
    stubComputedStyle(content);
    window.innerWidth = 1920;
    const resizer = new window.ResizableModalManager();
    resizer.makeResizable('#probeModal');

    expect(resizer.getResizeConstraints(content).maxWidth).toBe(1000);
  });
});
