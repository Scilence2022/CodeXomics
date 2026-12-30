'use strict';

class ProjectPluginLocks {
  static fields = ['id', 'version', 'source', 'sourceHash', 'publisherId', 'packageSha256'];

  static index(entries = []) {
    if (!Array.isArray(entries)) throw new Error('Invalid plugin lock list');
    const map = new Map();
    for (const row of entries) {
      if (
        !row ||
        !this.fields.every(k => typeof row[k] === 'string' && row[k].length <= 256) ||
        !/^[a-zA-Z0-9_-]{1,128}$/.test(row.id) ||
        !row.version ||
        !row.source ||
        ![row.sourceHash, row.packageSha256].every(v => /^[a-f0-9]{64}$/.test(v)) ||
        map.has(row.id)
      ) {
        throw new Error('Invalid or duplicate plugin lock');
      }
      map.set(row.id, Object.fromEntries(this.fields.map(k => [k, row[k]])));
    }
    return map;
  }

  static status(saved, local) {
    if (!saved) return 'Available';
    if (!local) return 'Missing or unverified';
    if (saved.publisherId !== local.publisherId) return 'Publisher changed';
    if (saved.source !== local.source || saved.sourceHash !== local.sourceHash) return 'Source changed';
    if (saved.version !== local.version) return 'Version changed';
    return saved.packageSha256 === local.packageSha256 ? 'Matched' : 'Contents changed';
  }

  static async readEnvironmentStatus(projectId, saved) {
    if (typeof window.electronAPI?.projectPluginEnvironmentStatus !== 'function' || !projectId) return null;
    try {
      return await window.electronAPI.projectPluginEnvironmentStatus({
        projectId,
        locks: [...saved.values()],
      });
    } catch {
      return null;
    }
  }

  static async check(manager, project, badge) {
    const request = Symbol();
    badge.lockRequest = request;
    badge.textContent = String(project.pluginLocks?.length || 0);
    if (!project.pluginLocks?.length) return;
    try {
      const saved = this.index(project.pluginLocks);
      const [localEntries, envStatus] = await Promise.all([
        window.electronAPI.projectPluginVersions(),
        this.readEnvironmentStatus(project.id, saved),
      ]);
      const local = this.index(localEntries);
      const envById = new Map((envStatus?.packages || []).map(item => [item.id, item]));
      const count = [...saved].filter(
        ([id, row]) => this.status(row, local.get(id)) !== 'Matched' && !envById.get(id)?.boundReady
      ).length;
      if (manager.currentProject === project && badge.lockRequest === request) {
        badge.textContent = count ? count + ' ⚠' : saved.size + ' ✓';
      }
    } catch {
      if (manager.currentProject === project && badge.lockRequest === request) badge.textContent = '⚠';
    }
  }

  static async open(manager) {
    const copy = text => window.i18nManager?.copy(text) ?? text;
    const project = manager.currentProject;
    if (!project) return;
    const dialog = document.getElementById('projectPluginDialog');
    const list = dialog.querySelector('section');
    const message = dialog.querySelector('[role=status]');
    const save = dialog.querySelector('.btn-primary');
    const restore = dialog.querySelector('[data-action="restore-environment"]');
    const session = Symbol();
    dialog.lockSession = session;
    const original = project.pluginLocks;
    list.replaceChildren();
    message.textContent = copy('Checking installed packages…');
    save.disabled = true;
    if (restore) restore.disabled = true;
    dialog.showModal();
    const current = () =>
      dialog.lockSession === session &&
      dialog.open &&
      manager.currentProject === project &&
      original === project.pluginLocks;

    const render = async statusOverride => {
      const saved = this.index(original);
      const [localEntries, envStatus] = await Promise.all([
        window.electronAPI.projectPluginVersions(),
        this.readEnvironmentStatus(project.id, saved),
      ]);
      if (!current()) return;
      const local = this.index(localEntries);
      const envById = new Map((envStatus?.packages || []).map(item => [item.id, item]));
      list.replaceChildren();
      const choices = new Map();
      for (const id of new Set([...saved.keys(), ...local.keys()])) {
        const before = saved.get(id);
        const after = local.get(id);
        const envPkg = envById.get(id);
        const label = document.createElement('label');
        const state = this.status(before, after);
        label.append(id + ' · ' + copy(state));
        for (const [title, row] of [
          ['Project', before],
          ['Local', after],
        ]) {
          if (row) {
            const details = document.createElement('small');
            details.textContent =
              copy(title) +
              ' · ' +
              row.version +
              ' · ' +
              row.source +
              ' · ' +
              (row.publisherId || copy('Unverified publisher')) +
              ' · ' +
              row.packageSha256.slice(0, 12);
            details.title = row.packageSha256;
            label.append(details);
          }
        }
        if (before && envPkg) {
          const envDetails = document.createElement('small');
          envDetails.className = envPkg.boundReady ? 'plugin-env-ready' : 'plugin-env-pending';
          if (envPkg.boundReady) {
            envDetails.textContent =
              copy('Environment') + ' · ' + envPkg.version + ' · ' + copy('Isolated ready');
          } else if (envPkg.boundVersion) {
            envDetails.textContent =
              copy('Environment') + ' · ' + envPkg.boundVersion + ' · ' + copy('Needs restore');
          } else if (envPkg.vaultCached) {
            envDetails.textContent =
              copy('Environment') + ' · ' + copy('Cached locally; restore to activate');
          }
          if (envDetails.textContent) label.append(envDetails);
        }
        const select = document.createElement('select');
        select.className = 'form-input';
        select.add(new Option(before ? copy('Keep project lock') : copy('Leave unlocked'), 'keep'));
        if (after && state !== 'Matched') select.add(new Option(copy('Lock local version'), 'local'));
        if (before) select.add(new Option(copy('Remove project lock'), 'remove'));
        label.append(select);
        list.append(label);
        choices.set(id, select);
      }

      const canRestore = () =>
        saved.size > 0 &&
        typeof window.electronAPI?.restoreProjectPluginEnvironment === 'function' &&
        ![...choices.values()].some(s => s.value !== 'keep');

      if (statusOverride) {
        message.textContent = statusOverride;
      } else if (envStatus?.environmentReady) {
        message.textContent = copy('Isolated project environment ready.');
      } else if (saved.size > 0) {
        message.textContent = copy('Changes affect only this project. Use Restore environment to isolate locked versions.');
      } else if (choices.size > 0) {
        message.textContent = copy('Changes affect only this project. No packages will be installed.');
      } else {
        message.textContent = copy('No verified packages or project locks.');
      }

      save.disabled = true;
      if (restore) restore.disabled = !canRestore();

      list.onchange = () => {
        const dirty = [...choices.values()].some(s => s.value !== 'keep');
        save.disabled = !dirty;
        if (restore) restore.disabled = !canRestore();
      };

      if (restore) {
        restore.onclick = async () => {
          if (!current() || !canRestore()) return;
          restore.disabled = true;
          save.disabled = true;
          list.inert = true;
          message.textContent = copy('Restoring project plugin environment…');
          try {
            const result = await window.electronAPI.restoreProjectPluginEnvironment({
              projectId: project.id,
              locks: [...saved.values()],
            });
            if (!current()) return;
            if (!result?.success) {
              throw new Error(result?.error || copy('Restore failed'));
            }
            manager.renderProjectTree();
            await render(copy('Project plugin environment restored.'));
          } catch (error) {
            if (!current()) return;
            message.textContent = copy('Restore failed; previous environment preserved.') + ' ' + error.message;
            restore.disabled = !canRestore();
          } finally {
            list.inert = false;
          }
        };
      }

      save.onclick = async () => {
        if (!current()) return;
        save.disabled = true;
        if (restore) restore.disabled = true;
        list.inert = true;
        try {
          const next = new Map(saved);
          const fresh = this.index(await window.electronAPI.projectPluginVersions());
          if (!current()) return;
          for (const [id, select] of choices) {
            if (select.value === 'remove') next.delete(id);
            if (select.value === 'local') {
              if (this.status(local.get(id), fresh.get(id)) !== 'Matched') {
                throw new Error(copy('Installation changed. Reopen to review.'));
              }
              next.set(id, local.get(id));
            }
          }
          const locks = [...next.values()];
          project.pluginLocks = locks;
          try {
            if (!(await manager.persistProjectEdit(copy('Project plugin versions saved'), project))) {
              throw new Error(copy('Save failed'));
            }
            if (!locks.length && typeof window.electronAPI?.clearProjectPluginEnvironment === 'function') {
              await window.electronAPI.clearProjectPluginEnvironment({ projectId: project.id }).catch(() => {});
            }
          } catch (error) {
            if (project.pluginLocks === locks) project.pluginLocks = original;
            manager.renderProjectTree();
            throw error;
          }
          if (manager.currentProject === project) dialog.close();
        } catch (error) {
          message.textContent = error.message;
          save.disabled = false;
          if (restore) restore.disabled = !canRestore();
        } finally {
          list.inert = false;
        }
      };
    };

    try {
      await render();
    } catch (error) {
      if (current()) message.textContent = error.message;
    }
  }
}
if (typeof window !== 'undefined') window.ProjectPluginLocks = ProjectPluginLocks;
if (typeof module !== 'undefined') module.exports = ProjectPluginLocks;
