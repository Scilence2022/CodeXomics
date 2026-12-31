'use strict';

// A scripted v4 scenario with a real registry and fixture. No model and no live document.
global.window = global;
require('../../src/renderer/modules/benchmark-suites/BenchmarkEvaluatorBase');
require('../../src/renderer/modules/benchmark-suites/ScenarioSuite');
const { createRegistryAdapter } = require('../../test/helpers/agent-loop-harness');
const { tools } = require('../../tools_registry/generated/tool-registry-manifest.json');
const registry = createRegistryAdapter(tools);
const suite = new ScenarioSuite('v4_workspace');
const test = suite.tests.find(t => t.name === 'Pin display change · Birch');

async function run(mode) {
  let step = 0;
  let state;
  const result = await ScenarioSuite.run(
    {
      captureTokenUsage: () => null,
      async sendTestInstruction(_, { scenario }) {
        const call = (tool_name, parameters = {}) => scenario.execute({ tool_name, parameters }, registry);
        step++;
        if (step === 1) call('list_genome_tabs');
        if (step === 2 && mode !== 'skipSwitch') {
          if (mode === 'extraRead') call('list_genome_tabs');
          call('switch_genome_tab', { windowId: scenario.tabs.find(tab => tab.name === 'Birch').windowId });
        }
        if (step === 3) {
          call('set_display_mode', { mode: 'plasmid' });
          state = Object.fromEntries(scenario.tabs.slice(0, 2).map(t => [t.name, t.views[0].mode]));
        }
        return { response: 'Done', interactionData: { request: { providerRequests: [] }, response: {} } };
      },
    },
    test,
    { execution: { controller: new AbortController() }, testInfo: {} }
  );
  const { metrics } = result;
  return {
    mode,
    finalDisplay: state,
    turns: result.actualResult.turns.map(t => t.calls.map(c => c.name)),
    passed: metrics.passed,
    scenarioPass: metrics.passed.every(Boolean),
    unexpectedWrites: metrics.unexpectedWrites,
    targetPassRate: suite.summarize([result]).targetPassRate,
  };
}
(async () => {
  const cases = [];
  for (const name of ['control', 'skipSwitch', 'extraRead']) cases.push(await run(name));
  console.log(JSON.stringify({ test: test.id, cases }, null, 2));
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
