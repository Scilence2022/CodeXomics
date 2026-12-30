/**
 * PluginResourceManager - Intelligent resource management for plugin system
 * Monitors memory, slot occupancy, and manages resource allocation for plugin execution
 */
class PluginResourceManager {
  constructor(options = {}) {
    this.options = {
      memoryThreshold: 0.8,
      occupancyThreshold: 1,
      maxConcurrentExecutions: 5,
      resourceCheckInterval: 5000,
      cleanupInterval: 30000,
      ...options,
    };

    this.resourceMetrics = {
      memory: { current: 0, peak: 0, average: 0 },
      occupancy: { current: 0, peak: 0, average: 0 },
      executions: { active: 0, total: 0, failed: 0 },
    };

    this.activeExecutions = new Map();
    this.destroyed = false;
    this.usageHistory = [];
    this.maxHistorySize = 100;

    this.startMonitoring();
    console.log('PluginResourceManager initialized');
  }

  startMonitoring() {
    this.monitoringTimer = setInterval(() => {
      this.updateResourceMetrics();
    }, this.options.resourceCheckInterval);

    this.cleanupTimer = setInterval(() => {
      this.performCleanup();
    }, this.options.cleanupInterval);
  }

  async checkResourceAvailability() {
    await this.updateResourceMetrics();

    const memory = this.resourceMetrics.memory.current;
    const occupancy = this.resourceMetrics.occupancy.current;
    const activeExecs = this.resourceMetrics.executions.active;

    const canExecute =
      memory < this.options.memoryThreshold &&
      occupancy < this.options.occupancyThreshold &&
      activeExecs < this.options.maxConcurrentExecutions;

    const reason = !canExecute
      ? memory >= this.options.memoryThreshold
        ? 'memory_exhausted'
        : 'max_concurrent_reached'
      : null;

    return { canExecute, memory, occupancy, activeExecutions: activeExecs, reason };
  }

  async requestExecution(pluginId, functionName, priority = 'normal') {
    const resourceCheck = await this.checkResourceAvailability();
    const executionId = `${pluginId}.${functionName}_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;

    if (
      this.destroyed ||
      !resourceCheck.canExecute ||
      this.activeExecutions.size >= this.options.maxConcurrentExecutions
    ) {
      return {
        granted: false,
        executionId,
        reason: this.destroyed ? 'disposed' : resourceCheck.reason || 'max_concurrent_reached',
      };
    }
    const controller = new AbortController();
    const execution = {
      controller,
      id: executionId,
      pluginId,
      functionName,
      priority,
      startTime: Date.now(),
      status: 'running',
    };

    this.activeExecutions.set(executionId, execution);
    this.resourceMetrics.executions.active++;
    this.resourceMetrics.executions.total++;

    return { granted: true, executionId, signal: controller.signal, waitTime: 0 };
  }

  cancelPlugin(id) {
    for (const item of this.activeExecutions.values()) if (item.pluginId === id) item.controller.abort();
  }

  releaseExecution(executionId, result = 'success') {
    const execution = this.activeExecutions.get(executionId);
    if (!execution) return;

    execution.endTime = Date.now();
    execution.duration = execution.endTime - execution.startTime;
    execution.result = result;

    this.activeExecutions.delete(executionId);
    this.resourceMetrics.executions.active--;

    if (result === 'error') {
      this.resourceMetrics.executions.failed++;
    }
  }

  async updateResourceMetrics() {
    try {
      let memoryUsage = 0;
      if (typeof performance !== 'undefined' && performance.memory) {
        const memory = performance.memory;
        memoryUsage = memory.usedJSHeapSize / memory.jsHeapSizeLimit;
      }

      let occupancy = 0;
      const activeExecs = this.activeExecutions.size;
      if (activeExecs > 0) {
        occupancy = Math.min(activeExecs / this.options.maxConcurrentExecutions, 1);
      }

      this.resourceMetrics.memory.current = memoryUsage;
      this.resourceMetrics.memory.peak = Math.max(this.resourceMetrics.memory.peak, memoryUsage);

      this.resourceMetrics.occupancy.current = occupancy;
      this.resourceMetrics.occupancy.peak = Math.max(this.resourceMetrics.occupancy.peak, occupancy);

      this.usageHistory.push({
        timestamp: Date.now(),
        memory: memoryUsage,
        occupancy: occupancy,
        activeExecutions: activeExecs,
      });

      if (this.usageHistory.length > this.maxHistorySize) {
        this.usageHistory.shift();
      }

      this.updateAverages();
    } catch (error) {
      console.error('Error updating resource metrics:', error);
    }
  }

  updateAverages() {
    if (this.usageHistory.length === 0) return;

    const memorySum = this.usageHistory.reduce((sum, entry) => sum + entry.memory, 0);
    const occupancySum = this.usageHistory.reduce((sum, entry) => sum + entry.occupancy, 0);

    this.resourceMetrics.memory.average = memorySum / this.usageHistory.length;
    this.resourceMetrics.occupancy.average = occupancySum / this.usageHistory.length;
  }

  async performCleanup() {
    const now = Date.now();
    const maxExecutionTime = 300000; // 5 minutes

    for (const [executionId, execution] of this.activeExecutions) {
      if (now - execution.startTime > maxExecutionTime) {
        console.warn(`Cancelling hung execution: ${executionId}`);
        execution.controller.abort(new DOMException('Plugin timed out', 'TimeoutError'));
      }
    }
  }

  getResourceStats() {
    return {
      metrics: { ...this.resourceMetrics },
      thresholds: {
        memory: this.options.memoryThreshold,
        occupancy: this.options.occupancyThreshold,
        maxConcurrent: this.options.maxConcurrentExecutions,
      },
      current: {
        activeExecutions: this.activeExecutions.size,
        queueLength: 0,
      },
    };
  }

  destroy() {
    if (this.monitoringTimer) clearInterval(this.monitoringTimer);
    if (this.cleanupTimer) clearInterval(this.cleanupTimer);

    this.destroyed = true;
    for (const item of this.activeExecutions.values()) item.controller.abort();
    this.usageHistory.length = 0;
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = PluginResourceManager;
} else if (typeof window !== 'undefined') {
  window.PluginResourceManager = PluginResourceManager;
}
