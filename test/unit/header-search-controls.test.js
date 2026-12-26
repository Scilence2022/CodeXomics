import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const readCss = file => readFileSync(`src/renderer/css/${file}`, 'utf8');

describe('Header search and navigation controls CSS', () => {
  it('shares a single header control height across wide and compact breakpoints', () => {
    const layout = readCss('layout.css');
    const buttons = readCss('buttons.css');
    const forms = readCss('forms.css');
    const advanced = readCss('advanced-search.css');

    expect(layout).toContain('--header-control-height: 36px;');
    expect(layout).toContain('--header-control-height: 32px;');
    expect(layout).toContain('.header-center :is(#blastBtn, .search-btn, .goto-btn)');
    expect(layout).toContain('.header-center :is(.search-input, .position-input)');
    expect(buttons).toContain('height: var(--header-control-height, 36px);');
    expect(forms).toContain('height: var(--header-control-height, 36px);');
    expect(advanced).toContain('height: var(--header-control-height, 36px);');
  });

  it('uses theme-aware surface, text, and focus variables instead of hardcoded colors', () => {
    const forms = readCss('forms.css');
    const buttons = readCss('buttons.css');
    const advanced = readCss('advanced-search.css');
    const accents = readCss('themes/style-accents.css');

    expect(forms).toContain('background: var(--bg-primary);');
    expect(forms).toContain('color: var(--text-primary);');
    expect(forms).toContain('.search-input::placeholder');
    expect(buttons).toContain('display: inline-flex;');
    expect(buttons).toContain('.search-btn:focus-visible');
    expect(buttons).toContain('color-mix(in srgb, var(--secondary-color)');
    expect(advanced).not.toContain('rgba(59, 130, 246, 0.3)');
    expect(accents).toContain('[data-ui-style] .search-btn:focus-visible');
  });

  it('does not clobber search button geometry in components.css or legacy mobile CSS', () => {
    const components = readCss('components.css');
    const legacy = readCss('legacy/07-action-history-and-track-settings.css');
    const advanced = readCss('advanced-search.css');

    expect(components).not.toMatch(/\.search-btn,\s*\n\s*\.goto-btn\s*\{/);
    expect(legacy).not.toContain('border-radius: 4px 0 0 4px;');
    expect(legacy).not.toMatch(/\.search-btn\s*\{\s*border-radius:\s*0;/);
    expect(advanced).toContain('@media (max-width: 1180px)');
  });
});
