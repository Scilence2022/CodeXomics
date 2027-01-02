const designEffects = typeof module !== 'undefined' && module.exports ? require('./DesignTaskEvidence') : window.DesignTaskEvidence;

class TurnRequirements {
  static isInterimActionResponse(responseText) {
    if (!responseText || typeof responseText !== 'string') return false;
    // A confirmation such as "The tab is open. Let me know if you need
    // anything else" is not a promise to act. Look for an action *after*
    // the planning phrase in the same sentence.
    const englishPlanning =
      /\b(?:i['’]ll|i\s+will|let\s+me(?!\s+know\b)|i['’]m\s+going\s+to|i\s+need\s+to|i\s+can\s+start\s+by|first,?\s+i)\b[^.!?\n]{0,100}?\b(?:us(?:e|ing)|call(?:ing)?|search(?:ing)?|find(?:ing)?|locat(?:e|ing)|select(?:ing)?|navigat(?:e|ing)|open(?:ing)?|load(?:ing)?|fetch(?:ing)?|run(?:ning)?|calculat(?:e|ing)|analy[sz](?:e|ing)|check(?:ing)?|retriev(?:e|ing)|execut(?:e|ing))\b/i.test(
        responseText
      );
    const chinesePlanning =
      /(我会|我将|让我|接下来|首先).{0,24}(使用|调用|搜索|查找|定位|选择|导航|打开|加载|运行|计算|分析|执行)/.test(
        responseText
      );
    return englishPlanning || chinesePlanning;
  }

  // The verbs the app's own tools are named after. A gap here is not cosmetic:
  // requestRequiresToolExecution anchors on the leading verb, so a request whose
  // first word is missing from this list is read as informational and every
  // state-changing call the model makes for it is suppressed unexecuted.
  // "take a screenshot of all tracks" was refused this way until "take" was
  // listed. The everyday verbs at the end (take, display, plot, go, make, ...)
  // also read as plain English, so requestRequiresToolExecution additionally
  // demands app or genomics context for them: "take a break" stays a chat.
  static getActionVerbPattern() {
    return '(?:select|highlight|choose|pick|activate|set|open|close|switch|navigate|jump|zoom|pan|scroll|search|find|locate|detect|identify|load|import|export|download|save|archive|delete|create|add|remove|clear|cut|edit|update|modify|rename|replace|apply|configure|calculate|compute|analy[sz]e|assess|predict|translate|align|run|execute|start|stop|pause|resume|show|hide|toggle|expand|collapse|view|check|inspect|read|change|fetch|get|list|retrieve|filter|sort|extract|annotate|compare|convert|summari[sz]e|generate|perform|design|simulate|copy|paste|insert|bookmark|restore|reset|capture|snapshot|install|uninstall|enable|disable|validate|merge|rollback|reject|cancel|resolve|assign|decompose|balance|optimize|retry|take|display|render|plot|draw|visuali[sz]e|print|go|move|make)';
  }
  static getRequestedGelOperation(chat, query) {
    const message = String(query || '').toLowerCase();
    const handles = new Set(message.match(/\bgel-[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\b/g));
    const gelWindowId = handles.size === 1 ? [...handles][0] : undefined;
    const namesGel = handles.size > 0 || /\b(?:gels?|electrophoresis|agarose)\b|凝胶|电泳|琼脂糖/.test(message);
    const displaySetting =
      /\b(?:ladder|marker lane|stain(?:ing)?|colou?r scheme|concentration)\b|梯度|标准品|染色|颜色|浓度/.test(message);
    const refersBack =
      /\b(?:it|that one|(?:the )?(?:first|second|last|previous) one)\b|把它|(?:这|那|第[一二三四五\d]+)[个张]|上一[个张]/.test(
        message
      );
    const followsGel = Boolean(
      refersBack &&
      chat.services?.gel?.gelWindows?.size &&
      (displaySetting ||
        /\b(?:gels?|electrophoresis|agarose)\b|凝胶|电泳|琼脂糖/i.test(
          String(chat.chatHistory?.findLast(item => item.role === 'assistant')?.content || '')
        ))
    );
    if (!namesGel && !followsGel) return null;

    // A sample or digest supplies a new gel, even when a ladder is specified.
    if (
      /\b(?:open|show|display|plot)\b.*?\b(?:fragments?|samples?|\d+\s*bp)\b/.test(message) &&
      /\bgels?\b/.test(message) &&
      !handles.size &&
      !followsGel
    ) {
      return { tool: 'simulate_gel_electrophoresis', update: false };
    }
    if (/\bsimulate(?:_gel_electrophoresis)?\b|模拟|\b(?:create|run|visuali[sz]e)\b.*?\bgels?\b/.test(message)) {
      return { tool: 'simulate_gel_electrophoresis', update: handles.size > 0, gelWindowId };
    }
    if (
      /\b(?:edit|update|modify|change|rename|replace|set|make|configure)\b|编辑|更新|修改|改[为成]|换[为成]|重命名|设置/.test(
        message
      ) ||
      (displaySetting &&
        /\b(?:show|hide|switch|use)\b|显示|隐藏|切换/.test(message) &&
        !/\b(?:browser|list)\b|浏览器|列出/.test(message))
    ) {
      return { tool: 'simulate_gel_electrophoresis', update: true, gelWindowId };
    }
    if (/\b(?:list|which)\b|列出|有哪些/.test(message) && !displaySetting) {
      return { tool: 'toggle_gel_electrophoresis', action: 'list' };
    }
    if (/\b(?:close|hide)\b|关闭|隐藏/.test(message)) {
      return { tool: 'toggle_gel_electrophoresis', action: 'close', gelWindowId };
    }
    if (/\btoggle\b|切换/.test(message) && !displaySetting) {
      return { tool: 'toggle_gel_electrophoresis', action: 'toggle', gelWindowId };
    }
    if (
      /\b(?:reopen|open)\b|重新打开|打开/.test(message) ||
      ((gelWindowId || followsGel || /\b(?:windows?|dialogs?)\b|窗口/.test(message)) && /\bshow\b|显示/.test(message))
    ) {
      return { tool: 'toggle_gel_electrophoresis', action: 'open', gelWindowId };
    }
    return null;
  }
  static isClarificationResponse(responseText = '') {
    const text = String(responseText || '');
    return (
      /\b(?:which|what|where|when|how many|do you mean|should i|would you like|can you provide)[^?]*\?\s*$/i.test(
        text.trim()
      ) ||
      /\b(?:please|could you)\s+(?:specify|provide|choose|clarify)\b/i.test(text) ||
      /(?:哪一个|哪个|什么|哪里|是否|请提供|请指定|请选择|需要您|需要你).*[？?]\s*$/.test(text)
    );
  }

  static requestRequiresToolExecution(chat, ChatRequestLanguage, originalMessage, responseText = '') {
    if (chat.isInstructionalRequest(originalMessage) || ChatRequestLanguage.isNegative(originalMessage)) return false;
    const source = ChatRequestLanguage.normalizeChinese(ChatRequestLanguage.maskQuoted(originalMessage)).trim();
    const message = source.toLowerCase();
    const actionVerb = chat.getActionVerbPattern();
    const actionRequest =
      new RegExp(`^(?:please\\s+|kindly\\s+)?${actionVerb}\\b`).test(message) ||
      new RegExp(`\\b(?:can|could|would)\\s+you\\s+(?:please\\s+)?${actionVerb}\\b`).test(message) ||
      new RegExp(`\\b(?:i\\s+(?:want|need)\\s+you\\s+to|help\\s+me(?:\\s+to)?|kindly)\\s+${actionVerb}\\b`).test(
        message
      ) ||
      new RegExp(
        `\\bi\\s+(?:want|need)\\s+to\\s+${actionVerb}\\b|\\bi\\s+would\\s+like\\s+(?:you\\s+)?to\\s+${actionVerb}\\b|\\bi(?:'|’)d\\s+like\\s+(?:you\\s+)?to\\s+${actionVerb}\\b`
      ).test(message) ||
      /\b(?:i\s+(?:want|need)|please\s+have)\s+.+?\b(?:selected|highlighted|activated)\b/.test(message) ||
      /\bmake\s+.+?\b(?:the\s+)?(?:active\s+gene|active\s+selection|selected|highlighted)\b/.test(message) ||
      /^(?:选择|选中|高亮|打开|关闭|切换|导航|跳转|缩放|放大|缩小|列出|查看|搜索|查找|定位|加载|载入|导入|导出|保存|删除|创建|新建|添加|移除|编辑|更新|设置|计算|分析|翻译|运行|显示|隐藏|获取|设计|模拟|复制|粘贴|插入|截图|截取|绘制|展示)/.test(
        ChatRequestLanguage.stripChineseLead(source)
      ) ||
      Boolean(ChatRequestLanguage.workspaceAction(originalMessage));
    const knowledgeAction = /\b(?:calculate|compute|analy[sz]e|show)\b/.test(message);
    const contextRequiredAction =
      /\b(?:calculate|compute|analy[sz]e|assess|predict|summari[sz]e|translate|compare|extract|identify|detect|list|check|generate|convert|show|find|search|locate|open|fetch|retrieve|inspect|read|take|display|render|plot|draw|visuali[sz]e|print|go|move|make)\b/.test(
        message
      ) || /^(?:计算|分析|翻译|列出)/.test(ChatRequestLanguage.stripChineseLead(source));
    const humanLanguageTranslation =
      (/\btranslate\b[\s\S]*\b(?:into|to)\s+(?:chinese|mandarin|english|japanese|korean|french|german|spanish|italian|portuguese|russian|arabic|hindi)\b/.test(
        message
      ) ||
        /(?:翻译|译)[成为]/.test(source)) &&
      !/\b(?:proteins?|amino\s+acids?|peptides?|codons?|orfs?|nucleotides?)\b|氨基酸|蛋白|密码子/.test(
        `${message} ${source}`
      );
    const genomicsOrAppContext =
      /\b(?:genomes?|genes?|dna|rna|sequences?|annotations?|features?|chromosomes?|tracks?|tabs?|windows?|files?|projects?|images?|primers?|proteins?|blast|tools?|codons?|gc|domains?|motifs?|regions?|positions?|views?|browsers?|states?|tasks?|actions?|bookmarks?|settings?|themes?|styles?|modes?|models?|providers?|options?|sidebars?|panels?|banners?|modals?|plugins?|workflows?|benchmarks?|databases?|uniprot|interpro|reports?|screenshots?|director(?:y|ies)|folders?|reads|variants?|wig|operons?|fasta|genbank|bed|gff|vcf|molecular|translations?|snapshots?|plasmids?)\b/.test(
        message
      ) ||
      /(?:基因组|基因|序列|注释|染色体|轨道|标签页|文件|引物|蛋白|区域|位置|视图|状态|任务|设置|数据库|截图|目录|变异|操纵子)/.test(
        source
      );
    const conceptualKnowledgeRequest =
      /\b(?:why|explain|role|essential|function|importance|meaning|how[\s\S]{0,40}\bworks?)\b/.test(message) &&
      !/\b(?:current|loaded|this\s+(?:genome|sequence|gene)|gc|codon|molecular\s+weight|domains?|motifs?|primers?|length|coordinates?|frequency|entropy|restriction|blast)\b/.test(
        message
      );
    const clarification = this.isClarificationResponse(responseText);
    if (
      !clarification &&
      (ChatRequestLanguage.panelPlacementRequests(originalMessage).length > 0 ||
        chat.getRequestedGelOperation(message) ||
        ChatRequestLanguage.isRestrictionDisplayAction(originalMessage) ||
        this.experimentAction(message) ||
        this.reviewSubmissionEffect(message))
    ) {
      return true;
    }
    return (
      actionRequest &&
      !humanLanguageTranslation &&
      (!contextRequiredAction || genomicsOrAppContext) &&
      (!knowledgeAction || (genomicsOrAppContext && !conceptualKnowledgeRequest)) &&
      !clarification
    );
  }

  static experimentAction(message) {
    const text = message
      .replace(
        /^(?:please\s+|请帮我|请|帮我)?\s*(?:在[^，。！？\n]{0,36}?项目\s*[\w.-]*(?:[\u4e00-\u9fff]{1,16}?(?=中|里))?\s*(?:中|里)?)?\s*/,
        ''
      )
      .trim();
    const hasRecord = /实验记录|\bexperiment\s+records?\b/.test(text);
    const hasReport = /实验(?:记录)?报告|\bexperiment\s+(?:record\s+)?reports?\b/.test(text);
    if (!hasRecord && !hasReport) return null;
    if (
      /^(?:create|open|add|edit|update)\s+(?:an?\s+|the\s+)?(?:project|file|folder)\b|^(?:新建|创建|打开)(?:项目|文件)/.test(
        text
      )
    ) {
      return null;
    }
    // Require the leading verb to directly target the experiment record (or
    // report for export) instead of matching a compound clause such as
    // "打开构建体标签页并导出完整实验报告" whose leading verb opens a construct tab.
    const zhGap =
      '(?:(?!(?:标签页|页签|视图|构建体|质粒|基因组|文件|文件夹|导出|打开|查看|创建|新建|提交|编辑|更新|修改|删除|保存|设计|模拟|运行|并|并且|以及|然后|接着|再|[，。！？；,;\\n]))[\\s\\S]){0,18}?';
    const enGap =
      "(?:(?:an?|the|this|that|these|those|my|our|all|current|active|latest|new|full|complete|detailed|saved|selected|versioned|project(?:'s)?|history\\s+of)\\s+){0,5}";
    const targetsRecord = verb =>
      new RegExp(`^(?:${verb})(?:\\s+${enGap}\\bexperiment\\s+records?\\b|${zhGap}实验记录)`).test(text);
    const targetsReportOrRecord = verb =>
      new RegExp(
        `^(?:${verb})(?:\\s+${enGap}\\bexperiment\\s+(?:record\\s+)?(?:reports?|records?)\\b|${zhGap}实验(?:记录)?(?:报告|记录))`
      ).test(text);

    if (targetsRecord('创建|新建|添加|(?:create|add)\\b')) return 'create_experiment';
    if (targetsRecord('更新|修改|编辑|(?:revise|edit|update)\\b')) return 'revise_experiment';
    if (targetsRecord('提交|送审|submit\\b') && /审核|送审|\breview\b/.test(text)) return 'submit_experiment_review';
    if (targetsReportOrRecord('导出|export\\b')) return 'export_experiment_report';
    if (targetsRecord('打开|open\\b')) return 'open_experiment';
    if (targetsRecord('搜索|查找|列出|查看|(?:find|search|list|show|view)\\b')) {
      return /历史|\bhistory\b/.test(text) ? 'experiment_history' : 'list_experiments';
    }
    return null;
  }

  // Expand compact identifier lists before matching. Leave prose and quoted
  // titles alone rather than treating arbitrary "and" phrases as extra IDs.
  static expandExperimentClause(clause) {
    if (!this.experimentAction(clause.toLowerCase())) return [clause];
    const list = clause.match(
      /(?:实验记录|\bexperiment\s+records?\b)\s*([a-z_.-]*\d[\w-]*(?:\s*(?:、|和|与|\band\b)\s*[a-z_.-]*\d[\w-]*)+)/i
    );
    if (list) {
      const offset = list.index + list[0].length - list[1].length;
      return list[1]
        .split(/\s*(?:、|和|与|\band\b)\s*/i)
        .map(id => clause.slice(0, offset) + id + clause.slice(offset + list[1].length));
    }
    const versions = clause.match(
      /第\s*\d+\s*版(?:\s*[、和与]\s*第\s*\d+\s*版)+|\b(?:version\s*|v)\d+(?:\s+and\s+(?:version\s*|v)\d+)+\b/i
    );
    return versions
      ? versions[0].split(/\s*(?:[、和与]|\band\b)\s*/i).map(version => clause.replace(versions[0], version))
      : [clause];
  }

  // Keep the original case. IDs are opaque and the action classifier lowercases its input.
  static experimentTarget(text, action) {
    if (action === 'create_experiment' || action === 'list_experiments') return null;
    const project = text.match(
      /(?:项目|\bproject\b)\s*(?:ID\b\s*[:=：]?\s*)?["'“`#]?([\w-]+(?:\.[\w-]+)*|[\u4e00-\u9fff]{1,16}?(?=中|里))/i
    )?.[1];
    const record = text.match(
      /(?:实验记录|实验报告|\bexperiment\s+(?:record|report)s?\b)\s*(?:ID\b\s*[:=：]?\s*)?["'“`#]?([\w-]+(?:\.[\w-]+)*)["'”`]?(?=\s*(?:$|[.,!?。！？的第]|报告|进行|历史|提交|\b(?:in|from|of|for|version|v\d+|and|to)\b))/i
    )?.[1];
    const version = action !== 'experiment_history' && text.match(/(?:第\s*(\d+)\s*版|\b(?:version\s*|v)(\d+)\b)/i);
    const projectId = project && !/^(?:experiment|record|report|in|for|from|history)$/i.test(project) ? project : null;
    const experimentId = record && !/^(?:version|v\d+|for|in|from|of|to|history|report)$/i.test(record) ? record : null;
    const experimentVersion = version ? Number(version[1] || version[2]) : null;
    return projectId || experimentId || experimentVersion !== null
      ? { projectId, experimentId, experimentVersion }
      : null;
  }

  static bindExperiment(requirement, target, projectCandidates = []) {
    const action = requirement.capability;
    return {
      ...requirement,
      ...(projectCandidates.length && { projectCandidates }),
      ...(target && { experimentTarget: target, target: JSON.stringify(target) }),
      matcher: (name, record) => {
        if (projectCandidates.length) return false;
        if (name !== 'manage_project') {
          return (
            !target &&
            action === 'export_experiment_report' &&
            name === 'export_cloning_protocol' &&
            !/实验记录|\bexperiment\s+records?\b/i.test(requirement.clause)
          );
        }
        const params = record?.normalizedParameters || record?.parameters;
        const result = record?.resultSummary;
        if (
          params?.action !== action ||
          result?.success === false ||
          result?.executed === false ||
          result?.callOnly ||
          result?.canceled ||
          result?.cancelled ||
          (result?.action && result.action !== action)
        ) {
          return false;
        }
        if (!target) return true;
        if (
          action === 'experiment_history' &&
          target.experimentId &&
          Array.isArray(result?.items) &&
          result.items.some(item => item?.experimentId !== target.experimentId)
        ) {
          return false;
        }
        // An actual receipt can supply omitted defaults, but cannot contradict the request.
        return Object.entries(target).every(([key, value]) => {
          if (value === null) return true;
          const returned = result?.[key];
          // A revision returns the newly saved version, not the input version.
          if (key === 'experimentVersion' && action === 'revise_experiment') {
            return params[key] === value && (returned === undefined || returned === value + 1);
          }
          return (params[key] ?? returned) === value && (returned === undefined || returned === value);
        });
      },
    };
  }

  static reviewSubmissionEffect(message) {
    if (/^(?:please\s+)?propose\s+(?:an?\s+)?annotation\s+(?:update|change)\b/.test(message)) {
      return 'propose_annotation_update';
    }
    if (
      /^(?:please\s+)?submit\s+(?:the\s+)?(?:pending|queued)\s+sequence\s+edits\b.*?\b(?:review|approval)\b/.test(
        message
      )
    ) {
      return 'execute_actions';
    }
    return null;
  }

  /**
   * True when the request as a whole, or any step within it, asks for an action.
   *
   * requestRequiresToolExecution anchors on the first verb of the text it is
   * given, which is right for a single-step request but wrong for a workflow:
   * "Detect the type of X, run a search, then export the results" hinged
   * entirely on whether "detect" happened to be in the verb list, and when it
   * was not, every state-changing step after it was suppressed as if the user
   * had only asked a question. Checking the clauses too means one unfamiliar
   * leading verb can no longer disarm the rest of the workflow.
   */
  static requestRequiresToolExecutionAnywhere(chat, originalMessage, responseText = '') {
    if (this.isClarificationResponse(responseText)) return false;
    if (chat.requestRequiresToolExecution(originalMessage, responseText)) return true;
    if (chat.isInstructionalRequest(originalMessage)) return false;
    return chat.getSequentialActionRequirements(originalMessage).actionableClauseCount > 0;
  }
  static getRequestedGeneSelection(ChatRequestLanguage, originalMessage) {
    const message = ChatRequestLanguage.normalizeChinese(originalMessage);
    const token = '([A-Za-z][A-Za-z0-9_.-]*)';
    const explicitPatterns = [
      new RegExp(
        `\\b(?:select(?:\\s+and\\s+highlight)?|highlight|choose|pick|activate)\\s+(?:the\\s+)?gene\\s+(?:(?:named|called)\\s+)?${token}\\b`,
        'i'
      ),
      new RegExp(`\\b(?:select|highlight|choose|pick|activate)\\s+(?:the\\s+)?${token}\\s+gene\\b`, 'i'),
      new RegExp(`\\bset\\s+(?:the\\s+)?(?:active|current|selected)\\s+gene\\s+(?:to|as)\\s+${token}\\b`, 'i'),
      new RegExp(`\\bmake\\s+${token}\\s+(?:the\\s+)?(?:active|current|selected)\\s+gene\\b`, 'i'),
    ];
    for (const pattern of explicitPatterns) {
      const match = message.match(pattern);
      if (match && !/^(?:all|every|multiple|current|active|selected|gene)$/i.test(match[1])) {
        return { geneName: match[1] };
      }
    }

    if (
      /\b(?:select|highlight|choose|pick|activate)\s+(?:the\s+)?(?:(?:active|current|selected)\s+)?gene\b/i.test(
        message
      ) ||
      /(?:选择|选中|高亮)(?:当前|活跃|选定)?基因(?:\s*[:：]?\s*([A-Za-z][A-Za-z0-9_.-]*))?/.test(message)
    ) {
      const chineseTarget = message.match(
        /(?:选择|选中|高亮)(?:当前|活跃|选定)?基因(?:\s*[:：]?\s*([A-Za-z][A-Za-z0-9_.-]*))?/
      )?.[1];
      return { geneName: chineseTarget || null };
    }

    const chineseSuffixTarget = message.match(/(?:选择|选中|高亮)\s*([A-Za-z][A-Za-z0-9_.-]*)\s*基因/)?.[1];
    if (chineseSuffixTarget) return { geneName: chineseSuffixTarget };

    const shorthandMatch = message.match(
      /\b(?:select|highlight|choose|pick|activate)\s+(?:the\s+)?([A-Za-z][A-Za-z0-9_.-]*)\b/i
    );
    if (!shorthandMatch) return null;

    const nonGeneSelectionTarget =
      /\b(?:all|every|multiple|primers?|themes?|styles?|modes?|models?|providers?|options?|items?|views?|tabs?|tracks?|files?|regions?|sequences?|annotations?|features?|chromosomes?|positions?|colou?rs?|accents?|presets?|dna|rna|proteins?)\b/i.test(
        message
      );
    if (nonGeneSelectionTarget) return null;

    const shorthandToken = shorthandMatch[1];
    const looksLikeGeneSymbol = /[A-Z0-9]/.test(shorthandToken.substring(1));
    const looksLikeProviderName = /^(?:gpt|gemini|llama|qwen|deepseek|openai)/i.test(shorthandToken);

    return !looksLikeProviderName && looksLikeGeneSymbol ? { geneName: shorthandToken } : null;
  }
  static isGeneSelectionRequest(chat, originalMessage) {
    return Boolean(chat.getRequestedGeneSelection(originalMessage));
  }
  static getRequestedGeneDisplay(actionText) {
    const message = String(actionText || '')
      .trim()
      .replace(/[.!?。！？]+$/, '');
    const identifier = '["\'“‘]?([A-Za-z0-9][A-Za-z0-9_.-]*)["\'”’]?';
    const verb = '\\b(?:show|display)\\s+(?:me\\s+)?(?:the\\s+)?';
    const view = '(?:\\s+region)?(?:\\s+in\\s+(?:the\\s+)?(?:genome\\s+)?(?:browser|view))?$';
    const patterns = [
      new RegExp(`${verb}${identifier}\\s+gene${view}`, 'i'),
      new RegExp(`${verb}gene\\s+(?:(?:named|called)\\s+)?${identifier}${view}`, 'i'),
      new RegExp(`^(?:(?:请|帮我|麻烦)\\s*)?(?:显示|展示)\\s*${identifier}\\s*基因$`),
      new RegExp(`^(?:(?:请|帮我|麻烦)\\s*)?(?:显示|展示)\\s*基因\\s*[:：]?\\s*${identifier}$`),
    ];
    const target = patterns
      .map(pattern => message.match(pattern)?.[1])
      .find(Boolean)
      ?.toLowerCase();
    if (
      /^(?:all|any|active|current|selected|details?|info(?:rmation)?|track|panel|sequence|region|expression|annotation)$/.test(
        target || ''
      )
    ) {
      return null;
    }
    return target || null;
  }
  static matchesGeneNavigationTarget(record, target) {
    const result = record?.resultSummary ?? record?.result;
    if (result?.executed === false) return false;
    const gene = result?.gene;
    const qualifiers = gene?.feature?.qualifiers;
    const identifiers = [result?.geneName, gene?.name, gene?.locusTag, qualifiers?.gene, qualifiers?.locus_tag]
      .flat()
      .filter(value => typeof value === 'string' && value.length > 0);
    if (identifiers.length === 0) {
      // Older tool results can omit the resolved annotation.
      const params = record?.normalizedParameters || record?.parameters || {};
      identifiers.push(params.geneName || params.gene_name || params.identifier || params.name);
    }
    return identifiers.some(value => typeof value === 'string' && value.trim().toLowerCase() === target);
  }
  static getSequentialRequestClauses(chat, ChatRequestLanguage, originalMessage) {
    const actionVerb = chat.getActionVerbPattern();
    // An export bundle introduces the numbered exports that produce it.
    const request = String(originalMessage || '').replace(
      /^(?:please\s+)?create\s+(?:an?\s+)?[^:\n;]*\bexport\s+bundle\b[^:\n;]*:\s*(?=1[.)]\s+export\b)/i,
      ''
    );
    const steps = ChatRequestLanguage.splitOutsideQuotes(
      request,
      new RegExp(
        `[ \\t]*(?:${ChatRequestLanguage.localizedSequence.source}|[,;，；]\\s*(?:(?:and\\s+)?then\\s+)?|\\b(?:and\\s+then|then|after\\s+that|followed\\s+by|next|finally)\\b|\\band(?=\\s+(?:please\\s+)?${actionVerb}\\b)|[。\\n])[ \\t]*`,
        'giu'
      )
    )
      .map(clause => clause.replace(new RegExp(`^\\d+[.)]\\s+(?=${actionVerb}\\b)`, 'i'), ''))
      .reduce((clauses, clause, index, all) => {
        // “Select and highlight gene X” is one effect, with the target in its second part.
        if (index > 0 && /\bselect$/i.test(all[index - 1]) && /^highlight\s+(?:the\s+)?gene\b/i.test(clause)) {
          clauses[clauses.length - 1] = `${clauses.at(-1)} and ${clause}`;
        } else if (
          index > 0 &&
          (/^views?\s+(?:active|open|closed|unchanged|intact|as\s+is|states?|settings?|preferences?|modes?|ids?)[.!?]*$/i.test(
            clause
          ) ||
            (/\btabs?$/i.test(all[index - 1]) && /^views?[.!?]*$/i.test(clause)))
        ) {
          // “Keep the current genome tab and view active.” coordinates two nouns, not an imperative “view”.
          clauses[clauses.length - 1] = `${clauses.at(-1)} and ${clause}`;
        } else if (
          ChatRequestLanguage.workspaceAction(clauses.at(-1) || '') === 'open_plasmid_analysis' &&
          /^(?:显示|选择|切换到)\s*(?:酶切分析|digest)\s*(?:[（(]digest[）)])?\s*$/i.test(
            ChatRequestLanguage.normalizeChinese(clause)
          )
        ) {
          clauses[clauses.length - 1] = `${clauses.at(-1)}，${clause}`;
        } else {
          clauses.push(clause);
        }
        return clauses;
      }, []);
    return ChatRequestLanguage.joinNewTabLoad(steps);
  }

  /**
   * Match a tool by the verb that says what it does, wherever that verb sits.
   *
   * Tool names in this app are namespaced by provider - blast_create_database,
   * blast_search_local, uniprot_get_annotation - so the acting verb is often not
   * the first segment. Anchoring on the first segment made the effect table blind
   * to every namespaced tool, which read as "the model never did what was asked"
   * for whole BLAST workflows that had in fact run start to finish.
   */
  static verbToolMatcher(...verbs) {
    const pattern = new RegExp(`(?:^|_)(?:${verbs.join('|')})(?:_|$)`);
    return toolName => pattern.test(String(toolName || ''));
  }

  /**
   * The part of a clause that says what to do, without the trailing phrase that
   * says why.
   *
   * "perform an InterPro domain analysis to identify key domains" asks for one
   * effect, the analysis. Reading the goal phrase as the effect demands a tool
   * matching "identify", which no analysis tool is named for, so the request can
   * never be satisfied: every finished answer is bounced back for repair, the
   * model re-runs the analysis it already ran, and the turn burns its whole
   * budget. Only unambiguous goal wording is stripped, so "jump to gene lacZ"
   * and "switch to tab 2" keep naming their own action.
   */
  static stripClausePurposePhrase(clause) {
    const text = String(clause || '').trim();
    const goalVerb =
      'identify|detect|determine|find|locate|check|verify|confirm|see|understand|' +
      'characteri[sz]e|reveal|assess|evaluate|obtain|discover|explore|examine|study|compare|validate';
    const purposeMarker = new RegExp(`\\s+(?:in order to|so as to|so that|to\\s+(?:${goalVerb})\\b)`, 'i');

    const match = text.match(purposeMarker);
    if (!match || match.index === undefined || match.index === 0) return text;
    return text.slice(0, match.index).trim();
  }
  static getRequestClauseEffectRequirement(chat, clause, inheritedDomain = '') {
    const fullClause = String(clause || '').trim();
    const mainAction = chat.stripClausePurposePhrase(fullClause);

    if (mainAction && mainAction !== fullClause) {
      const mainRequirement = chat.deriveClauseEffectRequirement(mainAction, fullClause, inheritedDomain);
      if (mainRequirement) return mainRequirement;
    }

    return chat.deriveClauseEffectRequirement(fullClause, fullClause, inheritedDomain);
  }
  /**
   * True when `open` appears as the imperative action verb rather than an
   * adjective describing already-open items ("list the open views", "list the
   * open genome tabs", "close the open view", "leave it open", "列出已打开的视图").
   */
  static hasOpenVerb(message) {
    const stripped = String(message || '')
      .replace(
        /\b(?:the|all|any|these|those|my|our|your|its|this|that|each|every|other|remaining|existing|active|currently|already|of|between|among|in|for|list|show|display|get|fetch|retrieve|inspect|check|count|enumerate|close|switch)\s+(?:currently\s+|already\s+|existing\s+|active\s+)?open\b/g,
        ' '
      )
      .replace(/\b(?:keep|leave|stay|remain)\b[^,;.]*?\bopen\b/g, ' ')
      .replace(/(?:已|当前|所有|全部)打开(?:的)?|打开的/g, ' ');
    return /\bopen\b|打开/.test(stripped);
  }
  static deriveClauseEffectRequirement(chat, ChatRequestLanguage, actionText, fullClause, inheritedDomain = '') {
    const text = String(fullClause || '').trim();
    const message = ChatRequestLanguage.normalizeChinese(ChatRequestLanguage.maskQuoted(actionText))
      .trim()
      .toLowerCase();
    const contextMessage = `${message} ${inheritedDomain}`.trim();
    const verbTool = (...verbs) => chat.verbToolMatcher(...verbs);
    const requirement = (capability, matcher, repeatToolName = capability) => ({
      capability,
      matcher,
      // Kept so a repair prompt can quote the step the user actually asked for.
      // Several capabilities map to more than one tool (update_annotation and
      // edit_annotation both satisfy edit_annotation), so naming one of them
      // would steer the model toward an arbitrary choice; its own wording will not.
      clause: text,
      count: chat.getRequestedExecutionCountFallback(text, repeatToolName),
    });

    const experiment = this.experimentAction(message);
    if (experiment) {
      return this.bindExperiment(
        requirement(experiment, null, 'manage_project'),
        this.experimentTarget(actionText, experiment)
      );
    }
    const workspaceTool = ChatRequestLanguage.workspaceAction(actionText);
    if (workspaceTool === 'toggle_track' && ChatRequestLanguage.isRestrictionDisplayAction(actionText)) {
      return requirement(
        'restriction_site_visibility',
        (name, record) => {
          const params = record?.normalizedParameters || record?.parameters || {};
          const track = String(params.track_name ?? params.trackName ?? '')
            .trim()
            .toLowerCase()
            .replace(/[\s-]+/g, '_');
          if (name !== 'toggle_track' || !['restriction_sites', 'enzymes', 'restriction_enzymes'].includes(track)) {
            return false;
          }
          if (/\btoggle\b|切换/.test(message)) return params.action === 'toggle' && params.visible === undefined;
          const visible = /\b(?:show|enable|turn\s+on)\b|显示|开启/.test(message);
          return (
            params.visible === visible ||
            (params.visible === undefined && params.action === (visible ? 'show' : 'hide'))
          );
        },
        'toggle_track'
      );
    }
    if (workspaceTool === 'create_genome_tab' && ChatRequestLanguage.mentionsGenomeFile(text)) {
      return requirement(workspaceTool, (name, record) => {
        const params = record?.normalizedParameters || record?.parameters;
        return name === workspaceTool && Boolean(params?.filePath || params?.showFileDialog);
      });
    }
    if (workspaceTool === 'open_plasmid_analysis' && /\bdigest\b|酶切/.test(message)) {
      return requirement(
        workspaceTool,
        (name, record) => name === workspaceTool && record?.parameters?.panel === 'digest'
      );
    }
    if (workspaceTool) return requirement(workspaceTool, name => name === workspaceTool);

    const reviewEffect = this.reviewSubmissionEffect(message);
    if (reviewEffect === 'propose_annotation_update') {
      return requirement(reviewEffect, name => ['update_annotation', 'create_annotation_changeset'].includes(name));
    }
    if (reviewEffect === 'execute_actions') {
      return requirement(reviewEffect, name => /^(?:action_)?execute_actions$/.test(name));
    }
    if (/^(?:please\s+)?open\s+(?:the\s+)?general\s+settings\b/.test(message)) {
      return requirement(
        'open_general_settings',
        (name, record) =>
          /^(?:utility_)?toggle_settings_modal$/.test(name) &&
          record?.parameters?.modal_name === 'general_settings' &&
          record.parameters.action === 'open',
        'toggle_settings_modal'
      );
    }

    if (/\b(?:save|capture|take)\b.*?\b(?:png|jpe?g|screenshots?|snapshots?)\b/.test(message)) {
      return requirement('capture_snapshot', name => name === 'capture_snapshot');
    }
    if (/\b(?:get|read|inspect|check)\b.*?\bproject state\b/.test(message)) {
      return requirement(
        'project_state',
        (name, record) => name === 'manage_project' && record?.parameters?.action === 'state'
      );
    }
    if (/\b(?:find|discover|describe|inspect)\b.*?\bfile[- ]list filters?\b/.test(text.toLowerCase())) {
      return requirement(
        'describe_filters',
        (name, record) => name === 'manage_project' && record?.parameters?.action === 'describe_actions'
      );
    }
    const gel = chat.getRequestedGelOperation(contextMessage);
    if (gel) {
      return requirement(gel.tool, (toolName, record) => {
        if (toolName !== gel.tool) return false;
        const parameters = record?.normalizedParameters || record?.parameters || {};
        if (gel.gelWindowId && parameters.gelWindowId !== gel.gelWindowId) return false;
        if (gel.update) return typeof parameters.gelWindowId === 'string';
        if (gel.action) return parameters.action === gel.action;
        return !parameters.gelWindowId;
      });
    }

    if (
      /^(?:(?:please|kindly)\s+)?(?:list|show)\s+(?:me\s+)?(?:the\s+)?(?:all\s+)?available\s+tools(?:\s+in\s+(?:the\s+)?(?:codexomics(?:\s+system)?|system))?[.!?]*$/.test(
        message
      )
    ) {
      return requirement(
        'list_available_tools',
        (toolName, record) =>
          toolName === 'list_available_tools' &&
          !record?.parameters?.category &&
          !record?.parameters?.userQuery &&
          !record?.parameters?.tool_name &&
          !record?.parameters?.query
      );
    }

    // "Remove the highlight spanning 110000 to 112000" names a highlight as the
    // object being removed, not as the action. Read as the verb, the clause
    // demanded a select_/highlight_ tool that remove_highlight can never match,
    // so a removal that had already succeeded was sent back for repair until the
    // model reached for clear_highlights and wiped every other highlight too.
    if (
      /\b(?:remove|delete|clear|erase|drop|unhighlight)\b|(?:删除|移除|清除|取消)/.test(message) &&
      /\bhighlight(?:s|ed|ing)?\b|高亮/.test(message)
    ) {
      return requirement(
        'remove_highlight',
        toolName => toolName === 'remove_highlight' || toolName === 'clear_highlights',
        'remove_highlight'
      );
    }

    const requestedGeneSelection = chat.getRequestedGeneSelection(text);
    if (requestedGeneSelection) {
      return requirement(
        'gene_selection',
        (toolName, record) => {
          if (toolName !== 'select_gene') return false;
          if (!requestedGeneSelection.geneName) return true;
          const parameters = record?.normalizedParameters || record?.parameters || {};
          const selectedGene = parameters.geneName || parameters.gene_name || parameters.name;
          return (
            typeof selectedGene === 'string' &&
            selectedGene.toLowerCase() === requestedGeneSelection.geneName.toLowerCase()
          );
        },
        'select_gene'
      );
    }
    if (/\b(?:select|highlight|choose|pick|activate)\b|(?:选择|选中|高亮)/.test(message)) {
      return requirement('selection', verbTool('select', 'highlight', 'switch', 'set'), 'select_sequence_region');
    }
    const displayedGene = chat.getRequestedGeneDisplay(actionText);
    if (displayedGene) {
      return {
        ...requirement(
          'show_gene',
          (toolName, record) =>
            (toolName === 'jump_to_gene' || toolName === 'zoom_to_gene') &&
            chat.matchesGeneNavigationTarget(record, displayedGene)
        ),
        target: displayedGene,
      };
    }
    const trackVisibility = message.match(
      /\b(hide|show|toggle(?:\s+(?:off|on))?)\s+(?:the\s+)?(blast(?:\s+results?)?|gc(?:[\s_-]+content)?|variants?)\s+track\b/
    );
    if (trackVisibility) {
      const [, action, requestedTrack] = trackVisibility;
      const track = requestedTrack.startsWith('gc') ? 'gc' : requestedTrack.startsWith('blast') ? 'blast' : 'variants';
      const names = {
        gc: ['gc', 'gc_content', 'gccontent'],
        blast: ['blast', 'blast_results'],
        variants: ['variants'],
      }[track];
      return requirement(
        `${track}_track_visibility`,
        (toolName, record) => {
          const parameters = record?.parameters || {};
          if (toolName !== 'toggle_track') return false;
          const name = String(parameters.track_name ?? parameters.trackName ?? '')
            .toLowerCase()
            .replace(/[\s-]+/g, '_');
          if (!names.includes(name)) return false;
          if (action === 'toggle') return parameters.action === 'toggle' && parameters.visible === undefined;
          const visible = action === 'show' || action === 'toggle on';
          return (
            parameters.visible === visible ||
            (parameters.visible === undefined && parameters.action === (visible ? 'show' : 'hide'))
          );
        },
        'toggle_track'
      );
    }
    if (
      /\b(?:check|get|inspect)\b/.test(message) &&
      /\b(?:track status|(?:visibility )?status of (?:all )?tracks)\b/.test(message)
    ) {
      const capability = /\bagain\b/.test(message) ? 'track_status_recheck' : 'track_status';
      return requirement(capability, toolName => toolName === 'get_track_status');
    }
    // Restoring a palette is a parameterized operation, including on the current view.
    if (/\brestore\b.*?\b(?:palettes?|colou?rs?|track presets?)\b|恢复.*?(?:调色板|配色|颜色|原色|轨道预设)/.test(message)) {
      return requirement(
        'restore_track_preset',
        (name, record) => name === 'apply_track_preset' && record?.parameters?.restore === true,
        'apply_track_preset'
      );
    }
    if (/\brestore\b.*?\bviews?\b|恢复.*?视图/.test(message)) {
      return requirement('restore_view_state', name => name === 'restore_view_state', 'restore_view_state');
    }
    if (/\b(?:restore|expand)\s+(?:the\s+)?(?:minimized\s+)?chat\s*box\b/.test(message)) {
      return requirement(
        'restore_chatbox',
        (toolName, record) =>
          /^(?:utility_)?set_chatbox_minimized$/.test(toolName) &&
          ['restore', 'maximize', 'expand', 'unminimize'].includes(record?.parameters?.action),
        'set_chatbox_minimized'
      );
    }
    if (
      (/\bview\b/.test(message) || this.hasOpenVerb(message)) &&
      /\bmarkdown\s+(?:file|document|viewer)\b|\.(?:md|markdown)\b/.test(message)
    ) {
      return requirement(
        'view_markdown',
        (toolName, record) =>
          toolName === 'view_markdown_file' ||
          (toolName === 'write_markdown_file' && record?.parameters?.openInTab !== false),
        'view_markdown_file'
      );
    }
    if (
      /\b(?:list|show|display|enumerate|get)\b|(?:列出|显示|查看)/.test(message) &&
      /\bviews?\b|视图/.test(message) &&
      !this.hasOpenVerb(message) &&
      !/\b(?:saved\s+views?|views?\s+states?|bookmarks?|settings?|plasmid|genome\s+view|mode|current\s+view)\b|保存|书签|设置|质粒/.test(
        message
      ) &&
      !/\b(?:create|add|close|switch|save|restore|export|capture|take|zoom|pan|search|find|digest)\b|(?:创建|添加|关闭|切换|保存|恢复|导出|截图|缩放|平移|搜索|查找)/.test(
        message
      )
    ) {
      return requirement('list_views', toolName => toolName === 'list_views', 'list_views');
    }
    if (
      /\b(?:list|show|display|enumerate|get)\b|(?:列出|显示|查看)/.test(message) &&
      /\btabs?\b|标签页|页签/.test(message) &&
      !this.hasOpenVerb(message) &&
      !/\b(?:views?|status|state)\b|视图|状态/.test(message) &&
      !/\b(?:create|add|close|switch|detach|reorder|move)\b|(?:创建|新建|添加|关闭|切换|分离|移动|排序)/.test(message)
    ) {
      return requirement('list_genome_tabs', toolName => toolName === 'list_genome_tabs', 'list_genome_tabs');
    }
    if (
      (/\b(?:create|add)\b|(?:创建|添加)/.test(message) || this.hasOpenVerb(message)) &&
      /\bviews?\b|视图/.test(contextMessage)
    ) {
      return requirement('open_view', toolName => toolName === 'open_new_view', 'open_new_view');
    }
    const addedObject = message.match(/\badd\s+(.+?)(?=\s+(?:to|into|for)\b|$)/s)?.[1] || '';
    // In a design-then-save request, "them" can refer to the preceding primer pair.
    const libraryReference = message.match(
      /\b(?:add|save)\s+(it|this|that|them|these|those|both(?:\s+of\s+them)?)\s+(?:to|into|in)\s+(?:(?:the|my|our)\s+)?(?:primer\s+)?lib(?:rary)?\b/
    );
    const refersToPrimers = inheritedDomain === 'primer' && libraryReference;
    if (
      refersToPrimers ||
      /\bprimers?\b/.test(addedObject) ||
      /添加(?:两条|设计好的)?引物/.test(message) ||
      (/\bsave\b|保存/.test(message) && /\bprimers?\b|引物/.test(contextMessage))
    ) {
      const save = requirement('save_primer', toolName => toolName === 'save_primer');
      const refersToPair = refersToPrimers && /^(?:them|these|those|both)\b/.test(libraryReference[1]);
      if (refersToPair || /\b(?:both\s+(?:designed\s+)?|designed\s+)primers\b/.test(message)) {
        save.count = Math.max(2, save.count);
      }
      return save;
    }
    if (/\b(?:create|add)\b|(?:创建|添加)/.test(message) && /\bannotations?\b|注释/.test(contextMessage)) {
      return requirement(
        'create_annotation',
        toolName => /^(?:create_annotation|batch_create_annotations)$/.test(toolName),
        'create_annotation'
      );
    }
    if (
      /\b(?:edit|update|modify|rename|apply)\b|(?:编辑|更新|修改|重命名|应用)/.test(message) &&
      /\bannotations?\b|注释/.test(contextMessage)
    ) {
      return requirement(
        'edit_annotation',
        toolName =>
          /^(?:edit_annotation|update_annotation|bulk_update_annotations|apply_annotation_changeset)$/.test(toolName),
        'edit_annotation'
      );
    }
    if (/\b(?:delete|remove)\b|(?:删除|移除)/.test(message) && /\bannotations?\b|注释/.test(contextMessage)) {
      return requirement(
        'delete_annotation',
        toolName => /^(?:delete_annotation|apply_annotation_changeset)$/.test(toolName),
        'delete_annotation'
      );
    }
    if (
      /\b(?:insert|replace|cut|paste|delete)\b|(?:插入|替换|剪切|粘贴|删除)/.test(message) &&
      /\bsequences?\b|序列/.test(contextMessage)
    ) {
      return requirement(
        'edit_sequence',
        toolName =>
          /^(?:insert_sequence|replace_sequence|cut_sequence|paste_sequence|delete_sequence|execute_actions)$/.test(
            toolName
          ),
        'execute_actions'
      );
    }
    if (/\b(?:create|add|insert)\b|(?:创建|添加|插入)/.test(message)) {
      return requirement('create', verbTool('create', 'add', 'insert'), 'create_annotation');
    }
    if (
      /\b(?:edit|update|modify|rename|replace|apply|set|configure)\b|(?:编辑|更新|修改|重命名|替换|应用|设置|配置)/.test(
        message
      )
    ) {
      return requirement('edit', verbTool('edit', 'update', 'replace', 'apply', 'set', 'configure'), 'edit_annotation');
    }
    if (/\bsave\b|保存/.test(message) && /\bviews?\b|视图/.test(contextMessage)) {
      return requirement('save_view', toolName => toolName === 'save_view_state', 'save_view_state');
    }
    if (/\b(?:save|archive)\b|(?:保存|归档)/.test(message)) {
      return requirement('save', verbTool('save', 'archive'), 'save_view_state');
    }
    if (/\b(?:delete|remove|clear|uninstall)\b|(?:删除|移除|清除|卸载)/.test(message)) {
      return requirement(
        'delete',
        toolName =>
          verbTool('delete', 'remove', 'clear', 'uninstall')(toolName) || toolName === 'apply_annotation_changeset',
        'delete_sequence'
      );
    }
    if (/\b(?:export|download)\b|(?:导出|下载)/.test(message)) {
      // Provider-namespaced tools put the verb in the middle of the name, so an
      // anchored prefix silently fails to recognize blast_export_results as the
      // export the user asked for.
      //
      // "download" is the user's word for it; the tools that do it are named
      // fetch_/download_/save_. Matching only export_ left "download its
      // AlphaFold 3D structure" unsatisfiable even though
      // fetch_alphafold_structure had already downloaded it.
      return requirement(
        'export',
        toolName => toolName === 'export_data' || verbTool('export', 'download', 'save', 'fetch')(toolName),
        'export_data'
      );
    }
    if (/\b(?:load|import)\b|(?:加载|导入)/.test(message)) {
      return requirement('load', verbTool('load', 'import'), 'load_genome_file');
    }
    if (this.hasOpenVerb(message)) {
      const isViewRequest = /\bviews?\b|视图/.test(message);
      return requirement(
        isViewRequest ? 'open_view' : 'open',
        toolName => (isViewRequest ? toolName === 'open_new_view' : verbTool('open', 'view', 'load')(toolName)),
        isViewRequest ? 'open_new_view' : 'open_image_file'
      );
    }
    if (/\bclose\b(?!\s+to\b)|关闭/.test(message)) {
      const isViewRequest = /\bviews?\b|视图/.test(message);
      return requirement(
        isViewRequest ? 'close_view' : 'close',
        toolName => (isViewRequest ? toolName === 'close_view' : verbTool('close', 'hide')(toolName)),
        isViewRequest ? 'close_view' : 'close'
      );
    }
    if (/\bswitch\b|切换/.test(message)) {
      if (/\btabs?\b|标签页/.test(message) && !/\bviews?\b|视图/.test(message)) {
        return requirement('switch_genome_tab', toolName => toolName === 'switch_genome_tab', 'switch_genome_tab');
      }
      const isViewRequest = /\bviews?\b|视图/.test(message);
      return requirement(
        isViewRequest ? 'switch_view' : 'switch',
        toolName => (isViewRequest ? toolName === 'switch_to_view' : verbTool('switch', 'set')(toolName)),
        isViewRequest ? 'switch_to_view' : 'switch'
      );
    }
    if (/\bzoom\b|缩放/.test(message)) {
      if (/\bzoom\s+to\s+(?:fit\s+)?(?:the\s+)?(?:["'“‘]?[\w.-]+["'”’]?\s+)?gene\b/i.test(actionText)) {
        const zoom = actionText.match(/\bzoom\s+to\s+(?:fit\s+)?(?:the\s+)?(.+)/i)?.[1];
        const target = (
          zoom?.match(/^["'“‘]?([\w.-]+)["'”’]?\s+gene\b/i)?.[1] ||
          zoom?.match(/^gene\s+(?:(?:named|called)\s+)?["'“‘]?([\w.-]+)/i)?.[1]
        )
          ?.replace(/[.]+$/, '')
          .toLowerCase();
        if (target && !/^(?:selected|current|active|this|that|in|on|region|track)$/.test(target)) {
          return {
            ...requirement(
              'zoom_to_gene',
              (name, record) => name === 'zoom_to_gene' && chat.matchesGeneNavigationTarget(record, target)
            ),
            target,
          };
        }
        return requirement('zoom', name => name === 'zoom_to_gene');
      }
      const direction = /\b(?:out|away)\b|缩小/.test(message) ? 'out' : /\bin\b|放大/.test(message) ? 'in' : null;
      return requirement(
        direction ? `zoom_${direction}` : 'zoom',
        toolName => (direction ? toolName === `zoom_${direction}` : verbTool('zoom')(toolName)),
        direction ? `zoom_${direction}` : 'zoom_in'
      );
    }
    if (/\b(?:navigate|jump|pan|scroll)\b|(?:导航|跳转|平移|滚动)/.test(message)) {
      const directionalTool = [
        ['pan_right', /\bpan\s+right\b|向右平移/],
        ['pan_left', /\bpan\s+left\b|向左平移/],
        ['scroll_right', /\bscroll\s+right\b|向右滚动/],
        ['scroll_left', /\bscroll\s+left\b|向左滚动/],
      ].find(([, pattern]) => pattern.test(message))?.[0];
      return requirement(
        directionalTool || 'navigation',
        toolName =>
          directionalTool ? toolName === directionalTool : verbTool('navigate', 'jump', 'pan', 'scroll')(toolName),
        directionalTool || 'navigate_to_position'
      );
    }
    if (/\breverse[\s_-]+complement\b|反向互补/.test(message)) {
      return requirement('reverse_complement', toolName => toolName === 'reverse_complement', 'reverse_complement');
    }
    if (/\b(?:search|find|locate)\b|(?:搜索|查找|定位)/.test(message)) {
      if (/\bactions\s+reference\b/.test(message)) {
        return requirement('find_action_topic', toolName => toolName === 'list_action_topics');
      }
      const searchVerbTool = verbTool('search', 'find', 'locate', 'get');
      const fileSearch = /\b(?:files?|filenames?)\b|文件(?!夹)|[.](?:txt|csv|md|pdf|json|gbk?|fasta|tsv|xlsx?)\b/i.test(
        message
      );
      const folderSearch = /\b(?:folders?|director(?:y|ies))\b|文件夹|目录/.test(message);
      const projectSearch = /\bprojects?\b|项目/.test(message) && !chat.getRequestObjectDomain(message);
      if (fileSearch || folderSearch || projectSearch) {
        const actions = fileSearch ? ['list_files', 'find_files'] : folderSearch ? ['list_folders'] : ['list_projects'];
        if (fileSearch && /\bduplicates?\b|重复文件/.test(message)) actions.push('find_duplicates');
        if (projectSearch && !fileSearch && !folderSearch && /\brecent\b|最近/.test(message)) {
          actions.push('list_recent');
        }
        const target = fileSearch ? 'file' : folderSearch ? 'folder' : 'project';
        return requirement(
          'search',
          (name, record) => {
            if (name !== 'manage_project') {
              return searchVerbTool(name) && name.split('_').some(part => part === target || part === target + 's');
            }
            const args = record?.normalizedParameters || record?.parameters;
            if (!actions.includes(args?.action)) return false;
            if (args.action === 'find_files' && !String(args.query || '').trim()) return false;
            const query = String(args.query || '')
              .toLowerCase()
              .trim();
            const filenames = text.toLowerCase().match(/[\w.-]+\.(?:txt|csv|md|pdf|json|gbk?|fasta|tsv|xlsx?)\b/g);
            return !query || !filenames || filenames.some(filename => filename.includes(query));
          },
          'manage_project'
        );
      }
      return requirement('search', searchVerbTool, 'search_features');
    }
    if (/\b(?:detect|identify)\b|(?:检测|识别|鉴定)/.test(message)) {
      return requirement('detect', verbTool('detect', 'identify'), 'blast_detect_sequence_type');
    }
    if (/\b(?:filter|sort)\b|(?:筛选|过滤|排序)/.test(message)) {
      return requirement('filter', verbTool('filter', 'sort'), 'blast_filter_results');
    }
    if (/\btranslate\b|翻译/.test(message)) {
      return requirement('translate', verbTool('translate'), 'translate_sequence');
    }
    // "run blast_search against nt" names a search, but \bsearch\b does not match
    // inside blast_search, so the clause used to fall through to the generic
    // execute rule and demand a run_-prefixed tool that does not exist.
    if (/\bblast/.test(message)) {
      return requirement('blast', toolName => /^blast_/.test(toolName), 'blast_search');
    }
    if (/\balign\b|比对/.test(message)) {
      return requirement('align', verbTool('align', 'blast'), 'align');
    }
    if (/\b(?:calculate|compute)\b|计算/.test(message)) {
      return requirement(
        'calculate',
        toolName => verbTool('calculate', 'compute', 'calc')(toolName) || /_analysis$/.test(toolName),
        'calculate_molecular_weight'
      );
    }
    // The noun forms matter as much as the verb: requests phrase this step as
    // "perform a domain analysis" at least as often as "analyze the domains",
    // and only the verb was recognized, so the noun form fell through to a rule
    // that no analysis tool can satisfy.
    if (/\b(?:analy[sz]e|analys[ei]s|assess(?:ment)?|predict(?:ion)?)\b|(?:分析|评估|预测)/.test(message)) {
      return requirement(
        'analysis',
        toolName => verbTool('analy[sz]e', 'assess', 'predict')(toolName) || /_analysis$/.test(toolName),
        'analyze'
      );
    }
    if (/\bdesign\b|设计/.test(message)) {
      return requirement('design', verbTool('design', 'create'), 'design_primers');
    }
    if (/\bvirtual_digest\b|\b(?:virtual(?: restriction)?|restriction) digest\b|虚拟酶切/.test(message)) {
      return requirement('virtual_digest', toolName => toolName === 'virtual_digest');
    }
    const executionMessage = message
      .replace(/\b(?:start|stop)\s+(?:positions?|coord(?:inate)?s?|sites?|codons?|markers?|index|base|bp|\d)/g, ' ')
      .replace(/\b(?:from|at)\s+start\b/g, ' ')
      .replace(/\b(?:analysis|research|benchmark|test|latest|last|previous|this|that|the)\s+run\b/g, ' ');
    if (
      /\b(?:run|execute|start|stop|pause|resume|simulate|retry)\b|(?:运行|执行|启动|停止|暂停|恢复|模拟|重试)/.test(
        executionMessage
      )
    ) {
      return requirement(
        'execute',
        verbTool('run', 'execute', 'start', 'stop', 'pause', 'resume', 'simulate', 'virtual', 'retry'),
        'execute_actions'
      );
    }
    if (/\bcopy\b|复制/.test(message)) {
      return requirement('copy', verbTool('copy'), 'copy_sequence');
    }
    if (/\bpaste\b|粘贴/.test(message)) {
      return requirement('paste', verbTool('paste', 'insert'), 'paste_sequence');
    }
    if (/\b(?:show|hide|toggle)\b|(?:显示|隐藏)/.test(message)) {
      return requirement('display', verbTool('show', 'hide', 'toggle', 'view', 'list', 'get'), 'show');
    }
    // "list the annotations", "get its history" and "review the results" are
    // ordinary closing steps of a workflow. Leaving them unmapped used to make
    // the whole request permanently unsatisfiable, so the model was asked to
    // repair a request it had already carried out and then hard-failed.
    // Read-only manage_project actions (e.g. state, list_projects) also satisfy
    // retrieve even though the tool name starts with "manage_".
    if (/\b(?:fetch|retrieve|list|get|view|inspect|review)\b|(?:获取|列出|查看)/.test(message)) {
      const retrieveVerbTool = verbTool('fetch', 'retrieve', 'get', 'list', 'search', 'describe', 'read');
      const batchRead = /\bgenome\s+info(?:rmation)?\b|基因组信息/.test(message)
        ? name => name === 'get_genome_info'
        : retrieveVerbTool;
      return requirement(
        'retrieve',
        (name, record) =>
          retrieveVerbTool(name) ||
          (name === 'run_on_tabs' && this.matchesCompletedBatch(record, batchRead)) ||
          (name === 'manage_project' &&
            typeof chat.isReadOnlyToolForInformationalRequest === 'function' &&
            chat.isReadOnlyToolForInformationalRequest(name, record?.normalizedParameters || record?.parameters)),
        'list_annotations'
      );
    }

    const directPrefixAction = message.match(
      /\b(bookmark|restore|reset|capture|snapshot|install|uninstall|enable|disable|validate|merge|rollback|reject|cancel|resolve|assign|decompose|balance|optimize)\b/
    )?.[1];
    if (directPrefixAction) {
      return requirement(
        directPrefixAction,
        toolName => toolName === directPrefixAction || verbTool(directPrefixAction)(toolName),
        directPrefixAction
      );
    }

    return null;
  }
  static getRequestObjectDomain(ChatRequestLanguage, clause) {
    const message = ChatRequestLanguage.normalizeChinese(ChatRequestLanguage.maskQuoted(clause)).toLowerCase();
    if (/\b(?:gels?|electrophoresis|agarose)\b|凝胶|电泳|琼脂糖/.test(message)) return 'gel';
    if (/\bannotations?\b|注释/.test(message)) return 'annotation';
    if (/\bsequences?\b|序列/.test(message)) return 'sequence';
    if (/\bprimers?\b|引物/.test(message)) return 'primer';
    if (/\bviews?\b|视图/.test(message)) return 'view';
    if (/\btabs?\b|标签页/.test(message)) return 'tab';
    if (/\btracks?\b|轨道/.test(message)) return 'track';
    if (/\bgenes?\b|基因/.test(message)) return 'gene';
    return '';
  }
  static matchesCompletedBatch(record, matcher) {
    const inner = (record?.normalizedParameters || record?.parameters)?.tool;
    const batch = record?.resultSummary;
    return record?.status === 'success' && typeof inner === 'string' && matcher(inner) &&
      batch?.tool === inner && batch.success === true && batch.failed === 0 &&
      Number.isInteger(batch.tabCount) && batch.tabCount > 0 && batch.succeeded === batch.tabCount;
  }

  static getSequentialActionRequirements(chat, ChatRequestLanguage, originalMessage, projects) {
    const placements = chat.isInstructionalRequest(originalMessage)
      ? []
      : ChatRequestLanguage.panelPlacementRequests(originalMessage);
    if (placements.length > 0) {
      return {
        actionableClauseCount: placements.length,
        requirements: placements.map(({ panel, position }) => ({
          capability: 'set_panel_layout',
          target: panel,
          count: 1,
          clause: `set_panel_layout(panel="${panel}", position="${position}")`,
          matcher: (tool, record) => {
            const parameters = record?.normalizedParameters || record?.parameters;
            return tool === 'set_panel_layout' && parameters?.panel === panel && parameters?.position === position;
          },
        })),
      };
    }
    const clauses = chat
      .getSequentialRequestClauses(originalMessage)
      .reduce((parts, clause) => {
        // The generic splitter treats commas as action separators.
        if (
          parts.length &&
          this.experimentAction(parts.at(-1).toLowerCase()) &&
          /^[a-z_.-]*\d[\w-]*(?=\s|$|[的第])/i.test(clause)
        ) {
          parts[parts.length - 1] += '、' + clause;
        } else parts.push(clause);
        return parts;
      }, [])
      .flatMap(clause => this.expandExperimentClause(clause));
    const wholeRequest = String(originalMessage || '').trim();
    const effects = designEffects.requested(ChatRequestLanguage, wholeRequest, chat.activeTurnProtocolReferences);
    const actionableClauses = [];
    const requirementsByKey = new Map();
    let inheritedDomain = '';
    const linkedProjects = Array.isArray(projects) ? projects.filter(ref => ref?.id) : [];
    let previousProject = null;

    for (const clause of clauses) {
      // Splitting a question or a list at a comma or newline can isolate a tool mention.
      if (clause !== wholeRequest && ChatRequestLanguage.bareWorkspaceCommand(clause)) continue;
      inheritedDomain = chat.getRequestObjectDomain(clause) || inheritedDomain;
      const clauseWithDomain = inheritedDomain ? `${clause} ${inheritedDomain}` : clause;
      if (!chat.requestRequiresToolExecution(clauseWithDomain)) continue;
      actionableClauses.push(clause);
      let requirement = chat.getRequestClauseEffectRequirement(clause, inheritedDomain);
      if (effects.length && !requirement?.experimentTarget &&
          /构建体|(?:实验|克隆|设计)报告|\bconstruct\s+tab\b|\b(?:experiment|design|cloning)\s+report\b/i.test(clause)) continue;
      const target = requirement?.experimentTarget;
      if (target) {
        const projectId = target.projectId || previousProject;
        // Explicit IDs take precedence over display names. Never silently choose
        // among identically named linked projects or infer one from a receipt.
        const candidates = linkedProjects.some(ref => ref.id === projectId)
          ? []
          : linkedProjects.filter(ref => !projectId || ref.name === projectId).map(ref => ref.id);
        requirement = this.bindExperiment(
          requirement,
          { ...target, projectId: candidates.length === 1 ? candidates[0] : projectId },
          candidates.length > 1 ? candidates : []
        );
      }
      previousProject = requirement?.experimentTarget?.projectId ?? null;
      if (!requirement) continue;
      // How many times a capability is required is decided by explicit
      // repetition in the wording ("three times", "2x"), never by how many
      // clauses the splitter produced. Splitting "run the filter and export
      // steps" yields a second export fragment, and counting it demanded two
      // exports of a request that has exactly one export step to perform.
      const key = requirement.target ? `${requirement.capability}:${requirement.target}` : requirement.capability;
      const existing = requirementsByKey.get(key);
      if (!existing) {
        requirementsByKey.set(key, requirement);
      } else if (Number(requirement.count) > Number(existing.count)) {
        existing.count = requirement.count;
      }
    }

    return {
      actionableClauseCount: Math.max(actionableClauses.length, effects.length),
      requirements: [...effects, ...[...requirementsByKey.values()].filter(requirement =>
        chat.isRequirementSatisfiableByAnyTool(requirement)
      )],
    };
  }

  /**
   * Tool names this session can execute, or null when the registry is not loaded.
   */
  static getRegisteredToolNames(chat) {
    const registry = chat.builtInToolsMap;
    if (!registry || typeof registry.keys !== 'function') return null;
    const names = [...registry.keys()].filter(name => typeof name === 'string' && name);
    return names.length > 0 ? names : null;
  }

  /**
   * Whether any registered tool could satisfy a requirement at all.
   *
   * A capability comes from the user's wording while tools are named for the
   * effect, and the two pick different verbs for the same thing: "download its
   * AlphaFold structure" is carried out by fetch_alphafold_structure, "identify
   * key domains" by analyze_interpro_domains. When a requirement matches no
   * registered tool, no response can satisfy it, so holding it against the model
   * sends a finished turn into repair it can never pass. That is missing
   * knowledge on our side, the same reason an unrecognized clause is not held
   * against the model.
   *
   * Only tool-name matchers are probed. A matcher that also inspects the
   * execution record (arity > 1) constrains parameters, not availability, and
   * would always fail against a bare name.
   */
  static isRequirementSatisfiableByAnyTool(chat, requirement) {
    if (typeof requirement?.matcher !== 'function' || requirement.matcher.length > 1) return true;

    const toolNames = chat.getRegisteredToolNames();
    // Registry unknown: keep the requirement rather than silently dropping every check.
    if (!toolNames) return true;

    return toolNames.some(name => {
      try {
        return requirement.matcher(name, { tool: name, parameters: {}, normalizedParameters: {} });
      } catch (e) {
        return false;
      }
    });
  }

  /**
   * Assign each required occurrence a distinct successful execution, and report
   * how many of each requirement went unassigned.
   *
   * Claiming the first match and moving on makes the verdict depend on the order
   * the model happened to run its tools: "retrieve the entry, download the
   * structure" is satisfied by get_uniprot_entry + fetch_alphafold_structure, but
   * a greedy "retrieve" takes whichever of the two it sees first, and if that is
   * the fetch then "download" is left with nothing and a finished request looks
   * unfinished. Re-assigning through an augmenting path finds an assignment
   * whenever one exists, so the outcome no longer depends on execution order.
   */
  static assignRecordsToRequirements(successfulRecords, requirements) {
    const records = successfulRecords.slice();
    if (requirements.some(step => step.artifactEffect)) records.push(...designEffects.project(successfulRecords));
    const slots = [];
    requirements.forEach((requirement, requirementIndex) => {
      const requiredCount = Math.max(1, Number(requirement.count) || 1);
      for (let occurrence = 0; occurrence < requiredCount; occurrence++) {
        slots.push({ requirement, requirementIndex });
      }
    });

    const recordAssignedTo = new Array(records.length).fill(-1);

    const assign = (slotIndex, visited) => {
      const { requirement } = slots[slotIndex];
      for (let recordIndex = 0; recordIndex < records.length; recordIndex++) {
        if (visited.has(recordIndex)) continue;
        const record = records[recordIndex];
        let matches = false;
        try {
          matches = Boolean(requirement.artifactEffect) === Boolean(record.artifactEffect) &&
            requirement.matcher(record.tool, record);
        } catch (e) {
          matches = false;
        }
        if (!matches) continue;

        visited.add(recordIndex);
        const heldBy = recordAssignedTo[recordIndex];
        if (heldBy === -1 || assign(heldBy, visited)) {
          recordAssignedTo[recordIndex] = slotIndex;
          return true;
        }
      }
      return false;
    };

    const unassignedByRequirement = new Map();
    slots.forEach((slot, slotIndex) => {
      if (assign(slotIndex, new Set())) return;
      unassignedByRequirement.set(slot.requirementIndex, (unassignedByRequirement.get(slot.requirementIndex) || 0) + 1);
    });

    return unassignedByRequirement;
  }
  static doSuccessfulRecordsSatisfyRequirements(chat, successfulRecords, requirements) {
    return chat.assignRecordsToRequirements(successfulRecords, requirements).size === 0;
  }
  static hasSuccessfulExecutionForRequest(chat, toolExecutionState) {
    const successfulRecords = (toolExecutionState?.records || []).filter(record => record.status === 'success');
    if (successfulRecords.length === 0) return false;

    const originalMessage = String(toolExecutionState?.originalMessage || '');
    const requestedActions = chat.getSequentialActionRequirements(originalMessage, toolExecutionState.projectRefs);
    if (requestedActions.actionableClauseCount === 0) return true;
    // Every effect that could be recognized still has to be accounted for. What
    // is deliberately no longer required is that every actionable clause be
    // recognizable: demanding that made an unmapped verb anywhere in a request
    // permanently unsatisfiable, so the model was sent into protocol repair for
    // work it had already completed and the turn ended in a hard failure it had
    // no way to avoid. An unrecognized clause is missing knowledge on our side,
    // not evidence that the model failed to act.
    if (requestedActions.requirements.length === 0) return true;
    return chat.doSuccessfulRecordsSatisfyRequirements(successfulRecords, requestedActions.requirements);
  }

  /**
   * The recognized effects a request asked for that no successful execution covers yet.
   */
  static getOutstandingRequestSteps(chat, toolExecutionState) {
    const successfulRecords = (toolExecutionState?.records || []).filter(record => record.status === 'success');
    const { requirements } = chat.getSequentialActionRequirements(
      String(toolExecutionState?.originalMessage || ''),
      toolExecutionState?.projectRefs
    );
    // A partial workflow is never a successful tool. Its confirmed individual
    // deliveries still count in the incomplete notice, without granting retry.
    const partial = (toolExecutionState?.records || []).filter(r => r.status === 'failed' && r.artifactReceipt?.partial);
    const unassigned = chat.assignRecordsToRequirements([
      ...successfulRecords, ...partial.map(r => ({ artifactReceipt: r.artifactReceipt })),
    ], requirements);

    return requirements
      .map((requirement, requirementIndex) => ({ requirement, remaining: unassigned.get(requirementIndex) || 0 }))
      .filter(entry => entry.remaining > 0)
      .map(entry => ({
        capability: entry.requirement.capability,
        clause: entry.requirement.clause || '',
        ...(entry.requirement.experimentTarget && { experimentTarget: entry.requirement.experimentTarget }),
        ...(entry.requirement.projectCandidates && { projectCandidates: entry.requirement.projectCandidates }),
        remaining: entry.remaining,
      }));
  }

  /**
   * Whether a turn that is already ending can report the work it completed.
   *
   * The bar is that every recognized effect the request asked for is covered by a
   * successful execution — a check derived from the request itself. It used to also
   * require shouldTerminateAfterToolExecution, whose hardcoded tool list decides
   * something else entirely (whether the turn may end a round early). Any tool
   * missing from that list therefore reported "the model repeated a tool call
   * beyond the request limit" for work that had in fact succeeded.
   */
  static canFinalizeFromSuccessfulToolResults(chat, toolExecutionState, successfulResults) {
    return Boolean(successfulResults.length > 0 && chat.hasSuccessfulExecutionForRequest(toolExecutionState));
  }

  static getRequestedExecutionCountFallback(originalMessage, toolName) {
    const message = String(originalMessage || '').toLowerCase();
    // Parse explicit Chinese quantities only for the requested object, not
    // arbitrary numbers in genomic coordinates or magnification factors.
    if (['open_new_view', 'create_genome_tab'].includes(toolName)) {
      const noun = toolName === 'open_new_view' ? '(?:视图|views?)' : '(?:标签页|页签|tabs?)';
      const match = message.match(new RegExp('([0-9]{1,3}|[一二两三四五六七八九十]{1,3})\\s*(?:个|张|项)?\\s*(?:(?:新的?|额外的?|分析|浏览)\\s*)*' + noun, 'i'));
      if (match) {
        const digits = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
        const raw = match[1];
        let value = Number(raw);
        if (!Number.isFinite(value)) {
          if (raw.includes('十')) {
            const [tens, ones] = raw.split('十');
            value = (tens ? digits[tens] : 1) * 10 + (ones ? digits[ones] : 0);
          } else value = digits[raw];
        }
        if (Number.isFinite(value)) return Math.max(1, Math.min(value, 20));
      }
    }
    const numberWords = {
      once: 1,
      one: 1,
      twice: 2,
      two: 2,
      thrice: 3,
      three: 3,
      four: 4,
      five: 5,
      six: 6,
      seven: 7,
      eight: 8,
      nine: 9,
      ten: 10,
    };
    if (
      toolName === 'open_new_view' &&
      /\b(?:one|a)\s+view\b.*?\band\s+another\s+(?:view\b|named\b|at\b)/.test(message)
    ) {
      return 2;
    }
    const repeatNoun = {
      open_new_view: '(?:(?:new|additional|analysis|browser)\\s+)*views?',
      create_genome_tab: '(?:(?:new|blank|genome)\\s+)*tabs?',
    }[toolName];
    const genericRepeatTarget = '(?:times?|rounds?|steps?)';
    const repeatTarget = repeatNoun ? `(?:${repeatNoun}|${genericRepeatTarget})` : genericRepeatTarget;
    // "zoom in 10x" is a magnification factor, not ten zoom steps, so the bare
    // Nx form is not a repeat count for zoom. Spelled-out repetition ("zoom in
    // 3 times") still is.
    const bareMultiplierIsRepeat = !/^zoom(?:_|$)/.test(String(toolName || ''));
    const numeric = message.match(
      new RegExp(`\\b(\\d{1,2})\\s*(?:${bareMultiplierIsRepeat ? 'x|' : ''}${repeatTarget})\\b`)
    );
    if (numeric) return Math.max(1, Math.min(Number(numeric[1]), 20));
    for (const [word, count] of Object.entries(numberWords)) {
      if (new RegExp(`\\b${word}\\s+${repeatTarget}\\b`).test(message)) {
        return count;
      }
    }
    const standaloneRepeat = message.match(/\b(once|twice|thrice)\b/);
    if (standaloneRepeat) return numberWords[standaloneRepeat[1]];
    return 1;
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = TurnRequirements;
} else {
  window.TurnRequirements = TurnRequirements;
}
