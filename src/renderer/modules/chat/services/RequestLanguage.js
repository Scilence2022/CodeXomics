/**
 * Local evidence for ChatBox intent and retrieval. These rules inspect the
 * source request. An English translation is a separate, retrieval-only hint.
 */
const RequestLanguage = (() => {
  const quoted =
    /“[^”]*”|‘[^’]*’|「[^」]*」|『[^』]*』|«[^»]*»|`[^`]*`|"(?:\\.|[^"\\])*"|(?<![\p{L}\p{N}])'[^'\n]+'(?![\p{L}\p{N}])/gu;
  const technicalValue =
    /(?:https?:\/\/|(?:[A-Za-z]:\\|~?\/|\.\.?\/))[^\s"'“”‘’「」『』，。；]+|\b[\w.-]+\.(?:md|markdown|txt|json|html|png|pdf|fasta|fa|gb|gbk|gff3?|bed|vcf)\b|\b(?:[A-Za-z][\w.-]*:\d[\d,.-]*|[A-Za-z][a-z]+[A-Z][a-zA-Z0-9]*|[A-Z]{2,}(?:[_-]\w+)?|[A-Za-z]+[_-]\d[\w.-]*|[a-z]+\d+[a-zA-Z0-9_.-]*)\b/gu;
  const localizedSequence =
    /然后|然後|接着|接著|之后|之後|下一步|最后|最後|(?<=[，,；;。]\s*)再\s*(?!次)|その後|続いて|그다음(?:에)?|그런 다음|\b(?:y luego|después|luego|et ensuite|puis|ensuite)\b|затем|после этого|ثم/iu;

  const chineseVariants = {
    關閉: '关闭',
    關掉: '关闭',
    关掉: '关闭',
    開啟: '打开',
    打開: '打开',
    新增: '添加',
    創建: '创建',
    標籤頁: '标签页',
    標籤: '标签',
    頁籤: '标签页',
    页签: '标签页',
    分頁: '标签页',
    檔案: '文件',
    儲存: '保存',
    檢視: '视图',
    視圖: '视图',
    目前: '当前',
    瀏覽器: '浏览器',
    狀態: '状态',
    載入: '载入',
    載入過: '已载入',
    載入的: '载入的',
    已載入: '已载入',
    載入中: '载入中',
    加載: '加载',
    截圖: '截图',
    擷取: '截取',
    螢幕: '屏幕',
    顯示: '显示',
    隱藏: '隐藏',
    軌道: '轨道',
    註解: '注释',
    註釋: '注释',
    設定: '设置',
    設置: '设置',
    設為: '设为',
    工作目錄: '工作目录',
    家目錄: '主目录',
    主目錄: '主目录',
    目錄: '目录',
    跳轉: '跳转',
    導覽: '导航',
    導航: '导航',
    座標: '坐标',
    書籤: '书签',
    選擇: '选择',
    選取: '选择',
    選中: '选中',
    導出: '导出',
    匯出: '导出',
    匯入: '导入',
    標題: '标题',
    序列: '序列',
    區域: '区域',
    幫我: '帮我',
    麻煩: '麻烦',
    請: '请',
    將: '将',
    為: '为',
    怎麼: '怎么',
    教學: '教程',
    範例: '示例',
    解釋: '解释',
    演練: '演示',
    無需: '无需',
    請勿: '请勿',
    從: '从',
    緊接著: '接着',
    組: '组',
  };
  const chineseVariantsPattern = new RegExp(
    Object.keys(chineseVariants)
      .sort((a, b) => b.length - a.length)
      .join('|'),
    'g'
  );
  const chineseLead = /^(?:(?:先|再|请(?:您|你)?|帮我|帮忙|麻烦(?:你|您)?|能否|可以|能不能|可否)\s*)+/;
  const chineseInstruction =
    /(?:如何|怎么(?:样)?|怎样|请\s*解释|(?:^|[。！？；\n]\s*)(?:教程|示例|演示)|(?:教程|示例|演示)(?:一下|怎么|如何|$))/;
  const negative =
    /不要|别(?:关闭|打开|保存|删除|做|切换|执行)|请勿|无需|不必|不需要|不(?:想|要|可|能|应|会)\s*(?:关闭|打开|保存|删除|执行)|\b(?:do\s+not|don['’]t|never|no\s+(?:cierres?|abras?|guardes?|borres?)|sin\s+cerrar|ne\s+pas|pas\s+fermer|não\s+(?:feche|abra|salve)|non\s+(?:chiudere|aprire|salvare))\b|n['’]ouvre|n['’]enregistre|ないで|しない|않(?:아|도록)|지\s+마|не\s+(?:закрывай|открывай|сохраняй)|لا\s+(?:تغلق|تفتح|تحفظ)/iu;
  const foreignInstruction =
    /^(?:[¿¡]\s*)?(?:cómo\b|comment\b|pourquoi\b|wie\s+(?:kann|könnte)|como\s+(?:posso|faço)|come\s+(?:posso|si)|как\s|كيفية|كيف)|(?:方法|やり方|どうやって|手順|하는\s+방법|어떻게|방법을)/iu;

  // Explicit workspace verbs and their objects, in the original language.
  const workspaceActions = [
    [
      'close_view',
      /^(?:cierra|cierre|ferme|fermez|закрой(?:те)?|أغلق)(?=\s|$|[,،!?])|閉じ(?:て|る)|닫아|닫으/iu,
      /\bvistas?\b|\bvues?\b|представлени|العرض|ビュー|뷰/iu,
    ],
    [
      'open_new_view',
      /^(?:abre|abra|ouvre|ouvrez|открой(?:те)?|افتح)(?=\s|$|[,،!?])|開(?:いて|く)|열어|여세/iu,
      /\bvistas?\b|\bvues?\b|представлени|العرض|ビュー|뷰/iu,
    ],
    [
      'view_markdown_file',
      /^(?:abre|abra|ouvre|ouvrez|открой(?:те)?|افتح)(?=\s|$|[,،!?])|開(?:いて|く)|열어|여세/iu,
      /markdown|ファイル|파일/iu,
      /markdown|\.md\b/iu,
    ],
    [
      'get_current_state',
      /^(?:consulta|muestra|affiche|montre|покажи(?:те)?|اعرض)(?=\s|$|[,،!?])|確認(?:して|する)|확인해/iu,
      /estado.{0,35}navegador|état.{0,35}navigateur|состояние.{0,20}браузер|حالة\s+المتصفح|ブラウザ.{0,12}状態|브라우저\s+상태/iu,
    ],
    [
      'get_loaded_files_list',
      /^(?:enumera|lista|liste|listez|перечисли(?:те)?|اعرض)(?=\s|$|[,،!?])|一覧を表示|목록을\s+보여/iu,
      /archivos.{0,12}cargad|fichiers.{0,12}charg|загруженн.{0,12}файл|الملفات.{0,12}المحم|読み込まれ.{0,16}ファイル|불러온\s+파일/iu,
    ],
    [
      'save_view_state',
      /^(?:guarda|enregistre|enregistrez|сохрани(?:те)?|احفظ)(?=\s|$|[,،!?])|保存(?:して|する)|저장해/iu,
      /vista|vue|вид|العرض|ビュー|보기/iu,
    ],
    [
      'capture_snapshot',
      /^(?:toma|haz|prends|prenez|сделай(?:те)?|التقط)(?=\s|$|[,،!?])|撮(?:って|る)|찍어/iu,
      /captura|capture|снимок|لقطة|スクリーンショット|스크린샷/iu,
    ],
    [
      'toggle_track',
      /^(?:oculta|muestra|masque|affiche|скрой(?:те)?|أخف|اعرض)(?=\s|$|[,،!?])|非表示にして|トラックを表示|숨겨|표시해/iu,
      /pista|piste|дорожк|مسار|トラック|트랙/iu,
    ],
    [
      'set_working_directory',
      /^(?:establece|configura|définis|définissez|установи(?:те)?|عيّن|عين)(?=\s|$|[,،!?])|設定(?:して|する)|설정해/iu,
      /directorio|répertoire|dossier|каталог|دليل\s+العمل|ディレクトリ|디렉터리/iu,
    ],
    [
      'bookmark_position',
      /^(?:añade|agrega|ajoute|ajoutez|добавь(?:те)?|أضف)(?=\s|$|[,،!?])|ブックマークして|북마크에\s+추가/iu,
      /marcador|signet|закладк|إشارة\s+مرجعية|ブックマーク|북마크/iu,
    ],
    [
      'jump_to_gene',
      /^(?:ve|va|accède|перейди(?:те)?|انتقل)(?=\s|$|[,،!?])|移動して|이동해/iu,
      /\bgen\b|gène|ген[ауе]?(?=\s|$|[,!?])|الجين|遺伝子|유전자/iu,
    ],
    [
      'navigate_to_position',
      /^(?:ve|va|accède|перейди(?:те)?|انتقل)(?=\s|$|[,،!?])|移動して|이동해/iu,
      /\b[a-z][\w.-]*:\s*\d+|posición|position|позици|موقع|位置|위치/iu,
    ],
  ];
  const chineseWorkspaceActions = [
    ['switch_genome_tab', /^(?:切换|转到|激活).*标签页/],
    ['switch_to_view', /^(?:切换|转到|激活).*视图/],
    ['list_views', /^(?:列出|显示|查看).*视图/],
    ['list_genome_tabs', /^(?:列出|显示|查看).*标签页/],
    ['close_view', /^(?:关闭.*视图|把.{0,30}视图.{0,20}关闭)/],
    ['open_new_view', /^(?:打开|新建|创建|添加|建个).{0,50}视图/],
    ['view_markdown_file', /^(?:打开|查看).{0,30}(?:markdown|\.(?:md|markdown)\b)/i],
    ['get_current_state', /^(?:查看|获取).{0,30}浏览器.{0,10}状态/],
    ['get_loaded_files_list', /^(?:列出|查看).{0,30}(?:加载|载入|打开).{0,10}文件/],
    ['capture_snapshot', /^(?:截图|截取.{0,30}(?:视图|质粒图|屏幕)|(?:给|为|保存|导出).{0,30}截图)/],
    ['save_view_state', /^(?:保存.{0,30}视图|将.{0,30}视图.{0,15}保存)/],
    ['toggle_track', /^(?:隐藏|显示|切换).{0,30}轨道/],
    ['set_working_directory', /^(?:设置.{0,10}工作目录|将.{0,10}工作目录.{0,10}(?:设为|改为|设置))/],
    ['bookmark_position', /^(?:(?:为|给).{0,30}添加书签|添加.{0,15}书签)/],
    ['jump_to_gene', /^(?:跳转|导航).{0,40}基因(?!组)/],
    ['navigate_to_position', /^(?:跳转|导航).{0,30}(?:[a-z][\w.-]*:\s*\d+|位置|坐标)/i],
  ];

  function maskQuoted(value) {
    return String(value || '').replace(quoted, match => ' '.repeat(match.length));
  }

  function normalizeChinese(value) {
    return String(value || '').replace(chineseVariantsPattern, match => chineseVariants[match]);
  }

  function splitOutsideQuotes(value, separators) {
    const source = String(value || '');
    const clauses = [];
    let start = 0;
    const masked = source.replace(quoted, value => '\u0001'.repeat(value.length));
    for (const match of masked.matchAll(separators)) {
      clauses.push(source.slice(start, match.index).trim());
      start = match.index + match[0].length;
    }
    clauses.push(source.slice(start).trim());
    return clauses.filter(Boolean);
  }

  function mentionsGenomeFile(text) {
    return /gbk|genbank|fasta|\.gb(?:ff)?\b|\.f(?:a|na|as)\b|genome file|基因组文件/i.test(text);
  }

  // Keep discovery and completion checks aligned on the one call that creates
  // a tab and loads its initial file. A second load would target the original tab.
  function joinNewTabLoad(clauses) {
    const steps = [];
    for (const clause of clauses) {
      const previous = steps.at(-1);
      if (
        previous && !mentionsGenomeFile(previous) && mentionsGenomeFile(clause) &&
        /^(?:open\b|load\b|import\b|(?:在新.*?中?)?(?:打开|加载|载入|导入))/i.test(clause) &&
        workspaceAction(previous) === 'create_genome_tab'
      ) {
        steps[steps.length - 1] += ' ' + clause;
      } else {
        steps.push(clause);
      }
    }
    return steps;
  }

  function isRestrictionDisplayAction(value) {
    if (isInstructional(value) || isNegative(value)) return false;
    const text = normalizeChinese(maskQuoted(value)).normalize('NFKC').trim().replace(chineseLead, '');
    // Only a display command may narrow retrieval. A trailing lookup or second
    // request still needs the full catalog, even if it starts with "show enzymes".
    const command = text.replace(/^(?:(?:can|could|would)\s+you\s+)?(?:please\s+)?/i, '');
    const english = command.match(
      /^(?:hide|hidden|show|toggle|disable|enable|turn\s+(?:on|off))\s+(?:(?:all|the)\s+)*(?:restriction\s+(?:sites?|enzymes?)|enzymes?)(?:\s+(?:markers?|labels?|overlays?))?\b(.*)$/i
    );
    if (english) {
      return /^(?:\s+(?:on|in|from)\s+(?:the\s+)?(?:plasmid map|map|sequence(?: panel)?|genes? track|current (?:view|tab)))?[.!?\s]*$/i.test(
        english[1]
      );
    }
    return /^(?:隐藏|显示|关闭|开启|切换)\s*(?:所有|全部|当前)?(?:质粒图谱?|序列面板|基因轨道)?(?:上|中)?的?(?:酶切位点|限制性(?:内切)?酶)(?:标记|标签)?[。！？\s]*$/.test(text);
  }

  // Underscores prevent the natural-language verb boundary from matching.
  // Only accept the standalone command, never a mention in prose or quotes.
  function bareWorkspaceCommand(value) {
    const name = String(value || '')
      .trim()
      .toLowerCase();
    return name === 'export_plasmid_map' ? name : null;
  }

  // Recognize only complete placement commands. A matching tool call still has
  // to use the exact panel and direction that appeared in the source request.
  const panelToken =
    '(chat\\s*box|side\\s*(?:bar|panel)|sequence\\s*(?:track|panel)|聊天(?:框|面板)|側邊欄|側欄|侧边栏|侧栏|序列(?:轨道|軌道|面板))';
  // Keep directions bilingual regardless of the verb language. The suffix is
  // optional, including in mixed forms such as "放RIGHT边".
  const directionToken = '(left|right|bottom|左|右|底部|下)(?:\\s*(?:边|邊|侧|側|面|方|side))?';
  const chinesePlacement = new RegExp(
    `^(?:(?:把|将|將)\\s*)?${panelToken}\\s*(?:放|移(?:动|動)?|停靠|靠|调|調|设置|設定|切换|切換)\\s*(?:到|在|至|为|為)?\\s*${directionToken}$`,
    'i'
  );
  const englishPlacement = new RegExp(
    `^(?:(?:please|kindly)\\s+)?(?:move|put|place|dock|set|switch|position)\\s+(?:the\\s+)?${panelToken}\\s+(?:(?:to|on|at)\\s+)?(?:the\\s+)?${directionToken}$`,
    'i'
  );
  const englishSubjectPlacement = new RegExp(
    `^(?:(?:please|kindly)\\s+)?(?:the\\s+)?${panelToken}\\s+(?:move|put|place|dock|set|switch|position)\\s+(?:(?:to|on|at)\\s+)?(?:the\\s+)?${directionToken}$`,
    'i'
  );

  function panelPlacementRequests(value) {
    if (isInstructional(value) || isNegative(value)) return [];
    const source = normalizeChinese(maskQuoted(value)).normalize('NFKC').trim();
    const commands = splitOutsideQuotes(
      source,
      /[，,；;。.!！\n]+|然后|然後|并且|並且|和|以及|\b(?:and\s+then|and|then)\b/giu
    );
    const requests = new Map();
    for (const command of commands) {
      const match =
        command.replace(chineseLead, '').match(chinesePlacement) ||
        command.match(englishPlacement) ||
        command.match(englishSubjectPlacement);
      if (!match) return [];
      const name = match[1].toLowerCase().replace(/\s/g, '');
      const side = match[2].toLowerCase();
      const panel = /^(?:chatbox|聊天)/.test(name)
        ? 'chatbox'
        : /^(?:sequence|序列)/.test(name)
          ? 'sequence_track'
          : 'sidebar';
      const position = /^(?:left|左)/.test(side) ? 'left' : /^(?:right|右)/.test(side) ? 'right' : 'bottom';
      if (panel === 'sequence_track' ? position === 'left' : position === 'bottom') return [];
      if (requests.has(panel) && requests.get(panel) !== position) return [];
      requests.set(panel, position);
    }
    return Array.from(requests, ([panel, position]) => ({ panel, position }));
  }

  function workspaceAction(value) {
    const text = maskQuoted(value)
      .normalize('NFKC')
      .trim()
      .replace(/^(?:(?:por favor|s['’]il vous plaît|пожалуйста|من فضلك)[\s,،]+)+/iu, '');
    if (isInstructional(value) || isNegative(value)) return null;
    const bareCommand = bareWorkspaceCommand(value);
    if (bareCommand) return bareCommand;
    const unscoped = normalizeChinese(text).replace(chineseLead, '');
    const chineseText = unscoped.replace(
      /^在(?:当前|这个|本)(?:基因组(?:标签页|页签)?|标签页|页签|视图)(?:中|内|里)\s*[，,]?\s*(?=(?:新建|创建|打开|切换|转到|激活).*?视图)/,
      ''
    );
    if (chineseText !== unscoped && /[?？]|吗|是否|会不会|能不能/.test(chineseText)) return null;
    const command = chineseText.replace(/^please\s+/i, '');
    if (isRestrictionDisplayAction(value)) return 'toggle_track';
    if (
      /^(?:are\s+(?:the\s+)?(?:restriction\s+sites?|restriction\s+enzymes?|enzymes?)\s+(?:currently\s+)?(?:visible|shown|hidden|displayed)|(?:check|show|get)\s+(?:the\s+)?restriction[-\s]+site\s+(?:overlay\s+)?visibility)\b/i.test(command) ||
      /^(?:查看|检查|显示)(?:当前)?酶切位点(?:是否显示|的?显示状态)/.test(command)
    ) {
      return 'get_track_status';
    }
    if (
      /^(?:(?:get|show|check)\s+(?:me\s+)?(?:the\s+)?|what(?:'s|\s+is)\s+the\s+)?(?:(?:current|active)\s+)?(?:genome\s+)?tab\s+(?:status|state)\b/i.test(command) ||
      /^(?:查看|获取|显示)?(?:当前|活动)(?:基因组)?(?:标签页|页签)(?:的)?状态/.test(command)
    ) {
      return 'get_current_state';
    }
    if (/\btabs?\b|标签页|页签/i.test(command) && !/(?:analysis|settings|分析|设置)\s*(?:tabs?|标签页)/i.test(command)) {
      if (/^(?:close\b|关闭)|^(?:把|将).*?关闭/i.test(command)) return 'close_genome_tab';
      if (/^(?:detach\b|separate\b|分离|拆出)|^(?:把|将|移动|move\b).*?(?:独立窗口|分离|新窗口|(?:own|new|separate) window)/i.test(command)) {
        return 'detach_genome_tab';
      }
      if (/^(?:move\b|reorder\b|移动|调整|重新排列|排序)|^(?:把|将).*?(?:移到|移动|放到|调到|调整)/i.test(command)) {
        return 'reorder_genome_tabs';
      }
    }
    if (/plasmid|质粒/i.test(command)) {
      if (/^(?:export\b|save\b|导出|保存)|^(?:把|将).*?导出/i.test(command) && /map|svg|png|图谱|图像|地图/i.test(command)) {
        return 'export_plasmid_map';
      }
      if (/^(?:open\b|show\b|display\b|打开|显示|查看|进入)/i.test(command) && /analysis|分析/i.test(command)) {
        return 'open_plasmid_analysis';
      }
    }
    if (
      /^(?:(?:新建|创建|添加)(?:一个|个|新的?|的|基因组|\s)*|(?:打开|在).*?新(?:的|基因组|\s)*)(?:标签页|页签|tab\b)/i.test(chineseText) ||
      /^(?:please\s+)?(?:(?:open|load|import|create|add)\b.*?\bnew\s+(?:genome\s+)?tabs?|create\s+.*?\btabs?|new\s+(?:genome\s+)?tab)\b/i.test(text)
    ) return 'create_genome_tab';
    if (
      /^(?:切换|转到|进入|打开|显示|返回|退出|关闭|改为|恢复).*?(?:plasmid|质粒|genome|基因组|常规|普通|标准)\s*(?:视图|模式|图谱|地图|map|view|mode)/i.test(chineseText) ||
      /^(?:please\s+)?(?:switch|change|open|show|return|go|enter|exit|close|restore|use)\b.*?\b(?:plasmid|genome|standard|normal)\s+(?:view|mode|map|tracks)\b/i.test(text)
    ) return 'set_display_mode';
    const chinese = chineseWorkspaceActions.find(([, pattern]) => pattern.test(chineseText));
    if (chinese) return chinese[0];
    if (
      /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(text) &&
      !/(?:ください|下さい|お願いします|해요|주세요|주십시오|세요)\s*[。.！!？?]*$/u.test(text)
    ) {
      return null;
    }
    const action = workspaceActions.find(
      ([, verb, target, extra]) => verb.test(text) && target.test(text) && (!extra || extra.test(text))
    );
    return action?.[0] || null;
  }

  // Retrieval hints only. Neither a reference nor a continuation authorizes
  // a tool call or carries a previous target into the current turn.
  function isExplanation(value) {
    const text = normalizeChinese(maskQuoted(value)).trim();
    return (
      /^(?:(?:请问|请解释(?:一下)?|解释一下)\s*)?(?:为什么|为何|怎么回事)|^(?:please\s+)?(?:why\b|explain\s+why\b)/i.test(
        text
      ) &&
      !/(?:[,，。;；？?]|然后|并且?|接着|\bthen\b|\band\b)\s*(?:请|帮我|再|打开|执行|导出|保存|修改|创建|删除|运行|(?:please\s+)?(?:open|run|export|save|change|create|delete)\b)/i.test(
        text
      )
    );
  }

  function isWorkflowContinuation(value) {
    const text = normalizeChinese(maskQuoted(value)).trim();
    if (text.length > 160 || isNegative(text) || /[?？]/.test(text)) return false;
    return (
      /^(?:请|帮我|请帮我)?(?:用|按|使用|沿用)(?:这|那|同一|相同|上次|之前).{0,24}?(?:方案|方法|流程|设置|参数).{0,16}?(?:构建|生成|创建|重做|再做|再跑|重新)/.test(
        text
      ) ||
      /^(?:please\s+)?(?:(?:do|make|build|create|generate|run)\s+(?:it again|another one|(?:a\s+)?new version)\b|(?:use|using)\s+(?:this|that|the same|the previous)\s+(?:method|workflow|configuration|settings)\b)/i.test(
        text
      )
    );
  }

  function isInstructional(value) {
    const text = normalizeChinese(maskQuoted(value)).trim();
    return chineseInstruction.test(text) || foreignInstruction.test(text);
  }

  function isNegative(value) {
    return negative.test(normalizeChinese(maskQuoted(value)));
  }

  function hasNonEnglishText(value) {
    const text = maskQuoted(value).replace(technicalValue, '').normalize('NFKC');
    return (
      /[^\p{ASCII}]/u.test(text.replace(/[^\p{L}\p{M}]/gu, '')) ||
      /\b(?:abre|cierra|guarda|muestra|archivo|listado|actualmente|por favor|puedes|fichier|onglet|ouvre|ferme|affiche|enregistre|peux-tu|bitte|salva|chiudi|apri|arquivo|janela|feche|exporte|exporta|esporta)\b/i.test(
        text
      )
    );
  }

  function maskTranslationValues(value) {
    return String(value || '')
      .replace(quoted, ' [value] ')
      .replace(technicalValue, ' [value] ');
  }

  // Match an explicit instruction, not a quoted phrase or "no tools are installed".
  function forbidsTools(value) {
    const text = normalizeChinese(maskQuoted(value));
    return /\b(?:no tools|without (?:calling|using) (?:any )?tools|(?:do not|don't|never) (?:call|use) (?:any )?tools)(?=\s*(?:$|[,.!;，。！；]))/iu.test(text) ||
      /(?:不要|不得|禁止|无需|不使用|不调用)(?:调用|使用)?(?:任何)?工具(?=\s*(?:$|[,.!;，。！；]))/u.test(text);
  }

  // Exclusions are local to the request. A prior design can be recalled from
  // either store, so exclude both for an explicit fresh-design instruction.
  function recallExclusions(value) {
    const text = normalizeChinese(maskQuoted(value));
    const clauses = text.split(/[，,。！？；.!?;\n]/u).filter(clause =>
      /(?:忽略|不要(?:使用|参考|引用|检索|读取|调用)?|禁止使用|不(?:使用|参考|引用|检索|读取)|排除)|\b(?:ignore|exclude|without|do not use|don't use|do not reference|do not recall|skip)\b/i.test(clause)
    );
    const fresh = clauses.some(c => /(?:已有|以往|历史|之前|旧|原有).{0,12}?(?:设计|方案)|\b(?:previous|existing|old|prior|past)\s+(?:\w+\s+){0,3}designs?\b/i.test(c));
    return {
      knowledge: fresh || clauses.some(c => /知识库|知識庫|\b(?:knowledge[ -]?base|kb)\b/i.test(c)),
      memory: fresh || clauses.some(c => /记忆|記憶|\b(?:memory|memories)\b/i.test(c)),
      history: fresh,
    };
  }

  function pluginLookupOnly(value) {
    const text = normalizeChinese(maskQuoted(value));
    const plugins = /\b(?:list|inspect|show|check|find|apply)\b.*?\b(?:plugins?|plug-ins?|track presets?)\b|(?:列出|查看|检查|查找|应用).*?(?:插件|轨道预设)/iu;
    const documents = /\b(?:read|document|file|markdown|notes?|manual|readme|documentation|project|report|contents?)s?\b|读取|文档|文件|项目|说明书|报告/iu;
    return plugins.test(text) && !documents.test(text) && !/\.(?:md|txt|pdf|docx?)\b/i.test(value);
  }

  return {
    recallExclusions,
    forbidsTools,
    pluginLookupOnly,
    localizedSequence,
    maskQuoted,
    normalizeChinese,
    stripChineseLead: text => text.replace(chineseLead, ''),
    splitOutsideQuotes,
    bareWorkspaceCommand,
    panelPlacementRequests,
    workspaceAction,
    isRestrictionDisplayAction,
    mentionsGenomeFile,
    joinNewTabLoad,
    isInstructional,
    isExplanation,
    isWorkflowContinuation,
    isNegative,
    hasNonEnglishText,
    maskTranslationValues,
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = RequestLanguage;
