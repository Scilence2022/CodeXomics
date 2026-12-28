const { randomUUID } = require('crypto');
const path = require('path');
const { validateProjectInput, describeProjectActions } = require('../shared/project-tool');

const ACTIONS = new Set([
  'open',
  'selectProject',
  'createNewProject',
  'loadProjectFromFile',
  'saveCurrentProject',
  'saveProjectAs',
  'exportProjectAsXML',
  'clearRecentProjects',
]);

async function dispatchProjectManagerAction(createWindow, options = {}) {
  const action = options.action || 'open';
  if (!ACTIONS.has(action)) throw new Error('Unsupported Project Manager action');
  const target = await readyProjectWindow(createWindow);
  if (action !== 'open') {
    target.webContents.send('project-manager-action', {
      action,
      filePath: options.filePath,
      projectId: options.projectId,
    });
  }
  return { success: true, action: 'requested' };
}

async function readyProjectWindow(createWindow) {
  const target = createWindow();
  if (!target || target.isDestroyed?.()) throw new Error('Project Manager window unavailable');
  if (target.webContents.isLoading()) {
    await new Promise((resolve, reject) => {
      const loaded = () => {
        cleanup();
        resolve();
      };
      const failed = () => {
        cleanup();
        reject(new Error('Project Manager failed to load'));
      };
      const cleanup = () => {
        clearTimeout(timer);
        target.webContents.removeListener('did-finish-load', loaded);
        target.webContents.removeListener('did-fail-load', failed);
      };
      const timer = setTimeout(failed, 10000);
      target.webContents.once('did-finish-load', loaded);
      target.webContents.once('did-fail-load', failed);
    });
  }
  return target;
}

// Menu commands can be fire-and-forget. A tool must await the actual operation in the
// live Project Manager, including initial hydration, validation and persistence.
function requestProjectResult(contents, parameters, deadline, defaultProjectId = null) {
  const requestId = randomUUID();
  return new Promise((resolve, reject) => {
    const finish = (error, result) => {
      clearTimeout(timer);
      contents.ipc.removeListener('project-manager-tool-result', receive);
      contents.removeListener('destroyed', closed);
      contents.removeListener('render-process-gone', closed);
      contents.removeListener('did-start-navigation', closed);
      if (error) reject(error);
      else resolve(result);
    };
    const closed = () => finish(new Error('Project Manager closed or reloaded during the operation'));
    const receive = (event, id, result) => {
      if (id !== requestId || event.sender !== contents || event.senderFrame !== contents.mainFrame) return;
      if (typeof result?.success !== 'boolean') return finish(new Error('Invalid Project Manager reply'));
      finish(null, result);
    };
    const timer = setTimeout(
      () => finish(new Error('Project Manager timed out. Check state before retrying.')),
      Math.max(0, deadline - Date.now())
    );
    contents.ipc.on('project-manager-tool-result', receive);
    contents.once('destroyed', closed);
    contents.once('render-process-gone', closed);
    contents.once('did-start-navigation', closed);
    try {
      contents.send('project-manager-action', {
        action: 'manage_project',
        requestId,
        parameters,
        deadline,
        defaultProjectId,
      });
    } catch (error) {
      finish(error);
    }
  });
}

function validationError(message) {
  return Object.assign(new Error(message), {
    errorCode: 'INVALID_PROJECT_INPUT',
    phase: 'input_validation',
    sideEffectsOccurred: false,
  });
}

async function dispatchProjectTool(deps, existing, input, requestDeadline, defaultProjectId = null) {
  validateProjectInput(input);
  const { action, target, layout, windowAction } = input;
  for (const value of [input.location, input.filePath, ...(input.filePaths || [])]) {
    if (value !== undefined && !path.isAbsolute(value)) {
      throw validationError('Provide absolute filesystem paths');
    }
  }
  const deadline = Math.min(Date.now() + 28000, Number.isFinite(requestDeadline) ? requestDeadline : Infinity);
  if (Date.now() >= deadline) throw new Error('Project Manager request expired');
  if (action === 'describe_actions') return describeProjectActions(input);
  if (action === 'window' && windowAction === 'close' && !existing) return { success: true, closed: true };
  const win = await readyProjectWindow(() => existing || deps.createProjectManagerWindow());
  if (Date.now() >= deadline) throw new Error('Project Manager request expired during startup');
  // Native commands do not pass through the renderer's normal target check.
  // Verify any supplied guard against the live selection before launching.
  const replacingWindow = action === 'window' && ['close', 'reload', 'force_reload'].includes(windowAction);
  if (replacingWindow || (input.projectId !== undefined && ['layout', 'launch', 'window'].includes(action))) {
    const state = await requestProjectResult(
      win.webContents,
      { action: 'state', projectId: input.projectId },
      deadline
    );
    if (!state.success) return state;
    if (replacingWindow && state.unsaved) throw new Error('Save pending project changes before closing or reloading');
    if (Date.now() >= deadline) throw new Error('Project Manager request expired');
  }
  if (
    input.includeText ||
    ['open_experiment', 'submit_experiment_review', 'export_experiment_report'].includes(action) ||
    ['archive', 'delete_project', 'delete_folder', 'remove_files', 'delete_file', 'open_external'].includes(action)
  ) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }
  if (action === 'layout') {
    const layouts = {
      optimal: deps.arrangeWindowsOptimal,
      side_by_side: deps.arrangeWindowsSideBySide,
      main_focus: deps.arrangeMainWindowFocus,
      project_focus: deps.arrangeProjectManagerFocus,
      vertical: deps.arrangeWindowsVertical,
      cascade: deps.arrangeWindowsCascade,
      reset: deps.resetWindowPositions,
    };
    if (!layout || !layouts[layout]) throw validationError('Specify a window layout');
    await layouts[layout]();
    return { success: true, action, layout };
  }
  if (action === 'launch') {
    if (!target) throw validationError('Specify a launch target');
    const created =
      target === 'blast_config'
        ? deps.createBlastConfigWindow()
        : target === 'blast_downloader'
          ? deps.createBlastDownloaderWindow()
          : deps.createGenomicDownloadWindow(target);
    if (!created) throw new Error('Could not open the requested tool window');
    return { success: true, action, target, windowId: created.id };
  }
  if (action === 'window') {
    if (!windowAction) throw validationError('Specify windowAction');
    switch (windowAction) {
      case 'show':
        if (win.isMinimized()) win.restore();
        win.show();
        win.focus();
        break;
      case 'hide':
        win.hide();
        break;
      case 'minimize':
        win.minimize();
        break;
      case 'fullscreen':
        win.setFullScreen(true);
        break;
      case 'exit_fullscreen':
        win.setFullScreen(false);
        break;
      case 'reload':
        win.reload();
        break;
      case 'force_reload':
        win.webContents.reloadIgnoringCache();
        break;
      case 'close':
        win.close();
        break;
    }
    return { success: true, action, windowAction, requested: true };
  }
  return requestProjectResult(win.webContents, input, deadline, defaultProjectId);
}

module.exports = { dispatchProjectManagerAction, dispatchProjectTool };
