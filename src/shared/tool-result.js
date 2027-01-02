// Keep domain fields (including job status) available at their original paths.
class ToolResult {
  static status(value) {
    if (value == null) return 'failed';
    // A successful query may describe a failed background job.
    const status = value.executionStatus ?? (value.success === true ? undefined : value.status);
    if (value.cancelled || value.canceled || status === 'cancelled' || status === 'canceled') return 'cancelled';
    if (value.isTimeout || status === 'timeout' || value.error?.name === 'TimeoutError') return 'timeout';
    if (status === 'partial') return 'partial';
    if (
      value.success === false ||
      value.ok === false ||
      value.isError === true ||
      status === 'failed' ||
      status === 'error' ||
      (value.error && value.success !== true)
    ) {
      return 'failed';
    }
    return 'success';
  }

  // Project only bounded diagnostic identifiers and observed counts before
  // executors discard the failed payload. A workspace call adds one envelope.
  static failureMetadata(result) {
    const source = result.executedVia === 'ChatManager' && result.result?.success === false ? result.result : result;
    const metadata = {};
    if (result.errorCode) metadata.errorCode = result.errorCode;
    if (result.phase) metadata.phase = result.phase;
    if (result.sideEffectsOccurred === false) metadata.sideEffectsOccurred = false;
    if (result.phase === 'destination_validation') {
      metadata.diagnostic = {
        phase: result.phase,
        resolvedPath: result.resolvedPath,
        sideEffectsOccurred: result.sideEffectsOccurred,
        suggestedTools: result.suggestedTools,
        recoverable: result.recoverable,
      };
    } else if (['planning', 'simulation', 'verification'].includes(source.phase)) {
      const diagnostic = { phase: source.phase };
      if (typeof source.recoverable === 'boolean') diagnostic.recoverable = source.recoverable;
      if (source.sideEffectsOccurred === true) diagnostic.sideEffectsOccurred = true;
      else if (result.sideEffectsOccurred === false) diagnostic.sideEffectsOccurred = false;
      if (typeof source.constructId === 'string' && source.constructId) diagnostic.artifactRecorded = true;
      if (Number.isSafeInteger(source.totalIterations) && source.totalIterations >= 0) {
        diagnostic.actualIterations = source.totalIterations;
      }
      const diagnostics = source.verification?.diagnostics;
      if (Array.isArray(diagnostics)) {
        diagnostic.diagnostics = diagnostics
          .filter(
            item =>
              item?.severity === 'fail' && typeof item.code === 'string' && /^[A-Z][A-Z0-9_]{0,79}$/.test(item.code)
          )
          .slice(0, 8)
          .map(item => ({
            code: item.code,
            ...(source.phase === 'verification' &&
            typeof item.gate === 'string' &&
            /^G[0-9]_[a-zA-Z0-9_]{1,64}$/.test(item.gate)
              ? { gate: item.gate }
              : {}),
          }));
      }
      metadata.diagnostic = diagnostic;
    }
    return metadata;
  }

  static normalize(value) {
    const executionStatus = ToolResult.status(value);
    const success = executionStatus === 'success';
    const fields =
      value !== null && typeof value === 'object' && !Array.isArray(value) ? value : { data: value ?? null };
    // A workspace envelope can already carry a transport error while the
    // structured failure fields still live on the inner tool result.
    const nested =
      !success && fields.executedVia === 'ChatManager' && fields.result && typeof fields.result === 'object'
        ? fields.result
        : null;
    if (
      fields.success === success &&
      fields.executionStatus === executionStatus &&
      (success || fields.error) &&
      !(nested?.errorCode && !fields.errorCode) &&
      !(nested?.phase && !fields.phase)
    ) {
      return fields;
    }
    const result = { ...fields, success, executionStatus };
    if (value == null) result.errorCode = 'TOOL_NO_RESULT';
    if (!success && !result.error) {
      result.error =
        result.message ||
        nested?.error?.message ||
        nested?.error ||
        nested?.message ||
        (value == null ? 'Tool returned no result' : `Tool execution: ${executionStatus}`);
    }
    if (!success && !result.errorCode && nested?.errorCode) result.errorCode = nested.errorCode;
    if (!success && !result.phase && nested?.phase) result.phase = nested.phase;
    return result;
  }
}

if (typeof window !== 'undefined') window.ToolResult = ToolResult;
if (typeof module !== 'undefined' && module.exports) module.exports = ToolResult;
