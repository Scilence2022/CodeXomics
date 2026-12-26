// A live genome owns one set of domain services, independent of who
// requested the operation. The adapter supplies legacy tool methods and
// plugin access while existing UI consumers share the same service objects.
const GenomeExecutionBase =
  typeof module !== 'undefined' && module.exports ? require('./ToolExecutionService') : window.ToolExecutionService;

class GenomeToolExecutor extends GenomeExecutionBase {
  constructor(browser, adapter, classes = window) {
    super(browser, adapter);
    this.services = { execution: this };
    adapter.services = this.services;
    for (const [key, name] of [
      ['file', 'FileOperationService'],
      ['analysis', 'GenomeAnalysisService'],
      ['protein', 'ProteinService'],
      ['blast', 'BlastService'],
      ['annotation', 'AnnotationService'],
      ['annotationWorkflow', 'AnnotationResearchWorkflowService'],
      ['restriction', 'RestrictionDigestService'],
      ['gel', 'GelElectrophoresisService'],
      ['cloning', 'CloningService'],
    ]) {
      const Service = classes[name];
      if (!Service) continue;
      try {
        this.services[key] = new Service(browser, adapter);
      } catch (error) {
        console.warn('[GenomeToolExecutor] Could not initialize ' + name, error);
      }
    }
  }

  executeExternal(toolName, parameters, executionContext, signal) {
    return this.execute(toolName, parameters, {
      bypassAgent: true,
      externalRequest: true,
      executionContext,
      signal,
    });
  }
}

if (typeof window !== 'undefined') window.GenomeToolExecutor = GenomeToolExecutor;
if (typeof module !== 'undefined' && module.exports) module.exports = GenomeToolExecutor;
