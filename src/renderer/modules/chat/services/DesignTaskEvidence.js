// Turn-local evidence for a compound request. A tool's execution status alone
// cannot establish the content or delivery of an artifact.
class DesignTaskEvidence {
  static isDesignTool(tool) {
    return tool === 'run_experiment_design_workflow' || tool === 'design_and_verify_cloning';
  }

  static labels = {
    design: ['设计记录', 'design record'],
    protocol: ['引用方案匹配', 'referenced protocol match'],
    verification: ['六门验证证据', 'six verification records'],
    preparation: ['载体 PCR 线性化设计与验证', 'vector PCR linearization preparation'],
    tab: ['构建体标签页', 'construct tab'],
    report: ['完整报告已保存', 'saved complete report'],
  };

  static requested(language, message, protocolIds = []) {
    const text = language.maskQuoted(message);
    if (!/构建体|克隆|门验证|\b(?:construct|clon(?:e|ing)|gate)\b/i.test(text)) return [];
    if (language.isInstructional(text) || language.forbidsTools(text) || language.isNegative(text)) return [];
    const tab = /打开[^，。；]{0,12}?构建体(?:标签页|页签)|\bopen\b.{0,30}?\bconstruct\s+tab\b/i.test(text);
    const sixGates = /(?:6|六)\s*门验证|\b(?:six|6)[ -]gate\b/i.test(text);
    const report = /导出[^，。；]{0,12}?(?:实验|设计|克隆)?报告|\bexport\b.{0,40}?\breport\b/i.test(text);
    const design = /完成设计|克隆到|克隆至|克隆设计|\bclone\b.+?\binto\b|\bcloning design\b/i.test(text);
    const verification =
      sixGates ||
      (design &&
        /设计[\s、，,]*(?:并|和|及|再|然后)?\s*验证|\bdesign[\s,]*(?:and\s+|then\s+)?verif(?:y|ication)\b/i.test(text));
    if (!tab && !(design && (verification || report)) && !(verification && report)) return [];
    const effects = [];
    if (design) effects.push('design');
    if (design && (protocolIds.length || /引用的?实验方案|referenced protocol/i.test(text))) effects.push('protocol');
    if (verification) effects.push('verification');
    // An explicit constraint with no supported receipt must remain unresolved.
    if (
      design &&
      /(?:质粒(?:模[版板])?|载体|骨架|\b(?:plasmid|vector|backbone)\b)[^，,。.;；\n]{0,25}?PCR|PCR[^，,。.;；\n]{0,25}?(?:质粒|载体|骨架|\b(?:plasmid|vector|backbone)\b)/i.test(
        text
      )
    )
      {effects.push('preparation');}
    if (tab) effects.push('tab');
    if (report) effects.push('report');
    const locale = /\p{Script=Han}/u.test(text) ? 0 : 1;
    return effects.map(effect => ({
      capability: effect === 'design' ? 'design_record' : 'design_' + effect,
      artifactEffect: effect,
      clause: effect === 'verification' && !sixGates
        ? ['验证证据', 'verification evidence'][locale]
        : this.labels[effect][locale],
      count: 1,
      matcher: (_, record) =>
        record?.artifactEffect === effect &&
        (effect !== 'protocol' || (protocolIds.length > 0 && protocolIds.every(id => record.protocolIds.includes(id)))),
    }));
  }

  static valid(data) {
    return (
      data &&
      data.success !== false &&
      !data.cancelled &&
      !data.canceled &&
      !data.callOnly &&
      data.executed !== false &&
      !['cancelled', 'failed'].includes(data.executionStatus)
    );
  }

  // Capture only bounded metadata before generic result compaction.
  static read(tool, payload, params = {}) {
    const workflow = tool === 'run_experiment_design_workflow';
    const design = this.isDesignTool(tool);
    if (!design && !['verify_cloning_construct', 'open_construct_in_tab', 'export_cloning_protocol'].includes(tool))
      {return null;}
    const data = payload?.result ?? payload;
    const partial = workflow && data?.errorCode === 'DELIVERY_INCOMPLETE' && data?.executionStatus === 'partial';
    if (!partial && (!this.valid(payload) || !this.valid(data) || data.success !== true)) return null;
    if (partial && (data.cancelled || data.callOnly || data.executed === false || payload?.cancelled)) return null;

    // Batch autonomous design campaign receipt (`experimentType === 'batch'`)
    if (workflow && data.experimentType === 'batch' && Array.isArray(data.results) && data.results.length > 0) {
      if (data.passedCount !== data.totalTargets || data.results.some(r => !r?.success || !r.constructId)) return null;
      const batchEffects = ['design'];
      const allVerified = data.results.every(r => r.verificationPassed === true || r.verification?.passed === true);
      if (allVerified) batchEffects.push('verification');
      if (data.results.every(r => r.deliverables?.constructTab?.success && r.deliverables?.constructTab?.windowId)) {
        batchEffects.push('tab');
      }
      if (
        data.batchSummaryMarkdown ||
        data.results.every(r => r.deliverables?.report?.success && r.deliverables?.report?.delivery?.report === 'saved')
      ) {
        batchEffects.push('report');
      }
      return { id: data.workflowId || `batch:${data.results.map(r => r.constructId).join(',')}`, effects: batchEffects, protocolIds: [], partial: false };
    }

    const id = data.constructId;
    if (typeof id !== 'string' || !id.trim() || (params.constructId && params.constructId !== id)) return null;
    const effects = [];
    const verification = tool === 'verify_cloning_construct' ? data : design ? data.verification : null;
    const checks = verification?.checks;
    const complete =
      verification?.passed === true &&
      verification.status === 'pass' &&
      !verification.failCount &&
      !verification.warnCount &&
      !verification.notEvaluatedCount &&
      !verification.diagnostics?.some?.(d => ['warn', 'fail', 'error'].includes(d?.severity)) &&
      Array.isArray(checks) &&
      checks.length === 6 &&
      checks.some(c => c?.status === 'pass') &&
      [1, 2, 3, 4, 5, 6].every(n =>
        checks.some(
          c =>
            typeof c?.gate === 'string' &&
            c.gate.startsWith('G' + n + '_') &&
            ((c.status === 'not_applicable' && typeof c.summary === 'string' && c.summary.trim()) ||
              (c.status === 'pass' && typeof c.metrics === 'object' && Object.keys(c.metrics || {}).length > 0))
        )
      );
    const protocolIds = [];
    if (design && (partial || !['fail', 'incomplete'].includes(data.status))) {
      effects.push('design');
      if (data.pinnedProtocol?.id && !data.strategyEscalated && !data.optimization?.strategyEscalated) {
        protocolIds.push(data.pinnedProtocol.id);
        effects.push('protocol');
      }
      if (
        complete &&
        data.vectorPreparation === 'pcr' &&
        data.vectorPrimers?.forward?.sequence &&
        data.vectorPrimers?.reverse?.sequence
      ) {
        effects.push('preparation');
      }
    }
    if (complete && (design || tool === 'verify_cloning_construct')) effects.push('verification');
    const tab = workflow ? data.deliverables?.constructTab : tool === 'open_construct_in_tab' && data;
    if (this.valid(tab) && tab.success && tab.windowId && tab.constructId === id) effects.push('tab');
    const report = workflow ? data.deliverables?.report : tool === 'export_cloning_protocol' && data;
    if (
      this.valid(report) &&
      report.success &&
      report.constructId === id &&
      report.delivery?.report === 'saved' &&
      !report.reportEvidence?.missingSourceLengths &&
      !['fail', 'incomplete'].includes(report.reportEvidence?.status)
    )
      {effects.push('report');}
    return { id, effects, protocolIds, partial };
  }

  static receipt(record) {
    return record.artifactReceipt ?? this.read(record.tool, record.resultSummary, record.parameters);
  }

  static project(records) {
    const items = records.map(r => this.receipt(r)).filter(Boolean);
    const target = items.findLast(item => item.effects.includes('design')) || items.at(-1);
    return items
      .filter(item => item.id === target?.id)
      .flatMap(item => item.effects.map(artifactEffect => ({ artifactEffect, protocolIds: item.protocolIds })));
  }

  static duplicate(tool, state) {
    const effect =
      tool.tool_name === 'open_construct_in_tab'
        ? 'tab'
        : tool.tool_name === 'export_cloning_protocol'
          ? 'report'
          : null;
    if (!effect || !tool.parameters?.constructId || !state?.designRequirements?.some(r => r.artifactEffect === effect))
      {return false;}
    if (/再次|重新导出|再打开|另存|\b(?:again|twice|another|separate)\b/i.test(state.originalMessage)) return false;
    return state.records.some(r => {
      if (r.tool !== 'run_experiment_design_workflow' || r.status !== 'success') return false;
      const receipt = this.receipt(r);
      return receipt?.id === tool.parameters.constructId && receipt.effects.includes(effect);
    });
  }

  // Only exact, unambiguous codes may provide a phase for older receipts.
  static diagnosticPhase(code) {
    if (code === 'TM_MISMATCH_HIGH') return 'verification';
    if (code === 'SIMULATION_ERROR') return 'simulation';
    return null;
  }

  // Both executors discard non-partial failure payloads. The projected phase
  // and code are also available on ledger records after that boundary.
  static failureCategory(tool, { errorCode, phase }) {
    if (!this.isDesignTool(tool)) return null;
    if (tool === 'run_experiment_design_workflow' && errorCode === 'DELIVERY_INCOMPLETE') return 'delivery_incomplete';
    if (errorCode === 'VERIFICATION_INCOMPLETE') return 'verification_incomplete';
    const reported = this.diagnosticPhase(errorCode);
    if (reported && (!phase || phase === reported)) return errorCode.toLowerCase();
    if (['planning', 'simulation', 'verification'].includes(phase)) return phase + '_failed';
    if (errorCode === 'VERIFICATION_FAILED') return 'verification_failed';
    return null;
  }

  static shouldStop(result) {
    if (!this.isDesignTool(result.tool)) return false;
    if (result.success === false && this.failureCategory(result.tool, result)) return true;
    const data = result.result?.result ?? result.result;
    return data?.status === 'incomplete' || data?.verification?.passed === false;
  }

  static failureNotice(results, zh) {
    const messages = new Map([
      ['planning_failed', ['规划失败', 'Planning failed']],
      ['simulation_failed', ['模拟失败', 'Simulation failed']],
      ['verification_failed', ['验证失败', 'Verification failed']],
      ['verification_incomplete', ['验证未完成', 'Verification incomplete']],
      ['tm_mismatch_high', ['验证失败（TM_MISMATCH_HIGH）', 'Verification failed (TM_MISMATCH_HIGH)']],
      ['simulation_error', ['模拟失败（SIMULATION_ERROR）', 'Simulation failed (SIMULATION_ERROR)']],
    ]);
    const lines = new Set();
    for (const result of results) {
      if (result.success !== false) continue;
      if (result.errorCode === 'LOCAL_HANDLER_UNAVAILABLE') {
        if (result.tool === 'get_protocol') {
          lines.add(zh
            ? '当前工作区未绑定 get_protocol，未执行查询，无法判断方案是否存在。'
            : 'The workspace has no get_protocol handler. No lookup ran, so the protocol’s availability is unknown.');
          continue;
        }
        lines.add(zh
          ? '当前工作区缺少本地工具处理器，调用未执行。'
          : 'A local tool handler was unavailable. That call did not run.');
        continue;
      }
      if (result.errorCode === 'TOOL_NO_RESULT') {
        lines.add(zh ? '工具未返回结果。' : 'A tool returned no result.');
        continue;
      }
      const message = messages.get(this.failureCategory(result.tool, result))?.[zh ? 0 : 1];
      if (!message) continue;
      const count = result.diagnostic?.actualIterations;
      let line = message;
      if (Number.isSafeInteger(count) && count >= 0) {
        line += zh ? `，实际迭代 ${count} 次` : `. The tool ran ${count} iteration${count === 1 ? '' : 's'}`;
      }
      lines.add(line + (zh ? '。' : '.'));
    }
    return [...lines].join('\n');
  }

  static notice(state, pending, results = []) {
    const zh = /\p{Script=Han}/u.test(state.originalMessage);
    const missing = pending.map(step => step.clause || step.capability);
    // A partial result can include additional deliveries outside the request checklist.
    // Only render fixed labels from this round, never the tool's free-form error.
    const labels = new Map([
      ['construct_tab', this.labels.tab],
      ['report', this.labels.report],
      ['saved_primers', ['引物保存记录', 'saved primer records']],
      ['gel', ['凝胶模拟记录', 'gel simulation record']],
      ['project_record', ['项目记录', 'project record']],
    ]);
    for (const result of results) {
      if (result.tool !== 'run_experiment_design_workflow' || result.errorCode !== 'DELIVERY_INCOMPLETE') continue;
      const data = result.result?.result ?? result.result;
      if (data?.executionStatus !== 'partial' || !Array.isArray(data.missingDeliveries)) continue;
      for (const key of data.missingDeliveries) {
        const label = labels.get(key)?.[zh ? 0 : 1];
        if (label && !missing.includes(label)) missing.push(label);
      }
    }
    if (!missing.length) missing.push(zh ? '工作流交付凭据' : 'workflow delivery evidence');
    const confirmed = state.designRequirements.filter(
      r => !missing.includes(r.clause) && !pending.some(p => p.capability === r.capability)
    );
    const join = zh ? '、' : ', ';
    return [
      zh ? '任务未完成。' : 'Task incomplete.',
      this.failureNotice(results, zh),
      confirmed.length &&
        (zh ? '已有证据的项目包括 ' : 'Confirmed items include ') + confirmed.map(r => r.clause).join(join),
      (zh ? '缺少证据的项目包括 ' : 'Missing evidence for ') + missing.join(join),
    ]
      .filter(Boolean)
      .join('\n\n');
  }
}

if (typeof module !== 'undefined' && module.exports) module.exports = DesignTaskEvidence;
else window.DesignTaskEvidence = DesignTaskEvidence;
