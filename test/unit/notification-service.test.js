/**
 * NotificationService Unit Tests
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const NotificationService =
  (await import('../../src/renderer/modules/core/NotificationService.js')).default ||
  (await import('../../src/renderer/modules/core/NotificationService.js'));

describe('NotificationService', () => {
  let ns;

  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = '';
    document.getElementById('notification-styles')?.remove();
    ns = new NotificationService({ duration: 0 });
  });

  afterEach(() => {
    document.body.innerHTML = '';
    document.getElementById('notification-styles')?.remove();
    vi.useRealTimers();
  });

  describe('initialization', () => {
    it('should create a notification container in DOM', () => {
      const container = document.getElementById('notification-container');
      expect(container).not.toBeNull();
      expect(container.className).toContain('notification-container');
    });

    it('should inject styles into head', () => {
      const styles = document.getElementById('notification-styles');
      expect(styles).not.toBeNull();
      expect(styles.tagName).toBe('STYLE');
    });

    it('should reuse existing container if present', () => {
      const first = document.getElementById('notification-container');
      new NotificationService();
      const second = document.getElementById('notification-container');
      expect(second).toBe(first);
    });
  });

  describe('toast()', () => {
    it('should create a toast element', () => {
      ns.toast('Hello world', 'info');
      const toasts = document.querySelectorAll('.notification-toast');
      expect(toasts.length).toBe(1);
      expect(toasts[0].textContent).toContain('Hello world');
    });

    it('should set correct type class', () => {
      ns.toast('Success!', 'success');
      const toast = document.querySelector('.notification-toast');
      expect(toast.classList.contains('notification-success')).toBe(true);
    });

    it('should set error type class', () => {
      ns.toast('Error!', 'error');
      const toast = document.querySelector('.notification-toast');
      expect(toast.classList.contains('notification-error')).toBe(true);
    });

    it('should set warn type class', () => {
      ns.toast('Warning!', 'warn');
      const toast = document.querySelector('.notification-toast');
      expect(toast.classList.contains('notification-warn')).toBe(true);
    });

    it('should deduplicate same message within 1 second', () => {
      ns.toast('Duplicate', 'info');
      ns.toast('Duplicate', 'info');
      const toasts = document.querySelectorAll('.notification-toast');
      expect(toasts.length).toBe(1);
    });

    it('should not deduplicate different messages', () => {
      ns.toast('First', 'info');
      ns.toast('Second', 'info');
      const toasts = document.querySelectorAll('.notification-toast');
      expect(toasts.length).toBe(2);
    });

    it('should limit max toasts (default 5)', () => {
      for (let i = 0; i < 7; i++) {
        ns.toast(`Toast ${i}`, 'info');
      }
      const toasts = document.querySelectorAll('.notification-toast');
      expect(toasts.length).toBeLessThanOrEqual(5);
    });

    it('should include close button', () => {
      ns.toast('Close me', 'info');
      const btn = document.querySelector('.notification-close');
      expect(btn).not.toBeNull();
      expect(btn.textContent).toContain('×');
    });

    it('should remove toast on close button click after animation delay', () => {
      ns.toast('Close me', 'info');
      const btn = document.querySelector('.notification-close');
      btn.click();
      vi.advanceTimersByTime(300);
      expect(document.querySelectorAll('.notification-toast').length).toBe(0);
    });
  });

  describe('dismissAll()', () => {
    it('should remove all active toasts', () => {
      ns.toast('One', 'info');
      ns.toast('Two', 'info');
      expect(document.querySelectorAll('.notification-toast').length).toBe(2);
      ns.dismissAll();
      expect(document.querySelectorAll('.notification-toast').length).toBe(0);
    });
  });

  describe('confirm()', () => {
    it('should create a confirm dialog and resolve false on cancel', async () => {
      const promise = ns.confirm('Are you sure?', 'Delete');
      const dialog = document.querySelector('.notification-dialog');
      expect(dialog).not.toBeNull();
      expect(dialog.textContent).toContain('Are you sure?');
      expect(dialog.textContent).toContain('Delete');

      document.querySelector('.notification-btn-cancel').click();
      await expect(promise).resolves.toBe(false);
    });

    it('should resolve true on confirm', async () => {
      const promise = ns.confirm('Proceed?', 'Confirm');
      document.querySelector('.notification-btn-confirm').click();
      await expect(promise).resolves.toBe(true);
    });

    it('should resolve false on Escape key', async () => {
      const promise = ns.confirm('Proceed?', 'Confirm');
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      await expect(promise).resolves.toBe(false);
      vi.advanceTimersByTime(250);
      expect(document.querySelector('.notification-overlay')).toBeNull();
    });

    it('should resolve false when clicking overlay backdrop', async () => {
      const promise = ns.confirm('Proceed?', 'Confirm');
      const overlay = document.querySelector('.notification-overlay');
      overlay.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await expect(promise).resolves.toBe(false);
      vi.advanceTimersByTime(250);
      expect(document.querySelector('.notification-overlay')).toBeNull();
    });
  });

  describe('prompt()', () => {
    it('should create a prompt dialog with default value and resolve null on cancel', async () => {
      const promise = ns.prompt('Enter name', 'John');
      const input = document.querySelector('.notification-input');
      expect(input).not.toBeNull();
      expect(input.value).toBe('John');

      document.querySelector('.notification-btn-cancel').click();
      await expect(promise).resolves.toBeNull();
    });

    it('should resolve with input value on confirm', async () => {
      const promise = ns.prompt('Enter name', 'default');
      const input = document.querySelector('.notification-input');
      input.value = 'Alice';
      document.querySelector('.notification-btn-confirm').click();
      await expect(promise).resolves.toBe('Alice');
    });

    it('should resolve with input value on Enter key', async () => {
      const promise = ns.prompt('Enter name', '');
      const input = document.querySelector('.notification-input');
      input.value = 'Bob';
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      await expect(promise).resolves.toBe('Bob');
    });
  });

  describe('HTML escaping', () => {
    it('should escape HTML in toast messages', () => {
      ns.toast('<script>alert("xss")</script>', 'info');
      const toast = document.querySelector('.notification-message');
      expect(toast.innerHTML).not.toContain('<script>');
      expect(toast.innerHTML).toContain('&lt;script&gt;');
    });
  });
});
