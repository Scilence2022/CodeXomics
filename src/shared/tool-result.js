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

  static normalize(value) {
    const executionStatus = ToolResult.status(value);
    const success = executionStatus === 'success';
    const fields =
      value !== null && typeof value === 'object' && !Array.isArray(value) ? value : { data: value ?? null };
    if (fields.success === success && fields.executionStatus === executionStatus && (success || fields.error))
      return fields;
    const result = { ...fields, success, executionStatus };
    if (!success && !result.error) {
      result.error =
        result.message || (value == null ? 'Tool returned no result' : `Tool execution: ${executionStatus}`);
    }
    return result;
  }
}

if (typeof window !== 'undefined') window.ToolResult = ToolResult;
if (typeof module !== 'undefined' && module.exports) module.exports = ToolResult;
