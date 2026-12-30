// Local plans are data only. Never restore execution state or approval.
class ActionQueueStore {
  static key(manager) {
    const { loadedGenomeSourceSha256, loadedGenomePath } = manager.genomeBrowser;
    return loadedGenomeSourceSha256
      ? 'editQueue.v2.' + JSON.stringify([loadedGenomePath, loadedGenomeSourceSha256])
      : null;
  }

  static document(manager) {
    return {
      version: manager.actions.some(a => a.metadata?.operations) ? '3.0' : '2.0',
      source: manager.getCurrentGenomeSource(),
      revision: window.ActionReview.revision(manager),
      timestamp: new Date().toISOString(),
      actions: manager.actions,
    };
  }

  static read(manager) {
    const key = this.key(manager);
    if (!key) return [];
    const plans = JSON.parse(window.localStorage.getItem(key) || '[]');
    if (!Array.isArray(plans)) throw new Error(window.ActionReview.text('Invalid local queue storage'));
    return plans;
  }

  static write(manager, plans) {
    const key = this.key(manager);
    if (!key) throw new Error(window.ActionReview.text('A verified source is required'));
    window.localStorage.setItem(key, JSON.stringify(plans));
  }

  static save(manager, name, draft = false) {
    const plans = this.read(manager);
    const t = window.ActionReview.text;
    const previous = plans.find(p => p.draft === draft && p.name === name);
    if (previous && !draft && !window.confirm(t('Replace saved plan?'))) return;
    if (manager.actions.some(a => a.genomeSource && a.genomeSource !== manager.getCurrentGenomeSource())) {
      throw new Error(t('Source mismatch'));
    }
    const rest = plans.filter(p => p !== previous);
    if (manager.actions.length) rest.unshift({ name, draft, document: this.document(manager) });
    this.write(manager, rest);
  }

  static sync(manager) {
    const revision = window.ActionReview.revision(manager);
    if (!manager.draftKey || manager.draftRevision === revision) return;
    try {
      if (manager.draftKey !== this.key(manager)) {
        manager.draftKey = null;
        return;
      }
      this.save(manager, manager.draftName, true);
      manager.draftRevision = revision;
    } catch (error) {
      manager.draftKey = null;
      manager.genomeBrowser.showNotification(error.message, 'error');
    }
  }

  static inspect(manager, data) {
    const t = window.ActionReview.text;
    const fail = () => {
      throw new Error(t('Invalid queue document'));
    };
    if (!['1.0', '2.0', '3.0'].includes(data?.version) || !Array.isArray(data.actions) || !data.actions.length) fail();
    const source = manager.getCurrentGenomeSource();
    if (data.source && source !== data.source) throw new Error(t('Source mismatch'));
    const key = a => JSON.stringify([a.type, a.target, a.metadata]);
    const seen = new Set(manager.actions.map(key));
    let duplicates = 0;
    let unbound = false;
    for (const a of data.actions) {
      if (
        !a ||
        !Object.values(manager.ACTION_TYPES).includes(a.type) ||
        typeof a.target !== 'string' ||
        typeof a.details !== 'string' ||
        !a.metadata ||
        typeof a.metadata !== 'object' ||
        Array.isArray(a.metadata) ||
        !manager.getActionCoordinates(a)
      ) {
        fail();
      }
      if (a.genomeSource && a.genomeSource !== source) throw new Error(t('Source mismatch'));
      if (!a.genomeSource && !data.source) unbound = true;
      if (seen.has(key(a))) duplicates++;
      seen.add(key(a));
    }
    return { duplicates, unbound };
  }

  static restore(manager, data) {
    const t = window.ActionReview.text;
    const conflict = manager.queueWriteConflict?.();
    if (conflict) throw new Error(conflict);
    const { duplicates, unbound } = this.inspect(manager, data);
    const preview = [
      t('Append to queue?') + ' ' + data.actions.length,
      t('Possible duplicates') + ' ' + duplicates,
      unbound ? t('Unverified source. Bind to current file?') : '',
      ...data.actions.slice(0, 10).map(a => a.type + ' · ' + a.target),
      data.actions.length > 10 ? '…' : '',
    ].filter(Boolean);
    if (!window.confirm(preview.join('\n'))) return;
    const rows = data.actions.map(a => ({
      ...manager.createAction(a.type, a.target, a.details, JSON.parse(JSON.stringify(a.metadata))),
      genomeSource: manager.getCurrentGenomeSource(),
      origin: 'imported',
    }));
    manager.validateQueueGroups?.([...manager.actions, ...rows]);
    manager.actions.push(...rows);
    manager.updateActionListUI();
    manager.updateStats();
    manager.notifyActionsTrackUpdate();
  }
}
window.ActionQueueStore = ActionQueueStore;
