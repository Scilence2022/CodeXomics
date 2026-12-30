/**
 * PluginUpdateManager - Advanced plugin update management system
 * Handles automatic updates, version management, and rollback functionality
 */
class PluginUpdateManager {
  constructor(marketplace) {
    this.marketplace = marketplace;

    // Update state management
    this.updateQueue = new Map();
    this.updateHistory = new Map();
    this.rollbackPoints = new Map();

    // Update configuration
    this.config = {
      enableAutoUpdates: true,
      updateCheckInterval: 3600000, // 1 hour
      batchUpdateSize: 3,
      rollbackRetention: 30, // days
    };

    // Update statistics
    this.stats = {
      totalUpdates: 0,
      automaticUpdates: 0,
      manualUpdates: 0,
      failedUpdates: 0,
      rollbacks: 0,
      securityUpdates: 0,
    };

    console.log('🔄 PluginUpdateManager initialized');
    this.initialize();
  }

  /**
   * Initialize update manager
   */
  async initialize() {
    try {
      // Load update history
      await this.loadUpdateHistory();

      // Load rollback points
      await this.loadRollbackPoints();

      // Automatic update checking disabled on startup
      // Will only check for updates when marketplace is opened
      console.log('✅ PluginUpdateManager initialization complete');
    } catch (error) {
      console.error('❌ PluginUpdateManager initialization failed:', error);
      throw error;
    }
  }

  /**
   * Check for available updates
   */
  async checkForUpdates(pluginIds = null) {
    try {
      console.log('🔍 Checking for plugin updates...');

      const installedPlugins = this.marketplace.installedPlugins;
      const pluginsToCheck = pluginIds
        ? Array.from(installedPlugins.keys()).filter(id => pluginIds.includes(id))
        : Array.from(installedPlugins.keys());

      const availableUpdates = [];

      // Check each plugin for updates
      for (const pluginId of pluginsToCheck) {
        try {
          const installedPlugin = installedPlugins.get(pluginId);
          const updateInfo = await this.checkPluginUpdate(pluginId, installedPlugin);

          if (updateInfo.hasUpdate) {
            availableUpdates.push({
              pluginId,
              installedVersion: installedPlugin.version,
              availableVersion: updateInfo.latestVersion,
              updateType: updateInfo.updateType,
              autoUpdate: updateInfo.autoUpdate,
              securityUpdate: updateInfo.securityUpdate,
              plugin: updateInfo.plugin,
            });
          }
        } catch (error) {
          console.error(`❌ Failed to check updates for ${pluginId}:`, error);
        }
      }

      console.log(`✅ Update check complete: ${availableUpdates.length} updates available`);

      // Emit update check event
      this.marketplace.emitEvent('updates-checked', {
        availableUpdates: availableUpdates.length,
        timestamp: Date.now(),
      });

      return { availableUpdates };
    } catch (error) {
      console.error('❌ Update check failed:', error);
      throw error;
    }
  }

  /**
   * Check update for specific plugin
   */
  async checkPluginUpdate(pluginId, installedPlugin) {
    if (
      installedPlugin?.verificationStatus !== 'verified' ||
      installedPlugin.source === 'manual' ||
      !installedPlugin.sourceUrl ||
      !installedPlugin.source
    ) {
      return { hasUpdate: false, unavailable: true, reason: 'Installed source is unverified or manual' };
    }
    try {
      await this.marketplace.verifyInstalledPackage(installedPlugin);
    } catch {
      return { hasUpdate: false, unavailable: true, reason: 'Installed package verification failed' };
    }
    const latestPlugin = await this.marketplace.findPlugin(pluginId, {
      id: installedPlugin.source,
      url: installedPlugin.sourceUrl,
    });

    if (!latestPlugin) {
      return {
        hasUpdate: false,
        unavailable: true,
        reason: 'Plugin not found in its installed source',
      };
    }

    const binding = this.marketplace.catalogBinding(latestPlugin);
    if (
      latestPlugin.id !== pluginId ||
      binding.source.id !== installedPlugin.source ||
      binding.source.url !== installedPlugin.sourceUrl
    ) {
      throw new Error('Update source mismatch');
    }
    if (
      latestPlugin.version === installedPlugin.version &&
      (binding.packageSha256 !== installedPlugin.packageSha256 ||
        binding.archiveSha256 !== installedPlugin.archiveSha256)
    ) {
      throw new Error('Immutable published version changed contents');
    }
    const hasUpdate = this.compareVersions(latestPlugin.version, installedPlugin.version) > 0;

    if (!hasUpdate) {
      return {
        hasUpdate: false,
        latestVersion: latestPlugin.version,
        reason: 'Already up to date',
      };
    }

    // Determine update type
    const updateType = this.determineUpdateType(installedPlugin.version, latestPlugin.version);

    // Check if this plugin should auto-update
    const autoUpdate = false; // Updates require an explicit, verified lifecycle action.

    // Check for security update
    const securityUpdate = this.isSecurityUpdate(latestPlugin);

    return {
      hasUpdate: true,
      latestVersion: latestPlugin.version,
      updateType,
      autoUpdate,
      securityUpdate,
      plugin: latestPlugin,
    };
  }

  /**
   * Compare version strings
   */
  compareVersions(version1, version2) {
    const utils =
      typeof module !== 'undefined' && module.exports ? require('./PluginVersionUtils') : window.PluginVersionUtils;
    return utils.compare(version1, version2);
  }

  /**
   * Determine update type (major, minor, patch)
   */
  determineUpdateType(currentVersion, newVersion) {
    const current = currentVersion.split('.').map(Number);
    const latest = newVersion.split('.').map(Number);

    if (latest[0] > current[0]) return 'major';
    if (latest[1] > current[1]) return 'minor';
    if (latest[2] > current[2]) return 'patch';

    return 'unknown';
  }

  /**
   * Check if update type should auto-update
   */
  shouldAutoUpdate(updateType) {
    switch (updateType) {
      case 'patch':
        return true;
      case 'minor':
        return true;
      case 'major':
        return false;
      default:
        return false;
    }
  }

  /**
   * Check if this is a security update
   */
  isSecurityUpdate(plugin) {
    return plugin.securityUpdate === true;
  }

  /**
   * Update plugin to latest version
   */
  async updatePlugin(pluginId, options = {}) {
    if (options.automatic) throw new Error('Automatic plugin updates are disabled; explicit update required');
    this.activeUpdates ||= new Set();
    if (this.activeUpdates.has(pluginId)) throw new Error('Plugin update already in progress');
    this.activeUpdates.add(pluginId);
    try {
      console.log(`📦 Starting update for plugin: ${pluginId}`);

      const installedPlugin = this.marketplace.installedPlugins.get(pluginId);
      if (!installedPlugin) {
        throw new Error(`Plugin ${pluginId} is not installed`);
      }

      // Check for available update
      const updateInfo = await this.checkPluginUpdate(pluginId, installedPlugin);
      if (!updateInfo.hasUpdate) {
        if (updateInfo.unavailable) throw new Error(updateInfo.reason || 'Verified update unavailable');
        console.log(`✅ Plugin ${pluginId} is already up to date`);
        return { success: true, action: 'already-updated' };
      }

      if (
        options.reviewed &&
        (options.reviewed.version !== updateInfo.plugin.version ||
          options.reviewed.archiveSha256 !== updateInfo.plugin.archiveSha256 ||
          options.reviewed.security?.checksum !== updateInfo.plugin.security?.checksum ||
          JSON.stringify(options.reviewed.permissions || []) !== JSON.stringify(updateInfo.plugin.permissions || []))
      ) {
        throw new Error('Release changed since confirmation. Review the new release.');
      }
      const fromVersion = installedPlugin.version;
      // Create rollback point
      const rollbackPoint = await this.createRollbackPoint(pluginId, installedPlugin);

      try {
        // Perform the update
        await this.performUpdate(pluginId, updateInfo, options.reviewPlan);

        // Record update history
        await this.recordUpdateHistory(pluginId, {
          fromVersion,
          toVersion: updateInfo.latestVersion,
          updateType: updateInfo.updateType,
          success: true,
          timestamp: new Date(),
          automatic: options.automatic || false,
        });

        // Update statistics
        this.stats.totalUpdates++;
        if (options.automatic) {
          this.stats.automaticUpdates++;
        } else {
          this.stats.manualUpdates++;
        }

        if (updateInfo.securityUpdate) {
          this.stats.securityUpdates++;
        }

        console.log(`✅ Plugin ${pluginId} updated successfully to v${updateInfo.latestVersion}`);

        // Emit update event
        this.marketplace.emitEvent('plugin-updated', {
          pluginId,
          fromVersion,
          toVersion: updateInfo.latestVersion,
          updateType: updateInfo.updateType,
          automatic: options.automatic || false,
        });

        return {
          success: true,
          fromVersion,
          toVersion: updateInfo.latestVersion,
          updateType: updateInfo.updateType,
        };
      } catch (error) {
        // Update failed - attempt rollback
        console.error(`❌ Plugin update failed for ${pluginId}:`, error);

        try {
          await this.rollbackPlugin(pluginId, undefined, rollbackPoint?.snapshotId);
          console.log(`🔄 Plugin ${pluginId} rolled back successfully`);
        } catch (rollbackError) {
          this.stats.failedUpdates++;
          throw new Error(`Update failed: ${error.message}; rollback failed: ${rollbackError.message}`);
        }

        this.stats.failedUpdates++;
        throw error;
      }
    } catch (error) {
      console.error(`❌ Failed to update plugin ${pluginId}:`, error);
      throw error;
    } finally {
      this.activeUpdates.delete(pluginId);
    }
  }

  /**
   * Perform the actual update
   */
  async performUpdate(pluginId, updateInfo, reviewPlan) {
    console.log(`🔧 Performing update for ${pluginId}...`);

    const result = await this.marketplace.installPlugin(pluginId, {
      ...(reviewPlan ? { reviewPlan } : {}),
      force: true,
      requireDisk: true,
      plugin: updateInfo.plugin,
    });
    if (!result?.success || result.results?.some(entry => !entry.success)) {
      throw new Error('Plugin update installation failed');
    }
    const installed = this.marketplace.installedPlugins.get(pluginId);
    if (installed?.version !== updateInfo.latestVersion || installed.verificationStatus !== 'verified') {
      throw new Error('Installed update receipt mismatch');
    }
    return result;
  }

  /**
   * Create rollback point
   */
  async createRollbackPoint(pluginId, installedPlugin) {
    console.log(`💾 Creating rollback point for ${pluginId}...`);

    await this.marketplace.verifyInstalledPackage(installedPlugin);
    if (!window.electronAPI?.backupPluginPackage) throw new Error('Plugin backup API unavailable');
    const installPath = this.marketplace.pluginManager.pathResolver.getInstallPath(pluginId);
    const backup = await window.electronAPI.backupPluginPackage({
      pluginId,
      installPath,
      version: installedPlugin.version,
    });
    if (
      !backup?.success ||
      backup.packageSha256 !== installedPlugin.packageSha256 ||
      backup.installedSha256 !== installedPlugin.installedSha256 ||
      !backup.snapshotId
    ) {
      throw new Error(backup?.error || 'Plugin backup receipt mismatch');
    }
    const rollbackPoint = {
      snapshotId: backup.snapshotId,
      installPath,
      pluginId,
      version: installedPlugin.version,
      packageSha256: backup.packageSha256,
      installedSha256: backup.installedSha256,
      timestamp: new Date(),
      metadata: JSON.parse(JSON.stringify(installedPlugin)),
    };

    if (!this.rollbackPoints.has(pluginId)) {
      this.rollbackPoints.set(pluginId, []);
    }

    const rollbackHistory = this.rollbackPoints.get(pluginId);
    rollbackHistory.unshift(rollbackPoint);

    // Keep only recent rollback points
    if (rollbackHistory.length > 5) {
      rollbackHistory.splice(5);
    }

    await this.saveRollbackPoints();
    return rollbackPoint;
  }

  /**
   * Rollback plugin to previous version
   */
  async rollbackPlugin(pluginId, targetVersion = null, snapshotId = null) {
    try {
      console.log(`🔄 Rolling back plugin: ${pluginId}`);

      const rollbackHistory = this.rollbackPoints.get(pluginId);
      if (!rollbackHistory || rollbackHistory.length === 0) {
        throw new Error(`No rollback points available for plugin ${pluginId}`);
      }

      // Find target rollback point
      let rollbackPoint;
      if (snapshotId) {
        rollbackPoint = rollbackHistory.find(rp => rp.snapshotId === snapshotId);
        if (!rollbackPoint) throw new Error('Exact rollback snapshot not found');
      } else if (targetVersion) {
        rollbackPoint = rollbackHistory.find(rp => rp.version === targetVersion);
        if (!rollbackPoint) {
          throw new Error(`Rollback point for version ${targetVersion} not found`);
        }
      } else {
        rollbackPoint = rollbackHistory[0]; // Most recent
      }

      // Perform rollback
      const currentPlugin = this.marketplace.installedPlugins.get(pluginId);
      const currentVersion = currentPlugin?.version || null;
      if (
        !currentPlugin ||
        currentPlugin.source !== rollbackPoint.metadata?.source ||
        currentPlugin.sourceUrl !== rollbackPoint.metadata?.sourceUrl ||
        rollbackPoint.installPath !== this.marketplace.pluginManager.pathResolver.getInstallPath(pluginId)
      ) {
        throw new Error('Rollback source or target mismatch');
      }

      if (
        !rollbackPoint.snapshotId ||
        !this.marketplace.validDigest(rollbackPoint.packageSha256) ||
        !this.marketplace.validDigest(rollbackPoint.installedSha256) ||
        rollbackPoint.metadata?.packageSha256 !== rollbackPoint.packageSha256 ||
        rollbackPoint.metadata?.installedSha256 !== rollbackPoint.installedSha256 ||
        !window.electronAPI?.restorePluginPackage
      ) {
        throw new Error('Rollback point has no restorable package');
      }
      // Never overwrite an unrecognized current target after a failed update.
      // The main-process compare-and-swap rechecks this verified receipt.
      await this.marketplace.verifyInstalledPackage(currentPlugin);
      const restored = await window.electronAPI.restorePluginPackage({
        pluginId,
        installPath: rollbackPoint.installPath,
        snapshotId: rollbackPoint.snapshotId,
        expectedVersion: rollbackPoint.version,
        expectedPackageSha256: rollbackPoint.packageSha256,
        expectedInstalledSha256: rollbackPoint.installedSha256,
        expectedCurrentInstalledSha256: currentPlugin.installedSha256,
      });
      if (
        !restored?.success ||
        restored.attested !== true ||
        restored.manifest?.id !== pluginId ||
        restored.manifest?.version !== rollbackPoint.version ||
        restored.packageSha256 !== rollbackPoint.packageSha256 ||
        restored.installedSha256 !== rollbackPoint.installedSha256
      ) {
        throw new Error(restored?.error || 'Rollback package version mismatch');
      }
      const definition = this.marketplace.preparePluginDefinitionForRegistration(pluginId, {
        ...restored.manifest,
        codeExecutionBlocked: true,
      });
      if (this.marketplace.pluginManager.getPlugin(pluginId)) {
        await this.marketplace.pluginManager.uninstallPlugin(pluginId, { keepFiles: true, notify: false });
      }
      await this.marketplace.pluginManager.registerPlugin(pluginId, definition);
      if (!this.marketplace.pluginManager.getPlugin(pluginId)) throw new Error('Rollback registration failed');
      this.marketplace.installedPlugins.set(pluginId, {
        ...rollbackPoint.metadata,
        verificationStatus: 'verified',
        autoUpdate: false,
        rolledBackAt: new Date(),
        rolledBackFrom: currentVersion,
      });

      // Save updated registry
      try {
        await this.marketplace.saveInstalledPluginsRegistry(pluginId);
      } catch (error) {
        this.marketplace.installedPlugins.get(pluginId).verificationStatus = 'persistence-failed';
        await this.marketplace.pluginManager.uninstallPlugin(pluginId, { keepFiles: true, notify: false });
        throw error;
      }
      this.stats.rollbacks++;

      console.log(`✅ Plugin ${pluginId} rolled back from v${currentVersion} to v${rollbackPoint.version}`);

      return {
        success: true,
        fromVersion: currentVersion,
        toVersion: rollbackPoint.version,
      };
    } catch (error) {
      console.error(`❌ Failed to rollback plugin ${pluginId}:`, error);
      throw error;
    }
  }

  /**
   * Setup automatic update checking
   */
  setupAutomaticUpdateChecking() {
    if (!this.config.enableAutoUpdates) {
      console.log('⏸️ Automatic updates disabled');
      return;
    }

    console.log(`⏰ Setting up automatic update checking`);

    // Initial check after startup
    setTimeout(() => {
      this.performAutomaticUpdateCheck();
    }, 30000); // 30 seconds after startup

    // Regular interval checks
    setInterval(() => {
      this.performAutomaticUpdateCheck();
    }, this.config.updateCheckInterval);
  }

  /**
   * Perform automatic update check and updates
   */
  async performAutomaticUpdateCheck() {
    try {
      console.log('🔄 Performing automatic update check...');

      const updateCheck = await this.checkForUpdates();
      const autoUpdates = updateCheck.availableUpdates.filter(update => update.autoUpdate);

      if (autoUpdates.length === 0) {
        console.log('✅ No automatic updates available');
        return;
      }

      console.log(`📦 Found ${autoUpdates.length} automatic updates`);

      // Update plugins automatically
      for (const update of autoUpdates) {
        try {
          await this.updatePlugin(update.pluginId, { automatic: true });
        } catch (error) {
          console.error(`❌ Automatic update failed for ${update.pluginId}:`, error);
        }
      }

      console.log(`✅ Automatic updates completed`);
    } catch (error) {
      console.error('❌ Automatic update check failed:', error);
    }
  }

  /**
   * Load update history
   */
  async loadUpdateHistory() {
    const historyData = this.marketplace.configManager?.get('updates.history') || {};

    for (const [pluginId, history] of Object.entries(historyData)) {
      this.updateHistory.set(pluginId, history);
    }

    console.log(`📚 Loaded update history for ${this.updateHistory.size} plugins`);
  }

  /**
   * Record update history
   */
  async recordUpdateHistory(pluginId, updateRecord) {
    if (!this.updateHistory.has(pluginId)) {
      this.updateHistory.set(pluginId, []);
    }

    const history = this.updateHistory.get(pluginId);
    history.unshift(updateRecord);

    // Keep only recent history (last 20 updates)
    if (history.length > 20) {
      history.splice(20);
    }

    this.saveUpdateHistory();
  }

  /**
   * Save update history
   */
  saveUpdateHistory() {
    if (this.marketplace.configManager) {
      const historyData = {};
      for (const [pluginId, history] of this.updateHistory) {
        historyData[pluginId] = history;
      }
      this.marketplace.configManager.set('updates.history', historyData);
    }
  }

  /**
   * Load rollback points
   */
  async loadRollbackPoints() {
    const rollbackData = this.marketplace.configManager?.get('marketplace.rollbacks') || {};

    for (const [pluginId, points] of Object.entries(rollbackData)) {
      this.rollbackPoints.set(pluginId, points);
    }

    console.log(`💾 Loaded rollback points for ${this.rollbackPoints.size} plugins`);
  }

  /**
   * Save rollback points
   */
  async saveRollbackPoints() {
    if (!this.marketplace.configManager?.setAndSaveImmediate) {
      throw new Error('Durable rollback metadata persistence unavailable');
    }
    const rollbackData = Object.fromEntries(this.rollbackPoints);
    if (!(await this.marketplace.configManager.setAndSaveImmediate('marketplace.rollbacks', rollbackData))) {
      throw new Error('Failed to persist rollback metadata');
    }
  }

  /**
   * Get update statistics
   */
  getUpdateStats() {
    return {
      ...this.stats,
      updateQueue: this.updateQueue.size,
      autoUpdateEnabled: this.config.enableAutoUpdates,
    };
  }
}

// Export for module systems
if (typeof module !== 'undefined' && module.exports) {
  module.exports = PluginUpdateManager;
} else if (typeof window !== 'undefined') {
  window.PluginUpdateManager = PluginUpdateManager;
}
