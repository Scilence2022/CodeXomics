import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const Review = require('../../src/renderer/modules/actions/workspace/ActionDesignReview');
const Store = require('../../src/renderer/modules/actions/workspace/ActionProjectStore');
const Workspace = require('../../src/renderer/modules/actions/workspace/ActionWorkspace');
const create = (title = 'Record label', reference = 'Reference A') =>
  Review.apply([], { type: 'create', title, reference }, 10);
const operation = (type, extra = {}) => ({ type, id: 'D1', version: 1, ...extra });
const reviewed = () =>
  Review.apply(
    Review.apply(create(), operation('submit'), 11),
    operation('review', { reviewer: 'Reviewer A', attested: true }),
    12
  );

afterEach(() => document.body.replaceChildren());

describe('local design metadata versions', () => {
  it('requires a pending version and an affirmative human review, retains historical review but invalidates on revision', () => {
    const initial = create();
    expect(initial[0].versions[0]).toMatchObject({ status: 'draft', number: 1, reviewer: null, reviewedAt: null });
    expect(() => Review.apply(initial, operation('review', { reviewer: 'R', attested: true }))).toThrow();
    const pending = Review.apply(initial, operation('submit'), 11);
    expect(() => Review.apply(pending, operation('review', { reviewer: 'R' }))).toThrow();
    const approved = reviewed();
    expect(approved[0].versions[0]).toMatchObject({ status: 'reviewed', reviewer: 'Reviewer A', reviewedAt: 12 });
    expect(initial[0].versions[0].status).toBe('draft');
    const revised = Review.apply(
      approved,
      operation('revise', { title: 'Record label', reference: 'Reference A' }),
      13
    );
    expect(revised[0].versions[0]).toEqual(approved[0].versions[0]);
    expect(revised[0].versions[1]).toMatchObject({ number: 2, status: 'draft', reviewer: null, reviewedAt: null });
    expect(() => Review.apply(revised, operation('submit'), 13)).toThrow();
    expect(() => Review.apply(revised, operation('archive', { version: 2 }), 14)).toThrow();
    const archived = Review.apply(revised, operation('archive', { version: 2, confirmed: true }), 14);
    expect(archived[0].archivedAt).toBe(14);
    expect(archived[0].versions).toEqual(revised[0].versions);
    expect(() => Review.apply(archived, operation('submit', { version: 2 }), 15)).toThrow();
  });

  it('rejects corrupt state, unsafe labels, unexpected raw fields, and oversized records', () => {
    expect(() => create(' ', 'Reference A')).toThrow();
    expect(() => create('x'.repeat(121))).toThrow();
    expect(() => create('Title', '../private')).toThrow();
    expect(() => create('Title', 'https://example.test')).toThrow();
    expect(() => create('<img>', 'Label')).toThrow();
    expect(() => Review.validate([...create(), ...create()])).toThrow();
    expect(() => Review.validate([{ ...create()[0], rawContent: 'private' }])).toThrow();
    const corrupt = create();
    corrupt[0].versions[0].reviewer = 'Reviewer A';
    expect(() => Review.validate(corrupt)).toThrow();
    expect(() => Review.validate(Array.from({ length: 101 }))).toThrow();
  });

  it('updates only the review field of the matching notebook revision and rejects stale changes', async () => {
    const fake = new Store(undefined);
    let stored = { revision: 5, privateNotes: new Map([['label', 'Private local note']]), catalogProjectId: 'catalog' };
    const opaqueId = 'notebook_00000000-0000-0000-0000-000000000001';
    let indexRecord = { id: opaqueId, projectId: 'catalog', revision: 5 };
    fake.transact = vi.fn(
      async (mode, operation, includeIndex) =>
        new Promise((resolve, reject) => {
          expect(mode).toBe('readwrite');
          expect(includeIndex).toBe(true);
          operation(
            {
              get() {
                const request = { result: structuredClone(stored) };
                queueMicrotask(() => request.onsuccess());
                return request;
              },
              put(value) {
                stored = value;
              },
            },
            resolve,
            () => reject(new Error('Conflict')),
            {
              get() {
                const request = { result: structuredClone(indexRecord) };
                queueMicrotask(() => request.onsuccess());
                return request;
              },
              put(value) {
                indexRecord = value;
              },
            }
          );
        })
    );
    await expect(fake.updateDesignReview('Notebook', 5, create())).resolves.toBe(6);
    expect(stored.privateNotes).toEqual(new Map([['label', 'Private local note']]));
    expect(stored.catalogProjectId).toBe('catalog');
    expect(stored.designReview).toEqual(create());
    expect(indexRecord).toEqual({ id: opaqueId, projectId: 'catalog', revision: 6 });
    await expect(fake.updateDesignReview('Notebook', 5, reviewed())).rejects.toThrow('Conflict');
    expect(stored.designReview).toEqual(create());
    expect(indexRecord).toEqual({ id: opaqueId, projectId: 'catalog', revision: 6 });
  });

  it('does not accept review records from a portable archive and accepts old notebooks without the field', async () => {
    const workspace = { topics: [{ id: 'example' }] };
    const decoded = Workspace.prototype.decode.call(workspace, {
      schema: 1,
      id: 'example',
      tabs: ['example'],
      pins: [],
      notes: [],
      files: [],
      versions: [],
      designReview: reviewed(),
    });
    expect(decoded.designReview).toBeUndefined();
    expect(() => Workspace.prototype.validateStoredNotebook.call(workspace, decoded)).not.toThrow();
    expect(() =>
      Workspace.prototype.validateStoredNotebook.call(workspace, { ...decoded, designReview: reviewed() })
    ).not.toThrow();
    expect(() =>
      Workspace.prototype.validateStoredNotebook.call(workspace, { ...decoded, designReview: null })
    ).toThrow();
    const blob = vi.fn();
    await Workspace.prototype.exportArchive.call({
      reports: new Map(),
      snapshot: async () => ({ ...decoded, designReview: reviewed() }),
      download: blob,
    });
    const archive = blob.mock.calls[0][0];
    const text = await new Promise(resolve => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.readAsText(archive);
    });
    expect(JSON.parse(text)).not.toHaveProperty('designReview');
    expect(text).not.toContain('Reviewer A');
  });

  it('preserves local version history in ordinary notebook snapshots without aliasing', async () => {
    const source = {
      id: 'example',
      catalogProjectId: null,
      reports: new Map(),
      trash: new Map(),
      notes: new Map(),
      tabs: ['example'],
      pins: [],
      history: [],
      versions: [],
      panes: new Map(),
      serial: () => 0,
      designReview: reviewed(),
    };
    const saved = await Workspace.prototype.snapshot.call(source);
    expect(saved.designReview).toEqual(source.designReview);
    saved.designReview[0].versions[0].title = 'Changed copy';
    expect(source.designReview[0].versions[0].title).toBe('Record label');
  });

  it('shows unsaved failure without replacing the visible version or mutating previous records', async () => {
    document.body.innerHTML = '<div class="action-reference-layout"><section data-panel="library"></section></div>';
    const workspace = {
      dialog: document.body,
      q: selector => document.querySelector(selector),
      t: text => text,
      designReview: create(),
      name: 'Notebook',
      revision: 5,
      queue: Promise.resolve(),
      store: { updateDesignReview: vi.fn().mockRejectedValue(new Error('Conflict')) },
    };
    const review = new Review(workspace);
    expect(await review.commit(operation('submit'))).toBe(false);
    expect(review.q('.aw-dr-status').textContent).toContain('not saved');
    expect(workspace.designReview).toEqual(create());
    expect(workspace.revision).toBe(5);
    expect(workspace.busy).toBe(false);
    expect(review.q('.aw-dr-current').textContent).toContain('Draft');
  });
});
