'use strict';
// @ts-check

/**
 * Shared PDF Protocol Recognition & Structured Extraction Engine.
 *
 * Parses text extracted from commercial kit manuals, enzyme datasheets, and
 * laboratory SOP PDFs (English & Chinese) into validated CodeXomics protocol
 * definitions (`src/shared/protocol-schema.js`).
 *
 * Pure computation (zero DOM / Electron / fs dependencies) so it runs in both
 * the main process (IPC import), renderer (AI merge & preview), and Node tests.
 */

const Schema =
  typeof window !== 'undefined' && window.ProtocolSchema
    ? window.ProtocolSchema
    : require('./protocol-schema');

const MAX_AI_PDF_CHARS = 24000;
const MAX_PROCEDURE_STEPS = 25;
const MAX_COMPONENTS = 24;

/**
 * Curated molecular biology / wet-lab vendor dictionary (English + Chinese).
 * Each entry carries canonical display name, slug, primary brand patterns,
 * domain patterns, and characteristic product-line patterns.
 */
const VENDOR_CATALOG = Object.freeze([
  {
    vendor: 'NEB',
    slug: 'neb',
    brandPatterns: [/\bnew\s+england\s+biolabs\b/i, /\bneb\b/i, /纽英伦生物/i],
    domainPatterns: [/\bneb\.com\b/i],
    productPatterns: [
      /\bq5\s+high-fidelity\b/i,
      /\bnebuilder\b/i,
      /\brcutsmart\b/i,
      /\bcutsmart\b/i,
      /\bonetaq\b/i,
      /\bneb\s+5-alpha\b/i,
      /\bmonarch\b/i,
      /\bluna\s+(?:universal|onestep)\b/i,
      /\bbsai-hf\s*v?2\b/i,
    ],
    catalogPattern: /\b(?:M|E|R|B|C|N|T)\d{4}[SLH]?\b/,
  },
  {
    vendor: 'Vazyme',
    slug: 'vazyme',
    brandPatterns: [/\bvazyme\b/i, /诺唯赞/i, /南京诺唯赞/i],
    domainPatterns: [/vazyme(?:biotech)?\.com/i],
    productPatterns: [
      /\bphanta\s+(?:max|flash|uc)\b/i,
      /\bclonexpress\b/i,
      /\bmut\s+express\b/i,
      /\bexnase\b/i,
      /\bchamq\b/i,
      /\bhiscript\b/i,
      /\baceq\b/i,
      /\bfastpure\b/i,
    ],
    catalogPattern: /\b(?:P5|P2|C1|C2|DC|RC|R2|R3|Q3|Q7)\d{2}(?:-\d{2})?\b/,
  },
  {
    vendor: 'Takara',
    slug: 'takara',
    brandPatterns: [/\btakara\b/i, /\bclontech\b/i, /宝生物/i, /宝日医/i],
    domainPatterns: [/takarabio\.com/i, /takarabiomed\.com/i],
    productPatterns: [
      /\bprimestar\b/i,
      /\bin-fusion\b/i,
      /\bquickcut\b/i,
      /\bmightyamp\b/i,
      /\bpremix\s+taq\b/i,
      /\btb\s+green\b/i,
      /\bstellar\s+competent\b/i,
    ],
    catalogPattern: /\b(?:R0\d{2}[A-Z]?|RR\d{3}[A-Z]?|63\d{4})\b/,
  },
  {
    vendor: 'Thermo Fisher',
    slug: 'thermo',
    brandPatterns: [
      /\bthermo\s*fisher\b/i,
      /\bthermo\s+scientific\b/i,
      /\binvitrogen\b/i,
      /\bapplied\s+biosystems\b/i,
      /\bfermentas\b/i,
      /赛默飞/i,
    ],
    domainPatterns: [/thermofisher\.com/i, /invitrogen\.com/i],
    productPatterns: [
      /\bfastdigest\b/i,
      /\bdreamtaq\b/i,
      /\bplatinum\s+(?:superfi|ii|taq)\b/i,
      /\bsuperscript\b/i,
      /\bclonase\b/i,
      /\btop10\b/i,
      /\btopo\s+ta\b/i,
      /\bgenejet\b/i,
    ],
    catalogPattern: /\b(?:FD\d{4}|EP\d{4}|K0\d{3}|1\d{4}[-\d]*)\b/,
  },
  {
    vendor: 'QIAGEN',
    slug: 'qiagen',
    brandPatterns: [/\bqiagen\b/i, /凯杰/i],
    domainPatterns: [/qiagen\.com/i],
    productPatterns: [/\bqiaprep\b/i, /\bqiaquick\b/i, /\brneasy\b/i, /\bdneasy\b/i, /\bhotstartaq\b/i, /\balltaq\b/i],
    catalogPattern: /\b(?:27\d{3}|28\d{3}|69\d{3}|74\d{3})\b/,
  },
  {
    vendor: 'Agilent',
    slug: 'agilent',
    brandPatterns: [/\bagilent\b/i, /\bstratagene\b/i, /安捷伦/i],
    domainPatterns: [/agilent\.com/i],
    productPatterns: [/\bquikchange\b/i, /\bherculase\b/i, /\bpfuultra\b/i, /\bpfuturbo\b/i, /\bxl10-gold\b/i],
    catalogPattern: /\b2[01]\d{4}\b/,
  },
  {
    vendor: 'TransGen',
    slug: 'transgen',
    brandPatterns: [/\btransgen\b/i, /全式金/i],
    domainPatterns: [/transgen\.com/i],
    productPatterns: [/\bfastpfu\b/i, /\btransstart\b/i, /\beasytaq\b/i, /\bpeasy\b/i, /\btranszol\b/i],
    catalogPattern: /\b(?:AP|AS|AT|CU|ET|EM)\d{3}(?:-\d{2})?\b/,
  },
  {
    vendor: 'Yeasen',
    slug: 'yeasen',
    brandPatterns: [/\byeasen\b/i, /翌圣/i],
    domainPatterns: [/yeasen\.com/i],
    productPatterns: [/\bhieff\b/i, /\bhifair\b/i, /\bcanace\b/i],
    catalogPattern: /\b1\d{4}ES\d{2}\b/,
  },
  {
    vendor: 'Tiangen',
    slug: 'tiangen',
    brandPatterns: [/\btiangen\b/i, /天根/i],
    domainPatterns: [/tiangen\.com/i],
    productPatterns: [/\btianprep\b/i, /\btiangel\b/i, /\btianamp\b/i, /\bsuperreal\b/i],
    catalogPattern: /\b(?:DP|KT|FP|ET|RK)\d{3}\b/,
  },
  {
    vendor: 'Promega',
    slug: 'promega',
    brandPatterns: [/\bpromega\b/i, /普洛麦格/i],
    domainPatterns: [/promega\.com/i],
    productPatterns: [/\bgotaq\b/i, /\bwizard\s+(?:sv|plus)\b/i, /\bpureyield\b/i, /\bpgem-t\b/i],
    catalogPattern: /\b[A-Z]\d{4}\b/,
  },
  {
    vendor: 'Bio-Rad',
    slug: 'biorad',
    brandPatterns: [/\bbio-rad\b/i, /伯乐/i],
    domainPatterns: [/bio-rad\.com/i],
    productPatterns: [/\bitaq\b/i, /\bssoadvanced\b/i, /\biscript\b/i, /\bprimepcr\b/i],
    catalogPattern: /\b17[02]\d{4}\b/,
  },
  {
    vendor: 'Roche',
    slug: 'roche',
    brandPatterns: [/\broche\b/i, /\bkapa\s+biosystems\b/i, /罗氏/i],
    domainPatterns: [/roche\.com/i],
    productPatterns: [/\bfaststart\b/i, /\blightcycler\b/i, /\bkapa\s+hifi\b/i],
    catalogPattern: /\b(?:KK\d{4}|0\d{10})\b/,
  },
  {
    vendor: 'Sigma-Aldrich',
    slug: 'sigma',
    brandPatterns: [/\bsigma-aldrich\b/i, /\bmilliporesigma\b/i, /\bmerck\s+kgaa\b/i, /西格玛/i, /默克/i],
    domainPatterns: [/sigmaaldrich\.com/i, /merckmillipore\.com/i],
    productPatterns: [/\bjumpstart\b/i, /\bredextract\b/i],
    catalogPattern: null,
  },
  {
    vendor: 'Toyobo',
    slug: 'toyobo',
    brandPatterns: [/\btoyobo\b/i, /东洋纺/i],
    domainPatterns: [/toyobo-global\.com/i],
    productPatterns: [/\bkod\s+(?:one|fx|plus|neo)\b/i, /\brevertra\s+ace\b/i],
    catalogPattern: /\bKMM-\d{3}\b/,
  },
  {
    vendor: 'Sangon',
    slug: 'sangon',
    brandPatterns: [/\bsangon\b/i, /生工生物/i, /上海生工/i],
    domainPatterns: [/sangon\.com/i],
    productPatterns: [],
    catalogPattern: /\bB\d{6}\b/,
  },
  {
    vendor: 'Novoprotein',
    slug: 'novoprotein',
    brandPatterns: [/\bnovoprotein\b/i, /近岸蛋白/i],
    domainPatterns: [/novoprotein\.com/i],
    productPatterns: [/\bnovorec\b/i, /\bnovostart\b/i],
    catalogPattern: /\bNR\d{3}\b/,
  },
  {
    vendor: 'ABclonal',
    slug: 'abclonal',
    brandPatterns: [/\babclonal\b/i, /爱博泰克/i],
    domainPatterns: [/abclonal\.com/i],
    productPatterns: [/\babscript\b/i, /\bmultif\s+seamless\b/i],
    catalogPattern: /\bRK\d{5}\b/,
  },
  {
    vendor: 'Zymo Research',
    slug: 'zymo',
    brandPatterns: [/\bzymo\s+research\b/i],
    domainPatterns: [/zymoresearch\.com/i],
    productPatterns: [/\bzymopure\b/i, /\bzyppy\b/i, /\bzymoclean\b/i],
    catalogPattern: /\b[DEZR]\d{4}\b/,
  },
  {
    vendor: 'GenScript',
    slug: 'genscript',
    brandPatterns: [/\bgenscript\b/i, /金斯瑞/i],
    domainPatterns: [/genscript\.com/i],
    productPatterns: [],
    catalogPattern: null,
  },
  {
    vendor: 'IDT',
    slug: 'idt',
    brandPatterns: [/\bintegrated\s+dna\s+technologies\b/i, /\bidt\b/i],
    domainPatterns: [/idtdna\.com/i],
    productPatterns: [/\bgblocks\b/i, /\balt-r\b/i],
    catalogPattern: null,
  },
  {
    vendor: 'Beyotime',
    slug: 'beyotime',
    brandPatterns: [/\bbeyotime\b/i, /碧云天/i],
    domainPatterns: [/beyotime\.com/i],
    productPatterns: [],
    catalogPattern: /\bD\d{4}\b/,
  },
  {
    vendor: 'Solarbio',
    slug: 'solarbio',
    brandPatterns: [/\bsolarbio\b/i, /索莱宝/i],
    domainPatterns: [/solarbio\.com/i],
    productPatterns: [],
    catalogPattern: null,
  },
  {
    vendor: 'Macherey-Nagel',
    slug: 'mn',
    brandPatterns: [/\bmacherey-nagel\b/i],
    domainPatterns: [/mn-net\.com/i],
    productPatterns: [/\bnucleospin\b/i, /\bnucleobond\b/i],
    catalogPattern: null,
  },
]);

/**
 * Category scoring rules (English + Chinese).
 */
const CATEGORY_RULES = Object.freeze({
  pcr_polymerase: {
    strong: [
      /\b(?:high-fidelity|proofreading|hot\s*start)\s+(?:dna\s+)?polymerase\b/i,
      /\bpcr\s+master\s+mix\b/i,
      /\bthermocycling\s+conditions\b/i,
      /\binitial\s+denaturation\b/i,
      /\b(?:q5|phusion|onetaq|phanta|primestar|dreamtaq|fastpfu|kod\s+one|gotaq|platinum\s+superfi)\b/i,
      /高保真\s*(?:dna\s*)?聚合酶/i,
      /pcr\s*(?:预混液|扩增体系|反应程序|聚合酶)/i,
      /预变性.*变性.*退火.*延伸/s,
    ],
    medium: [
      /\bpcr\b/i,
      /\bpolymerase\b/i,
      /\bdenaturation\b/i,
      /\bannealing\b/i,
      /\bextension\b/i,
      /\bamplicon\b/i,
      /\b(?:sec|s|min)\s*\/\s*kb\b/i,
      /退火|延伸|扩增|聚合酶/i,
    ],
  },
  cloning_assembly: {
    strong: [
      /\b(?:nebuilder|gibson\s+assembly|in-fusion|clonexpress|golden\s+gate|gateway\s+(?:bp|lr)\s+clonase)\b/i,
      /\bseamless\s+(?:cloning|assembly)\b/i,
      /\bhomologous\s+recombination\s+(?:cloning|kit)\b/i,
      /\bmultifragment\s+assembly\b/i,
      /\bexnase\b/i,
      /无缝克隆|一步克隆|同源重组克隆|多片段重组/i,
    ],
    medium: [
      /\blinearized\s+vector\b/i,
      /\boverlap\s+(?:length|region|sequence)\b/i,
      /\bvector\s*:\s*insert\b/i,
      /\binsert\s*:\s*vector\b/i,
      /\bisothermal\s+assembly\b/i,
      /线性化载体|同源臂|重组反应|无缝组装/i,
    ],
  },
  restriction_digest: {
    strong: [
      /\brestriction\s+(?:enzyme|endonuclease|digest(?:ion)?)\b/i,
      /\b(?:rcutsmart|cutsmart|fastdigest|quickcut)\b/i,
      /\bt4\s+dna\s+ligase\b/i,
      /\bsticky[- ]end\s+ligation\b/i,
      /\bdouble\s+digest\b/i,
      /限制性内切酶|双酶切|快速酶切|t4\s*dna\s*连接酶/i,
    ],
    medium: [
      /\bdigestion\b/i,
      /\bligation\b/i,
      /\bligase\b/i,
      /\bheat\s+inactivat/i,
      /\bstar\s+activity\b/i,
      /酶切体系|连接体系|失活/i,
    ],
  },
  mutagenesis: {
    strong: [
      /\bsite-directed\s+mutagenesis\b/i,
      /\b(?:quikchange|kld\s+enzyme\s+mix|mut\s+express)\b/i,
      /\bpoint\s+mutation\b/i,
      /定点突变|点突变试剂盒/i,
    ],
    medium: [/\bmutagenesis\b/i, /\bmutant\s+strand\b/i, /\bdpni\s+digest/i, /\bkld\b/i, /突变引物|突变体/i],
  },
  crispr_oligo: {
    strong: [
      /\b(?:sgrna|grna|crispr|cas9)\b/i,
      /\boligo(?:nucleotide)?\s+(?:annealing|duplex|cloning)\b/i,
      /\bshrna\s+cloning\b/i,
      /\bt4\s+pnk\b/i,
      /sgrna|寡核苷酸退火|引物退火克隆/i,
    ],
    medium: [/\bspacer\b/i, /\bguide\s+rna\b/i, /\bphosphorylation\b/i, /\bbbsi\b/i, /磷酸化|向导\s*rna/i],
  },
  transformation_screening: {
    strong: [
      /\bchemical\s+transformation\b/i,
      /\bcompetent\s+cells?\b/i,
      /\bheat\s+shock\b/i,
      /\belectroporation\b/i,
      /\bcolony\s+pcr\b/i,
      /\bsanger\s+sequencing\b/i,
      /感受态细胞|热激转化|电击转化|菌落\s*pcr|大肠杆菌转化/i,
    ],
    medium: [/\bsoc\s+(?:medium|outgrowth)\b/i, /\blb[- ]agar\b/i, /\btransform(?:ation)?\b/i, /涂板|复苏培养基|单菌落/i],
  },
});

function cleanLine(line) {
  return String(line || '')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripPageMarkers(text) {
  return String(text || '').replace(/^\s*\[Page\s+\d+\]\s*$/gim, '').trim();
}

function extractLines(text) {
  return String(text || '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map(cleanLine)
    .filter(Boolean);
}

/**
 * Identify the vendor/company from PDF text and file name.
 * Weights page-1 / header / URL / filename matches much higher than incidental mentions.
 */
function detectVendor(text, fileName = '') {
  const full = String(text || '');
  const head = full.slice(0, 1800);
  const tail = full.length > 1800 ? full.slice(-1200) : '';
  const fname = String(fileName || '').replace(/[_]+/g, ' ');

  let best = { vendor: null, slug: 'custom', score: 0, matchedSignals: [] };

  for (const entry of VENDOR_CATALOG) {
    let score = 0;
    const signals = [];

    for (const re of entry.domainPatterns || []) {
      if (re.test(head) || re.test(tail)) {
        score += 12;
        signals.push(`domain:${entry.vendor}`);
      } else if (re.test(full)) {
        score += 6;
        signals.push(`domain:${entry.vendor}`);
      }
    }

    for (const re of entry.brandPatterns || []) {
      if (re.test(fname)) {
        score += 10;
        signals.push(`filename:${entry.vendor}`);
      }
      if (re.test(head)) {
        score += 10;
        signals.push(`header:${entry.vendor}`);
      }
      if (re.test(tail)) {
        score += 5;
        signals.push(`footer:${entry.vendor}`);
      }
      const globalRe = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
      const matches = full.match(globalRe);
      if (matches && matches.length > 0) {
        score += Math.min(8, matches.length * 2);
        signals.push(`brand×${matches.length}`);
      }
    }

    for (const re of entry.productPatterns || []) {
      if (re.test(head) || re.test(fname)) {
        score += 8;
        signals.push(`product:${re.source}`);
      } else if (re.test(full)) {
        score += 4;
        signals.push(`product:${re.source}`);
      }
    }

    if (entry.catalogPattern && (entry.catalogPattern.test(head) || entry.catalogPattern.test(fname))) {
      score += 4;
      signals.push('catalog_format');
    }

    if (score > best.score) {
      best = { vendor: entry.vendor, slug: entry.slug, score, matchedSignals: signals };
    }
  }

  if (best.vendor && best.score >= 4) {
    return {
      vendor: best.vendor,
      slug: best.slug,
      confidence: best.score >= 12 ? 'high' : best.score >= 7 ? 'medium' : 'low',
      matchedSignals: best.matchedSignals,
    };
  }

  // Fallback: detect copyright / manufacturer / Chinese company declarations
  const fallbackPatterns = [
    /(?:©|Copyright\s*(?:\(c\))?)\s*(?:\d{4}(?:\s*[-–]\s*\d{4})?\s+)?([A-Z][A-Za-z0-9&.,\-\s]{2,48}?)(?:\.|,\s*Inc|,\s*Ltd|All\s+rights|\n|$)/i,
    /(?:Manufactured\s+by|Supplier|Manufacturer|Vendor)\s*[:：]\s*([^\n.;]{2,60})/i,
    /(?:生产商|生产企业|厂家|品牌|公司)\s*[:：]\s*([^\n。；]{2,40})/,
  ];
  for (const re of fallbackPatterns) {
    const m = re.exec(full);
    if (m && m[1]) {
      const candidate = cleanLine(m[1]).replace(/\b(?:All\s+rights\s+reserved|Inc\.?|Ltd\.?|Co\.?)\b/gi, '').trim();
      if (candidate.length >= 2 && candidate.length <= 50) {
        return {
          vendor: candidate,
          slug: Schema.normalizeProtocolId(candidate) || 'custom',
          confidence: 'low',
          matchedSignals: ['fallback_declaration'],
        };
      }
    }
  }

  return { vendor: 'Custom', slug: 'custom', confidence: 'none', matchedSignals: [] };
}

/**
 * Extract catalog / product number from PDF text or filename.
 */
function detectCatalogNumber(text, fileName = '', vendorSlug = '') {
  const full = String(text || '');
  const head = full.slice(0, 2500);
  const normalizedFileName = String(fileName || '').replace(/[_]+/g, ' ');
  const cleanedTokens = [];

  const isPlausibleCatalog = token => {
    const t = String(token || '').trim().replace(/[.,;:)\]]+$/, '');
    if (t.length < 3 || t.length > 24) return false;
    if (!/\d/.test(t)) return false;
    if (/^(?:19|20)\d{2}$/.test(t)) return false; // year
    if (/^\d+(?:°C|℃|µL|uL|mL|ng|bp|kb|min|sec|rpm)$/i.test(t)) return false;
    if (/^(?:v?\d+\.\d+(?:\.\d+)?|rev\.?\s*\d+)$/i.test(t)) return false; // version
    return true;
  };

  // 1. Explicit labeled catalog numbers (highest precision)
  const explicitPatterns = [
    /(?:Cat(?:alog)?\.?\s*(?:No\.?|Number|#)|Order\s*(?:No\.?|#)|Product\s*(?:No\.?|Code|#)|REF)\s*[:#：]?\s*([A-Z0-9][A-Z0-9._-]{2,20}(?:\s*[/,]\s*[A-Z0-9][A-Z0-9._-]{2,20}){0,2})/gi,
    /(?:货号|产品编号|订货号|目录号)\s*[:#：]?\s*([A-Z0-9][A-Z0-9._-]{2,20}(?:\s*[/,、]\s*[A-Z0-9][A-Z0-9._-]{2,20}){0,2})/gi,
  ];
  for (const re of explicitPatterns) {
    let m;
    while ((m = re.exec(head)) !== null) {
      const parts = m[1]
        .split(/\s*[/,、]\s*/)
        .map(p => p.trim().replace(/[.,;:)\]]+$/, ''))
        .filter(isPlausibleCatalog);
      for (const p of parts) {
        if (!cleanedTokens.includes(p)) cleanedTokens.push(p);
      }
      if (cleanedTokens.length >= 2) break;
    }
    if (cleanedTokens.length > 0) break;
  }

  if (cleanedTokens.length > 0) {
    return cleanedTokens.slice(0, 2).join(' / ');
  }

  // 2. Vendor-specific catalog pattern in header or filename
  const vendorEntry = VENDOR_CATALOG.find(v => v.slug === vendorSlug);
  if (vendorEntry?.catalogPattern) {
    const globalRe = new RegExp(vendorEntry.catalogPattern.source, 'g');
    const searchPool = `${normalizedFileName}\n${head}`;
    let m;
    while ((m = globalRe.exec(searchPool)) !== null) {
      if (isPlausibleCatalog(m[0]) && !cleanedTokens.includes(m[0])) {
        cleanedTokens.push(m[0]);
      }
      if (cleanedTokens.length >= 2) break;
    }
    if (cleanedTokens.length > 0) return cleanedTokens.join(' / ');
  }

  // 3. Common NEB/Vazyme/Takara/Thermo style code in filename
  const fnMatch = /\b((?:M|E|R|B|C|N)\d{4}[SLH]?|(?:P5|C1|C2|DC)\d{2}(?:-\d{2})?|FD\d{4}|63\d{4}|1\d{4}ES\d{2})\b/i.exec(
    normalizedFileName
  );
  if (fnMatch && isPlausibleCatalog(fnMatch[1])) {
    return fnMatch[1].toUpperCase();
  }

  return '';
}

/**
 * Extract protocol title & short name from PDF header lines or filename.
 */
function detectTitle(text, fileName = '', vendor = '') {
  const lines = extractLines(stripPageMarkers(text)).slice(0, 25);
  const boilerplateOnly =
    /^(?:user\s+manual|instruction\s+manual|product\s+(?:manual|information|sheet)|protocol|handbook|quick\s+protocol|technical\s+bulletin|datasheet|使用说明书|产品说明书|操作手册|实验方案|rev\.?\s*[\d.]+|version\s*[\d.]+|cat\.?\s*no\.?.*|货号.*|www\..*|https?:\/\/.*|\d+\s*$|page\s+\d+.*)$/i;

  const stripBoilerplate = raw =>
    cleanLine(raw)
      .replace(/^(?:protocol\s+for|manual\s+for|user\s+manual\s*[-:–—]?|instruction\s+manual\s*[-:–—]?)\s*/i, '')
      .replace(
        /\s*(?:[-–—|]\s*)?(?:user\s+manual|instruction\s+manual|product\s+manual|handbook|quick\s+protocol|technical\s+manual|使用说明书|产品说明书|操作手册)\s*$/i,
        ''
      )
      .replace(/\s*\(?(?:Rev\.?|Ver\.?|Version)\s*[\d.]+\)?\s*$/i, '')
      .trim();

  let chosen = '';
  for (const line of lines) {
    if (line.length < 5 || line.length > 140) continue;
    if (boilerplateOnly.test(line)) continue;
    if (/^(?:©|copyright|for\s+research\s+use\s+only|仅供科研使用|store\s+at|storage|保存条件|储存条件)/i.test(line)) {
      continue;
    }
    if (/^(?:table\s+of\s+contents|contents|目录|introduction|overview|description|产品简介)$/i.test(line)) {
      continue;
    }
    // Skip lines that are purely a vendor name alone (prefer the next product title line)
    if (vendor && line.toLowerCase() === vendor.toLowerCase()) continue;

    const cleaned = stripBoilerplate(line);
    if (cleaned.length >= 4) {
      chosen = cleaned;
      break;
    }
  }

  if (!chosen && fileName) {
    chosen = stripBoilerplate(
      String(fileName)
        .replace(/\.pdf$/i, '')
        .replace(/[_]+/g, ' ')
        .replace(/\s+/g, ' ')
    );
  }

  if (!chosen) chosen = 'Imported Protocol';

  // Prefix vendor if missing and vendor is known & not Custom
  let fullName = chosen;
  if (vendor && vendor !== 'Custom' && !fullName.toLowerCase().includes(vendor.toLowerCase())) {
    // Also check if Chinese brand name is already present
    const vendorEntry = VENDOR_CATALOG.find(v => v.vendor === vendor);
    const hasBrand = vendorEntry?.brandPatterns?.some(re => re.test(fullName));
    if (!hasBrand) {
      fullName = `${vendor} ${fullName}`;
    }
  }

  const shortName = fullName.length > 42 ? `${fullName.slice(0, 39).trim()}…` : fullName;
  return { name: fullName, shortName };
}

/**
 * Score and classify protocol into one of the 6 VALID_CATEGORIES + subcategory.
 */
function detectCategory(text, title = '', fileName = '') {
  const full = String(text || '');
  const head = `${String(fileName || '').replace(/[_]+/g, ' ')}\n${title}\n${full.slice(0, 2000)}`;
  const scores = {};

  for (const [cat, rules] of Object.entries(CATEGORY_RULES)) {
    let score = 0;
    for (const re of rules.strong) {
      if (re.test(head)) score += 10;
      else if (re.test(full)) score += 5;
    }
    for (const re of rules.medium) {
      if (re.test(head)) score += 3;
      else if (re.test(full)) score += 1;
    }
    scores[cat] = score;
  }

  let bestCat = 'pcr_polymerase';
  let bestScore = -1;
  for (const [cat, sc] of Object.entries(scores)) {
    if (sc > bestScore) {
      bestScore = sc;
      bestCat = cat;
    }
  }

  let subcategory = '';
  if (bestCat === 'pcr_polymerase') {
    if (/high-fidelity|proofreading|高保真|phanta|q5|phusion|primestar|pfu|kod/i.test(head)) {
      subcategory = 'high_fidelity';
    } else if (/fast|rapid|quick|快速/i.test(head)) {
      subcategory = 'fast_pcr';
    } else {
      subcategory = 'routine_pcr';
    }
  } else if (bestCat === 'cloning_assembly') {
    if (/golden\s+gate|bsai|bsmbi|type\s+iis/i.test(head)) subcategory = 'golden_gate';
    else if (/gateway|clonase|attb|attp/i.test(head)) subcategory = 'gateway';
    else subcategory = 'seamless_assembly';
  } else if (bestCat === 'restriction_digest') {
    subcategory = /ligase|ligation|连接/i.test(full) ? 'double_digest_ligation' : 'restriction_digest';
  } else if (bestCat === 'mutagenesis') {
    subcategory = /kld/i.test(full) ? 'exponential_kld' : /quikchange/i.test(full) ? 'quikchange' : 'sdm';
  } else if (bestCat === 'crispr_oligo') {
    subcategory = 'sgrna_cloning';
  } else if (bestCat === 'transformation_screening') {
    if (/colony\s+pcr|菌落\s*pcr/i.test(head)) subcategory = 'colony_pcr';
    else if (/electroporation|电击转化/i.test(head)) subcategory = 'electroporation';
    else if (/sanger|测序/i.test(head)) subcategory = 'sequencing';
    else subcategory = 'transformation';
  }

  return {
    category: bestCat,
    subcategory,
    confidence: bestScore >= 10 ? 'high' : bestScore >= 4 ? 'medium' : 'low',
    scores,
  };
}

/**
 * Extract official product URL from PDF text when present.
 */
function detectOfficialUrl(text, vendorSlug = '') {
  const urls = String(text || '').match(/https?:\/\/[^\s)>"',]+/gi) || [];
  if (!urls.length) return '';
  const cleanUrl = u => u.replace(/[.,;:]+$/, '');
  const vendorEntry = VENDOR_CATALOG.find(v => v.slug === vendorSlug);
  if (vendorEntry?.domainPatterns?.length) {
    const matched = urls.find(u => vendorEntry.domainPatterns.some(re => re.test(u)));
    if (matched) return cleanUrl(matched);
  }
  return cleanUrl(urls[0]);
}

/**
 * Extract a concise protocol description from overview/introduction sections.
 */
function detectDescription(text, title, vendor, category) {
  const cleaned = stripPageMarkers(text);
  const sectionRe =
    /(?:^|\n)\s*(?:Description|Overview|Introduction|Product\s+Description|Summary|产品简介|产品概述|产品描述)\s*[:：]?\s*\n+([\s\S]{30,500}?)(?:\n\s*\n|\n\s*(?:Kit\s+Components|Components|Materials|Protocol|Procedure|Reaction|Storage|组分|试剂盒组成|保存条件|操作步骤))/i;
  const m = sectionRe.exec(cleaned);
  if (m && m[1]) {
    const para = cleanLine(m[1].replace(/\n+/g, ' '));
    if (para.length >= 25) {
      return para.length > 280 ? `${para.slice(0, 277).trim()}…` : para;
    }
  }
  const catName = Schema.PROTOCOL_CATEGORIES[category]?.name || category;
  return `${vendor && vendor !== 'Custom' ? `${vendor} ` : ''}${catName} protocol imported from PDF (${title}).`;
}

/**
 * Parse a time expression into seconds (or null).
 */
function parseDurationToSeconds(amountStr, unitStr) {
  const raw = String(amountStr || '').trim();
  // Take midpoint or upper bound for ranges like "15-30" or "2–5"
  const range = /^(\d+(?:\.\d+)?)\s*[-–~]\s*(\d+(?:\.\d+)?)$/.exec(raw);
  const val = range ? Number(range[2]) : Number(raw);
  if (!Number.isFinite(val) || val <= 0) return null;
  const u = String(unitStr || '').toLowerCase();
  if (/^(?:h|hr|hrs|hour|hours|小时)$/.test(u)) return Math.round(val * 3600);
  if (/^(?:m|min|mins|minute|minutes|分钟|分)$/.test(u)) return Math.round(val * 60);
  if (/^(?:s|sec|secs|second|seconds|秒)$/.test(u)) return Math.round(val);
  return null;
}

/**
 * Extract total reaction volume (µL) and extension speed (s/kb).
 */
function extractVolumeAndSpeed(text) {
  const full = String(text || '');
  let reactionVolumeUl = null;

  const volPatterns = [
    /(?:Total\s+(?:reaction\s+)?volume|Reaction\s+volume|Final\s+volume|总体积|反应总体积|反应体系)\s*[:：]?\s*(\d+(?:\.\d+)?)\s*(?:µl|μl|ul)\b/i,
    /(?:up\s+to|to\s+a\s+final\s+volume\s+of|补足至|加至|定容至)\s*(\d+(?:\.\d+)?)\s*(?:µl|μl|ul)\b/i,
    /\b(?:in\s+a\s+)?(\d+(?:\.\d+)?)\s*(?:µl|μl|ul)\s+(?:total\s+)?reaction(?:\s+volume)?\b/i,
  ];
  for (const re of volPatterns) {
    const m = re.exec(full);
    if (m) {
      const v = Number(m[1]);
      if (Number.isFinite(v) && v >= 5 && v <= 500) {
        reactionVolumeUl = v;
        break;
      }
    }
  }

  let extensionSecPerKb = null;
  const speedPatterns = [
    /(\d+(?:\.\d+)?(?:\s*[-–~]\s*\d+(?:\.\d+)?)?)\s*(sec(?:onds?)?|s|min(?:utes?)?|秒|分钟?)\s*\/\s*kb\b/i,
    /(?:extension\s+(?:rate|speed|time)|延伸速度|延伸时间)[^\n]{0,30}?(\d+(?:\.\d+)?(?:\s*[-–~]\s*\d+(?:\.\d+)?)?)\s*(sec(?:onds?)?|s|min(?:utes?)?|秒|分钟?)\s*(?:per\s*|\/\s*)kb\b/i,
  ];
  for (const re of speedPatterns) {
    const m = re.exec(full);
    if (m) {
      const sec = parseDurationToSeconds(m[1], m[2]);
      if (sec && sec >= 1 && sec <= 300) {
        extensionSecPerKb = sec;
        break;
      }
    }
  }

  return { reactionVolumeUl, extensionSecPerKb };
}

/**
 * Extract reaction mix components and fill-to-volume reagent from reaction tables/lines.
 */
function extractReactionComponents(text, fallbackVolumeUl = null) {
  const lines = extractLines(stripPageMarkers(text));
  const components = [];
  const seenNames = new Set();
  let fillToVolumeReagent = null;
  let detectedTotalVol = fallbackVolumeUl;

  const isMasterMixReagent = name =>
    /(?:master\s*mix|buffer|polymerase|enzyme|ligase|exnase|clonase|dntp|enhancer|kld|pnk|t4|recombinase|预混液|缓冲液|酶|连接酶)/i.test(
      name
    ) && !/(?:template|vector|insert|primer|dna\s+sample|模板|载体|目的片段|引物)/i.test(name);

  const detectRole = name => {
    if (/(?:linearized\s+vector|digested\s+vector|\bvector\b|线性化载体|载体\s*dna)/i.test(name)) return 'vector';
    if (/(?:insert\s+fragment|\binsert\b|pcr\s+fragment|目的片段|插入片段)/i.test(name)) return 'insert';
    return 'reagent';
  };

  // Focus on lines near reaction setup headings, or scan all lines if no heading found
  const setupHeaderRe =
    /(?:reaction\s+(?:setup|mix|components|system)|pcr\s+(?:reaction|mix|setup)|assembly\s+reaction|ligation\s+reaction|digestion\s+reaction|component\s+.*volume|反应体系|反应组分|体系配制|加样表)/i;

  let inTable = false;
  let linesSinceHeader = 0;

  const tryParseRow = line => {
    if (line.length < 4 || line.length > 160) return;
    if (/^(?:total|总计|合计|总体积|total\s+volume)/i.test(line)) {
      const mTot = /(\d+(?:\.\d+)?)\s*(?:µl|μl|ul)\b/i.exec(line);
      if (mTot && Number(mTot[1]) >= 5 && Number(mTot[1]) <= 500) {
        detectedTotalVol = Number(mTot[1]);
      }
      return;
    }

    // Water / diluent "to XX µL" / "up to XX µL" / "补足至 XX µL"
    const waterRe =
      /^(.{2,60}?(?:water|h2o|ddh2o|水)[^0-9]{0,20}?)\s*(?:to|up\s+to|补足至|加至|定容至)\s*(\d+(?:\.\d+)?)\s*(?:µl|μl|ul)\b/i;
    const wm = waterRe.exec(line);
    if (wm) {
      fillToVolumeReagent = cleanLine(wm[1]).replace(/[:：\-–]+$/, '').trim() || 'Nuclease-free Water';
      const v = Number(wm[2]);
      if (!detectedTotalVol && Number.isFinite(v) && v >= 5 && v <= 500) detectedTotalVol = v;
      return;
    }

    // Component with explicit volume: "<Name>  <num> µL  [finalConc]"
    const rowRe =
      /^([A-Za-z0-9\u4e00-\u9fff][^\t|]{1,70}?)\s+(?:[:：|]\s*)?(\d+(?:\.\d+)?)(?:\s*[-–~]\s*(\d+(?:\.\d+)?))?\s*(?:µl|μl|ul)\b(.*)$/i;
    const m = rowRe.exec(line);
    if (!m) return;

    const compName = cleanLine(m[1]).replace(/[:：\-–|]+$/, '').trim();
    // Skip prose sentences (e.g., "Add 2 µL of reaction to 50 µL competent cells")
    if (
      compName.length < 2 ||
      compName.length > 75 ||
      /^(?:step\s*\d|note|important|incubate|add\s+\d|mix\s+gently|thaw|transfer|pipette|place|heat|centrifuge|spin|注意|步骤|将|向|取|加入\s*\d)/i.test(
        compName
      )
    ) {
      return;
    }
    if (/^(?:component|reagent|item|组分|试剂)$/i.test(compName)) return;

    // If this row is actually water with "to XX"
    if (/(?:nuclease-free\s+water|deionized\s+water|sterile\s+water|ddh2o|h2o|灭菌水|无酶水)/i.test(compName)) {
      if (/\b(?:to|up\s+to)\b|补足至/i.test(line)) {
        fillToVolumeReagent = compName;
        return;
      }
    }

    const vol = Number(m[2]);
    if (!Number.isFinite(vol) || vol <= 0 || vol > 1000) return;

    const rest = cleanLine(m[4] || '').replace(/^[|,:;\s]+/, '');
    const finalConc = rest && rest.length <= 45 ? rest : '';

    const normKey = compName.toLowerCase();
    if (seenNames.has(normKey)) return;
    seenNames.add(normKey);

    const role = detectRole(compName);
    components.push({
      name: compName,
      volumeUl: vol,
      ...(finalConc ? { finalConc } : {}),
      ...(role !== 'reagent' ? { role } : {}),
      inMasterMix: isMasterMixReagent(compName),
    });
  };

  for (const line of lines) {
    if (setupHeaderRe.test(line)) {
      inTable = true;
      linesSinceHeader = 0;
      continue;
    }
    if (inTable) {
      linesSinceHeader++;
      if (
        linesSinceHeader > 28 ||
        /^(?:thermocycling|pcr\s+program|cycling\s+conditions|procedure|protocol\s+steps|troubleshooting|热循环|反应程序|操作步骤|常见问题)/i.test(
          line
        )
      ) {
        inTable = false;
        continue;
      }
      if (components.length < MAX_COMPONENTS) {
        tryParseRow(line);
      }
    }
  }

  // If no explicit setup header matched, run a conservative pass over all lines
  if (components.length === 0) {
    for (const line of lines) {
      if (components.length >= MAX_COMPONENTS) break;
      tryParseRow(line);
    }
  }

  return {
    components,
    fillToVolumeReagent,
    reactionVolumeUl: detectedTotalVol,
  };
}

/**
 * Extract PCR thermocycler profile from PDF text.
 */
function extractThermocycler(text, extensionSecPerKb = null) {
  const full = stripPageMarkers(text);
  const tc = {};

  const parseTempTime = re => {
    const m = re.exec(full);
    if (!m) return null;
    const tempC = Number(m[1]);
    const sec = parseDurationToSeconds(m[2], m[3]);
    if (!Number.isFinite(tempC) || tempC < 4 || tempC > 105) return null;
    return { tempC, sec };
  };

  const init = parseTempTime(
    /(?:Initial\s+Denaturation|Pre-?denaturation|预变性)[^\n]{0,35}?(\d{2,3}(?:\.\d+)?)\s*°?\s*[C℃][^\n]{0,20}?(\d+(?:\.\d+)?(?:\s*[-–~]\s*\d+(?:\.\d+)?)?)\s*(sec(?:onds?)?|s|min(?:utes?)?|秒|分钟?)/i
  );
  if (init && init.sec) tc.initialDenaturation = init;

  const cyclesMatch =
    /(\d{2})(?:\s*[-–~]\s*(\d{2}))?\s*(?:cycles?|个循环|循环)/i.exec(full) ||
    /(?:cycles?|循环数)\s*[:：]?\s*(\d{2})(?:\s*[-–~]\s*(\d{2}))?/i.exec(full);
  if (cyclesMatch) {
    const c1 = Number(cyclesMatch[1]);
    const c2 = cyclesMatch[2] ? Number(cyclesMatch[2]) : c1;
    const avg = Math.round((c1 + c2) / 2);
    if (avg >= 5 && avg <= 60) tc.cycles = avg;
  }

  const denat = parseTempTime(
    /(?:(?<!Initial\s)(?<!Pre-)(?<!预)Denaturation|(?<!预)变性)[^\n]{0,25}?(\d{2,3}(?:\.\d+)?)\s*°?\s*[C℃][^\n]{0,20}?(\d+(?:\.\d+)?(?:\s*[-–~]\s*\d+(?:\.\d+)?)?)\s*(sec(?:onds?)?|s|min(?:utes?)?|秒|分钟?)/i
  );
  if (denat && denat.sec) tc.denaturation = denat;

  const annealRe =
    /(?:Annealing|退火)[^\n]{0,30}?(?:(\d{2}(?:\.\d+)?)(?:\s*[-–~]\s*(\d{2}(?:\.\d+)?))?\s*°?\s*[C℃]|Tm[^\n]{0,15})[^\n]{0,20}?(\d+(?:\.\d+)?(?:\s*[-–~]\s*\d+(?:\.\d+)?)?)\s*(sec(?:onds?)?|s|min(?:utes?)?|秒|分钟?)/i;
  const am = annealRe.exec(full);
  if (am) {
    const sec = parseDurationToSeconds(am[3], am[4]);
    const tempVal = am[1] && !am[2] ? Number(am[1]) : '{{recommendedTa}}';
    if (sec) tc.annealing = { tempC: tempVal, sec };
  }

  const extRe =
    /(?:(?<!Final\s)(?<!终)Extension|Elongation|(?<!终)延伸)[^\n]{0,25}?(\d{2}(?:\.\d+)?)\s*°?\s*[C℃][^\n]{0,25}?(\d+(?:\.\d+)?(?:\s*[-–~]\s*\d+(?:\.\d+)?)?)\s*(sec(?:onds?)?|s|min(?:utes?)?|秒|分钟?)(\s*\/\s*kb)?/i;
  const em = extRe.exec(full);
  if (em) {
    const tempC = Number(em[1]);
    const isPerKb = Boolean(em[4]) || Boolean(extensionSecPerKb);
    const sec = isPerKb ? '{{extensionSec}}' : parseDurationToSeconds(em[2], em[3]);
    if (Number.isFinite(tempC) && sec) {
      tc.extension = { tempC, sec };
    }
  }

  const finalExt = parseTempTime(
    /(?:Final\s+Extension|终延伸|最终延伸)[^\n]{0,25}?(\d{2}(?:\.\d+)?)\s*°?\s*[C℃][^\n]{0,20}?(\d+(?:\.\d+)?(?:\s*[-–~]\s*\d+(?:\.\d+)?)?)\s*(sec(?:onds?)?|s|min(?:utes?)?|秒|分钟?)/i
  );
  if (finalExt && finalExt.sec) tc.finalExtension = finalExt;

  const holdMatch = /(?:Hold|Final\s+Hold|保存|保温)[^\n]{0,20}?(\d{1,2})\s*°?\s*[C℃]/i.exec(full);
  if (holdMatch) {
    const tempC = Number(holdMatch[1]);
    if (Number.isFinite(tempC) && tempC >= 4 && tempC <= 25) tc.hold = { tempC };
  }

  return Object.keys(tc).length >= 2 ? tc : null;
}

/**
 * Extract numbered/ordered experimental procedure steps and incubation events.
 */
function extractProcedureAndIncubation(text) {
  const lines = extractLines(stripPageMarkers(text));
  const procedureSteps = [];
  const incubation = [];

  const stepSectionStart =
    /^(?:protocol|procedure|experimental\s+procedure|method|workflow|general\s+protocol|standard\s+protocol|assembly\s+protocol|transformation\s+protocol|操作步骤|实验步骤|实验流程|实验方法|使用方法|操作流程)(?:\s*[:：].*)?$/i;
  const sectionStop =
    /^(?:troubleshooting|references|ordering\s+information|related\s+products|appendix|faq|常见问题|故障排除|订购信息|参考文献|产品订购)/i;

  let inProcedure = false;
  let currentStep = null;

  const pushCurrentStep = () => {
    if (!currentStep) return;
    const cleaned = cleanLine(currentStep);
    if (cleaned.length >= 8 && procedureSteps.length < MAX_PROCEDURE_STEPS) {
      procedureSteps.push(cleaned);
    }
    currentStep = null;
  };

  const numberedStepRe = /^(?:(?:step\s*)?(\d{1,2})[.)、:：]|（(\d{1,2})）|\((\d{1,2})\)|步骤\s*(\d{1,2})\s*[:：.]?)\s+(.+)$/i;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (stepSectionStart.test(line)) {
      pushCurrentStep();
      inProcedure = true;
      continue;
    }

    if (inProcedure && sectionStop.test(line)) {
      pushCurrentStep();
      inProcedure = false;
      continue;
    }

    const sm = numberedStepRe.exec(line);
    if (sm) {
      const stepNum = Number(sm[1] || sm[2] || sm[3] || sm[4]);
      const stepText = cleanLine(sm[5]);
      // Skip table-of-contents lines like "1. Introduction ...... 2"
      if (/\.{3,}\s*\d+$/.test(stepText) || stepText.length < 6) continue;
      // Avoid capturing random numbered footnotes unless inside a procedure or starting at 1
      if (!inProcedure && stepNum === 1 && /(?:thaw|add|mix|prepare|incubate|place|transfer|heat|digest|amplify|pipette|chill|plate|解冻|配制|加入|混匀|孵育|冰上|热激|酶切|反应|涂板)/i.test(stepText)) {
        inProcedure = true;
      }
      if (inProcedure) {
        pushCurrentStep();
        currentStep = stepText;
        continue;
      }
    }

    if (inProcedure && currentStep) {
      // Stop appending if line looks like a new heading or short table row
      if (
        /^(?:table\s+\d|figure\s+\d|表\s*\d|图\s*\d)/i.test(line) ||
        (line.length < 40 && /^[A-Z][A-Za-z\s/&-]+:$/.test(line))
      ) {
        pushCurrentStep();
      } else if (currentStep.length < 360) {
        currentStep = `${currentStep} ${line}`;
      }
    }
  }
  pushCurrentStep();

  // Extract structured incubation steps from procedureSteps or full text
  const seenInc = new Set();
  const incSources = procedureSteps.length > 0 ? procedureSteps : lines;
  const incReEn =
    /(?:incubat\w*|heat\s+shock|heat\s+inactivat\w*|chill|ice|keep|hold|shake|plate|grow|recover\w*)[^.。\n]{0,70}?(\d{1,3}(?:\.\d+)?)\s*°?\s*[C℃][^.\n]{0,30}?(?:for\s+)?(\d+(?:\.\d+)?(?:\s*[-–~]\s*\d+(?:\.\d+)?)?)\s*(h|hr|hrs|hours?|min(?:utes?)?|sec(?:onds?)?|s)\b/i;
  const incReZh =
    /(\d{1,3}(?:\.\d+)?)\s*°?\s*[C℃]\s*(?:水浴|金属浴|冰浴|孵育|反应|热激|失活|保温|摇床|培养|静置)[^。；\n]{0,25}?(\d+(?:\.\d+)?(?:\s*[-–~]\s*\d+(?:\.\d+)?)?)\s*(小时|分钟|分|秒|h|min|sec|s)/i;
  const incReZh2 =
    /(?:孵育|热激|失活|反应|培养|冰浴)[^。；\n]{0,25}?(\d{1,3}(?:\.\d+)?)\s*°?\s*[C℃][^。；\n]{0,20}?(\d+(?:\.\d+)?(?:\s*[-–~]\s*\d+(?:\.\d+)?)?)\s*(小时|分钟|分|秒|h|min|sec|s)/i;

  for (const src of incSources) {
    if (incubation.length >= 10) break;
    const m = incReEn.exec(src) || incReZh.exec(src) || incReZh2.exec(src);
    if (!m) continue;
    const tempC = Number(m[1]);
    const sec = parseDurationToSeconds(m[2], m[3]);
    if (!Number.isFinite(tempC) || tempC < 0 || tempC > 105 || !sec) continue;
    const durationMin = Number((sec / 60).toFixed(2));
    const label = src.length > 110 ? `${src.slice(0, 107).trim()}…` : src;
    const key = `${tempC}:${durationMin}:${label.slice(0, 24).toLowerCase()}`;
    if (seenInc.has(key)) continue;
    seenInc.add(key);
    incubation.push({ step: label, tempC, durationMin });
  }

  return { procedureSteps, incubation };
}

/**
 * Extract design constraints (overlap length, stoichiometry, annealing rule).
 */
function extractDesignConstraints(text, category) {
  const full = stripPageMarkers(text);
  const dc = {};

  // Overlap length (for seamless cloning / assembly)
  const overlapRe =
    /(?:overlap(?:ping)?\s+(?:length|region|bases|sequence)?|homolog(?:y|ous)\s+(?:arm|region|overlap)|同源臂|重叠区)[^\n]{0,40}?(\d{2})\s*[-–~]\s*(\d{2})\s*(?:bp|nt|bases?)/i;
  const om = overlapRe.exec(full);
  if (om) {
    const min = Number(om[1]);
    const max = Number(om[2]);
    if (min >= 10 && max <= 80 && min <= max) {
      dc.overlapLength = {
        min,
        max,
        recommended: Math.round((min + max) / 2),
      };
    }
  } else if (category === 'cloning_assembly') {
    const singleOverlap = /(\d{2})\s*(?:bp|nt)\s+(?:overlap|homology)/i.exec(full);
    if (singleOverlap) {
      const rec = Number(singleOverlap[1]);
      if (rec >= 12 && rec <= 60) {
        dc.overlapLength = { min: Math.max(12, rec - 3), max: rec + 5, recommended: rec };
      }
    }
  }

  // Annealing rule
  const tmOffsetRe = /\bTm\s*([+-])\s*(\d+(?:\.\d+)?)\s*°?\s*[C℃]/i;
  const tmMatch = tmOffsetRe.exec(full);
  if (tmMatch) {
    const sign = tmMatch[1] === '-' ? -1 : 1;
    const offsetC = sign * Number(tmMatch[2]);
    dc.annealingRule = {
      formula: 'min_tm_plus_offset',
      offsetC,
      minTaC: 50,
      maxTaC: 72,
      note: `Detected annealing rule from PDF: Tm ${tmMatch[1]} ${tmMatch[2]}°C.`,
    };
  }

  // Vector:insert molar ratio
  const ratioRe =
    /(?:vector\s*[:：/]\s*insert(?:\s+molar\s+ratio)?|载体\s*[:：/]\s*插入片段|摩尔比)[^\n]{0,30}?\b1\s*[:：]\s*(\d+(?:\.\d+)?)/i;
  const rm = ratioRe.exec(full);
  if (rm) {
    const ratio = Number(rm[1]);
    if (Number.isFinite(ratio) && ratio >= 1 && ratio <= 20) {
      dc.stoichiometry = {
        vectorMassNgDefault: 50,
        molarRatioByPartCount: { '1': ratio },
      };
    }
  }

  return dc;
}

/**
 * Extract compatibility metadata (cloning methods, buffer name, end type, proofreading).
 */
function extractCompatibility(text, category, subcategory) {
  const full = stripPageMarkers(text);
  const compat = {};

  if (category === 'pcr_polymerase') {
    if (/\bblunt[- ]end/i.test(full) || /平末端/.test(full)) compat.endType = 'blunt';
    else if (/\b3['′]?-?A\s+overhang|A-?tail|TA\s+cloning|加A/i.test(full)) compat.endType = '3_prime_A';
    if (/\bproofreading|3['′]\s*(?:to|→|->)\s*5['′]\s*exonuclease|high-fidelity|高保真/i.test(full)) {
      compat.proofreading = true;
    }
    const maxKb = /(?:up\s+to|最长可达|可达)\s*(\d{1,2})\s*kb\b/i.exec(full);
    if (maxKb) compat.maxAmpliconBp = Number(maxKb[1]) * 1000;
  }

  if (category === 'cloning_assembly') {
    const methods = [];
    if (/nebuilder|hifi/i.test(full)) methods.push('nebuilder');
    if (/gibson/i.test(full)) methods.push('gibson');
    if (/in-fusion/i.test(full)) methods.push('in_fusion');
    if (/golden\s+gate/i.test(full) || subcategory === 'golden_gate') methods.push('golden_gate');
    if (/gateway|clonase/i.test(full) || subcategory === 'gateway') methods.push('gateway_bp');
    if (!methods.length) methods.push('nebuilder', 'gibson');
    compat.cloningMethods = [...new Set(methods)];

    const partRange = /(\d)\s*[-–~]\s*(\d{1,2})\s*(?:dna\s+)?(?:fragments?|inserts?|parts?|片段)/i.exec(full);
    if (partRange) {
      const a = Number(partRange[1]);
      const b = Number(partRange[2]);
      if (a >= 1 && b >= a && b <= 20) compat.partCountRange = [a, b];
    }
  }

  const bufMatch = /\b((?:10X|5X|2X|1X)\s+[A-Za-z0-9\- ]{2,28}?Buffer)\b/i.exec(full);
  if (bufMatch) compat.bufferName = cleanLine(bufMatch[1]);

  if (category === 'transformation_screening' && /e\.?\s*coli|dh5|bl21|大肠杆菌/i.test(full)) {
    compat.host = 'ecoli';
  }

  return compat;
}

/**
 * Extract troubleshooting hints / critical notes.
 */
function extractTroubleshootingAndNotes(text) {
  const lines = extractLines(stripPageMarkers(text));
  const troubleshooting = [];
  const noteLines = [];

  for (const line of lines) {
    if (noteLines.length < 4 && /^(?:Note|Important|Caution|Tip|注意|提示|重要)\s*[:：]\s*(.{12,240})$/i.test(line)) {
      noteLines.push(line);
    }
  }

  const tsIdx = lines.findIndex(l => /^(?:troubleshooting|常见问题|故障排除)\b/i.test(l));
  if (tsIdx >= 0) {
    for (let i = tsIdx + 1; i < Math.min(lines.length, tsIdx + 24) && troubleshooting.length < 5; i++) {
      const line = lines[i];
      const pair = /^([^:：]{4,60})[:：]\s*(.{10,220})$/.exec(line);
      if (pair) {
        troubleshooting.push({ issue: cleanLine(pair[1]), advice: cleanLine(pair[2]) });
      }
    }
  }

  return {
    troubleshooting,
    notes: noteLines.join('\n'),
  };
}

/**
 * Generate a safe, unique protocol ID even when the PDF title is non-ASCII (e.g. Chinese).
 */
function buildSafeProtocolId({ vendorSlug, catalogNumber, title, fileName, category, existingIds = [] }) {
  const existing = new Set(Array.isArray(existingIds) ? existingIds : []);
  const asciiFrom = s =>
    String(s || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');

  const parts = [];
  if (vendorSlug && vendorSlug !== 'custom') parts.push(vendorSlug);

  const titleSlug = asciiFrom(title);
  if (titleSlug) {
    // Avoid duplicating vendor prefix
    const trimmed =
      vendorSlug && titleSlug.startsWith(`${vendorSlug}_`) ? titleSlug.slice(vendorSlug.length + 1) : titleSlug;
    if (trimmed) parts.push(trimmed.slice(0, 36));
  } else {
    const fnSlug = asciiFrom(String(fileName || '').replace(/\.pdf$/i, ''));
    if (fnSlug) parts.push(fnSlug.slice(0, 32));
  }

  const catCode = asciiFrom(String(catalogNumber || '').split('/')[0]);
  if (catCode && !parts.join('_').includes(catCode)) {
    parts.push(catCode.slice(0, 16));
  }

  if (parts.length === 0) {
    parts.push(category || 'protocol', 'pdf');
  }

  let baseId = Schema.normalizeProtocolId(parts.join('_').slice(0, 64));
  if (!baseId) {
    baseId = Schema.normalizeProtocolId(`${vendorSlug || 'lab'}_${category || 'protocol'}_pdf`) || 'imported_protocol';
  }

  let finalId = baseId;
  let adjustedForCollision = false;
  if (existing.has(finalId)) {
    adjustedForCollision = true;
    const pdfBase = `${baseId.slice(0, 68)}_pdf`;
    finalId = pdfBase;
    let suffix = 2;
    while (existing.has(finalId)) {
      finalId = `${pdfBase}_${suffix++}`;
    }
  }

  return { id: finalId, adjustedForCollision };
}

/**
 * Main heuristic entry point: parse extracted PDF text into a validated
 * CodeXomics protocol draft plus rich extraction diagnostics.
 *
 * @param {string} pdfText
 * @param {object} [options]
 * @param {string} [options.fileName]
 * @param {number} [options.pageCount]
 * @param {boolean} [options.isScanned]
 * @param {string[]} [options.existingIds]
 */
function parseProtocolPdfText(pdfText, options = {}) {
  const fileName = String(options.fileName || 'protocol.pdf');
  const pageCount = Number(options.pageCount) || 0;
  const isScanned = Boolean(options.isScanned);
  const existingIds = Array.isArray(options.existingIds) ? options.existingIds : [];
  const text = String(pdfText || '');

  const warnings = [];
  if (isScanned || !text.trim()) {
    warnings.push(
      'This PDF appears to be scanned or contains no selectable text. Please fill in or verify the protocol fields manually.'
    );
  }

  const vendorInfo = detectVendor(text, fileName);
  const catalogNumber = detectCatalogNumber(text, fileName, vendorInfo.slug);
  const { name, shortName } = detectTitle(text, fileName, vendorInfo.vendor);
  const categoryInfo = detectCategory(text, name, fileName);
  const officialUrl = detectOfficialUrl(text, vendorInfo.slug);
  const description = detectDescription(text, name, vendorInfo.vendor, categoryInfo.category);

  const { reactionVolumeUl: volFromText, extensionSecPerKb } = extractVolumeAndSpeed(text);
  const compInfo = extractReactionComponents(text, volFromText);
  const reactionVolumeUl = compInfo.reactionVolumeUl || volFromText || (categoryInfo.category === 'pcr_polymerase' ? 50 : 20);
  const thermocycler = extractThermocycler(text, extensionSecPerKb);
  const { procedureSteps, incubation } = extractProcedureAndIncubation(text);
  const designConstraints = extractDesignConstraints(text, categoryInfo.category);
  const compatibility = extractCompatibility(text, categoryInfo.category, categoryInfo.subcategory);
  const { troubleshooting, notes } = extractTroubleshootingAndNotes(text);

  const { id, adjustedForCollision } = buildSafeProtocolId({
    vendorSlug: vendorInfo.slug,
    catalogNumber,
    title: name,
    fileName,
    category: categoryInfo.category,
    existingIds,
  });
  if (adjustedForCollision) {
    warnings.push(`Protocol ID was adjusted to "${id}" to avoid overwriting an existing protocol.`);
  }
  if (compInfo.components.length === 0) {
    warnings.push('No reagent volume table was auto-detected; review or add reaction components below.');
  }
  if (procedureSteps.length === 0 && incubation.length === 0 && !thermocycler) {
    warnings.push('No structured procedure or thermocycler steps were auto-detected; try AI Deep Extract or edit manually.');
  }

  const benchTemplate = {
    reactionVolumeUl,
    ...(extensionSecPerKb ? { extensionSecPerKb } : {}),
    components: compInfo.components,
    ...(compInfo.fillToVolumeReagent ? { fillToVolumeReagent: compInfo.fillToVolumeReagent } : {}),
    ...(thermocycler ? { thermocycler } : {}),
    ...(incubation.length ? { incubation } : {}),
    ...(procedureSteps.length ? { procedureSteps } : {}),
    ...(troubleshooting.length ? { troubleshooting } : {}),
  };

  const tags = [
    categoryInfo.category.split('_')[0],
    vendorInfo.slug !== 'custom' ? vendorInfo.slug : null,
    categoryInfo.subcategory || null,
    'pdf_imported',
  ].filter(Boolean);

  const keywords = [
    vendorInfo.vendor !== 'Custom' ? vendorInfo.vendor : null,
    catalogNumber || null,
    shortName,
  ].filter(Boolean);

  const rawProtocol = {
    schemaVersion: Schema.PROTOCOL_SCHEMA_VERSION,
    id,
    name,
    shortName,
    vendor: vendorInfo.vendor,
    catalogNumber,
    category: categoryInfo.category,
    subcategory: categoryInfo.subcategory,
    version: '1.0.0',
    description,
    officialUrl,
    tags,
    keywords,
    notes: notes || `Imported from PDF: ${fileName}`,
    source: 'user',
    compatibility,
    designConstraints,
    benchTemplate,
  };

  const validation = Schema.validateProtocolDefinition(rawProtocol, { fallbackId: id, source: 'user' });

  return {
    success: validation.valid,
    protocol: validation.protocol || rawProtocol,
    errors: validation.errors,
    extractionMeta: {
      method: 'heuristic',
      fileName,
      pageCount,
      isScanned,
      textChars: text.length,
      warnings: [...warnings, ...(validation.warnings || [])],
      confidence: {
        vendor: vendorInfo.confidence,
        category: categoryInfo.confidence,
        hasCatalogNumber: Boolean(catalogNumber),
        componentCount: compInfo.components.length,
        stepCount: procedureSteps.length,
        incubationCount: incubation.length,
        hasThermocycler: Boolean(thermocycler),
      },
    },
  };
}

/**
 * Build system + user messages for optional LLM-enhanced protocol extraction.
 * Uses the user's configured LLM via LLMConfigManager without duplicating provider paths.
 */
function buildAiProtocolExtractionMessages(pdfText, heuristicDraft = {}, fileName = 'protocol.pdf') {
  const excerpt = String(pdfText || '').slice(0, MAX_AI_PDF_CHARS);
  const categoriesList = Object.keys(Schema.PROTOCOL_CATEGORIES).join(', ');
  const systemPrompt = [
    'You are an expert molecular biology protocol parser for CodeXomics.',
    'Extract a structured wet-lab protocol definition from the provided PDF manual text.',
    'Return ONLY a single valid JSON object (no markdown fences, no commentary).',
    `The "category" field MUST be one of: ${categoriesList}.`,
    'Preserve exact numbers, temperatures, durations, reagent volumes (µL), catalog numbers, and vendor/company names from the PDF.',
    'Include an ordered, actionable "benchTemplate.procedureSteps" array of strings summarizing the experimental method steps.',
    'Target JSON shape:',
    JSON.stringify(
      {
        id: 'vendor_kit_short_id',
        name: 'Full Official Kit or Protocol Name',
        shortName: 'Short Name',
        vendor: 'Company / Vendor Name (e.g., NEB, Vazyme, Takara, Thermo Fisher, QIAGEN)',
        catalogNumber: 'Catalog # if present',
        category: 'pcr_polymerase',
        subcategory: 'high_fidelity',
        description: 'Concise 1-2 sentence description of the kit/method.',
        officialUrl: 'https://... or empty string',
        tags: ['tag1', 'tag2'],
        keywords: ['keyword1', 'keyword2'],
        notes: 'Critical notes or storage conditions',
        compatibility: {
          cloningMethods: [],
          endType: null,
          proofreading: null,
          bufferName: null,
          partCountRange: null,
        },
        designConstraints: {
          overlapLength: { min: 15, max: 25, recommended: 20 },
          annealingRule: { formula: 'min_tm_plus_offset', offsetC: 0, note: '' },
        },
        benchTemplate: {
          reactionVolumeUl: 20,
          extensionSecPerKb: 30,
          components: [{ name: 'Reagent', volumeUl: 10, finalConc: '1X', inMasterMix: true }],
          fillToVolumeReagent: 'Nuclease-free Water',
          thermocycler: {
            initialDenaturation: { tempC: 98, sec: 30 },
            cycles: 30,
            denaturation: { tempC: 98, sec: 10 },
            annealing: { tempC: '{{recommendedTa}}', sec: 20 },
            extension: { tempC: 72, sec: '{{extensionSec}}' },
            finalExtension: { tempC: 72, sec: 120 },
            hold: { tempC: 4 },
          },
          incubation: [{ step: 'Incubation step description', tempC: 50, durationMin: 15 }],
          procedureSteps: ['Step 1...', 'Step 2...'],
          troubleshooting: [{ issue: 'Issue', advice: 'Advice' }],
        },
      },
      null,
      2
    ),
    'Omit optional sub-objects (like thermocycler or overlapLength) when they do not apply to the protocol.',
  ].join('\n');

  const userPrompt = [
    `Source PDF filename: ${fileName}`,
    heuristicDraft?.vendor ? `Initial heuristic hint — vendor: ${heuristicDraft.vendor}, category: ${heuristicDraft.category || 'unknown'}` : '',
    '--- PDF TEXT START ---',
    excerpt,
    '--- PDF TEXT END ---',
  ]
    .filter(Boolean)
    .join('\n');

  return [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userPrompt },
  ];
}

/**
 * Extract JSON object from raw LLM response text and merge with heuristic draft.
 */
function mergeAiExtractedProtocol(heuristicDraft, rawAiText, options = {}) {
  const existingIds = Array.isArray(options.existingIds) ? options.existingIds : [];
  let text = String(rawAiText || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .trim();

  const fenced = /```(?:json)?\s*([\s\S]*?)\s*```/i.exec(text);
  if (fenced) text = fenced[1].trim();

  const firstBrace = text.indexOf('{');
  const lastBrace = text.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace <= firstBrace) {
    return { success: false, error: 'AI response did not contain a valid JSON protocol object.' };
  }

  let parsed;
  try {
    parsed = JSON.parse(text.slice(firstBrace, lastBrace + 1));
  } catch (err) {
    return { success: false, error: `Failed to parse AI JSON: ${err.message}` };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { success: false, error: 'AI returned a non-object JSON payload.' };
  }

  const base = heuristicDraft && typeof heuristicDraft === 'object' ? heuristicDraft : {};
  const aiBench = parsed.benchTemplate && typeof parsed.benchTemplate === 'object' ? parsed.benchTemplate : {};
  const baseBench = base.benchTemplate && typeof base.benchTemplate === 'object' ? base.benchTemplate : {};

  // Sanitize AI category back to valid set
  const rawCategory = String(parsed.category || '').trim().toLowerCase();
  const category = Schema.VALID_CATEGORIES.has(rawCategory) ? rawCategory : base.category || 'pcr_polymerase';

  // Ensure reactionVolumeUl is positive if provided by AI
  const reactionVolumeUl =
    Number.isFinite(Number(aiBench.reactionVolumeUl)) && Number(aiBench.reactionVolumeUl) > 0
      ? Number(aiBench.reactionVolumeUl)
      : baseBench.reactionVolumeUl || 20;

  const normalizeComponents = list => {
    if (!Array.isArray(list)) return [];
    return list
      .filter(c => c && typeof c === 'object' && typeof c.name === 'string' && c.name.trim())
      .slice(0, MAX_COMPONENTS)
      .map(c => ({
        name: c.name.trim(),
        ...(Number.isFinite(Number(c.volumeUl)) && Number(c.volumeUl) > 0 ? { volumeUl: Number(c.volumeUl) } : {}),
        ...(typeof c.finalConc === 'string' && c.finalConc.trim() ? { finalConc: c.finalConc.trim() } : {}),
        ...(typeof c.role === 'string' && c.role.trim() ? { role: c.role.trim() } : {}),
        inMasterMix: Boolean(c.inMasterMix),
      }));
  };

  const normalizeIncubation = list => {
    if (!Array.isArray(list)) return [];
    return list
      .filter(i => i && typeof i === 'object' && typeof i.step === 'string' && i.step.trim())
      .slice(0, 15)
      .map(i => ({
        step: i.step.trim(),
        ...(Number.isFinite(Number(i.tempC)) ? { tempC: Number(i.tempC) } : {}),
        ...(Number.isFinite(Number(i.durationMin)) && Number(i.durationMin) > 0
          ? { durationMin: Number(i.durationMin) }
          : {}),
        ...(typeof i.condition === 'string' && i.condition.trim() ? { condition: i.condition.trim() } : {}),
      }));
  };

  const normalizeSteps = list => {
    if (!Array.isArray(list)) return [];
    return list
      .map(s => (typeof s === 'string' ? cleanLine(s) : typeof s?.step === 'string' ? cleanLine(s.step) : ''))
      .filter(Boolean)
      .slice(0, MAX_PROCEDURE_STEPS);
  };

  const aiComponents = normalizeComponents(aiBench.components);
  const aiIncubation = normalizeIncubation(aiBench.incubation);
  const aiSteps = normalizeSteps(aiBench.procedureSteps);

  const mergedVendor =
    typeof parsed.vendor === 'string' && parsed.vendor.trim() ? parsed.vendor.trim() : base.vendor || 'Custom';
  const mergedName =
    typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name.trim() : base.name || 'Imported Protocol';

  const preferredId = Schema.normalizeProtocolId(parsed.id || base.id || mergedName);
  const existing = new Set(existingIds);
  let finalId = preferredId || base.id || 'imported_protocol';
  if (existing.has(finalId) && finalId !== base.id) {
    const pdfBase = `${finalId.slice(0, 68)}_pdf`;
    finalId = pdfBase;
    let suffix = 2;
    while (existing.has(finalId)) finalId = `${pdfBase}_${suffix++}`;
  }

  const merged = {
    ...base,
    id: finalId,
    name: mergedName,
    shortName:
      typeof parsed.shortName === 'string' && parsed.shortName.trim()
        ? parsed.shortName.trim()
        : mergedName.length > 42
          ? `${mergedName.slice(0, 39).trim()}…`
          : mergedName,
    vendor: mergedVendor,
    catalogNumber:
      typeof parsed.catalogNumber === 'string' && parsed.catalogNumber.trim()
        ? parsed.catalogNumber.trim()
        : base.catalogNumber || '',
    category,
    subcategory:
      typeof parsed.subcategory === 'string' && parsed.subcategory.trim()
        ? parsed.subcategory.trim()
        : base.subcategory || '',
    description:
      typeof parsed.description === 'string' && parsed.description.trim()
        ? parsed.description.trim()
        : base.description || '',
    officialUrl:
      typeof parsed.officialUrl === 'string' && parsed.officialUrl.trim()
        ? parsed.officialUrl.trim()
        : base.officialUrl || '',
    tags: Array.isArray(parsed.tags) && parsed.tags.length ? parsed.tags : base.tags || [],
    keywords: Array.isArray(parsed.keywords) && parsed.keywords.length ? parsed.keywords : base.keywords || [],
    notes: typeof parsed.notes === 'string' && parsed.notes.trim() ? parsed.notes.trim() : base.notes || '',
    source: 'user',
    compatibility: {
      ...(base.compatibility || {}),
      ...(parsed.compatibility && typeof parsed.compatibility === 'object' ? parsed.compatibility : {}),
    },
    designConstraints: {
      ...(base.designConstraints || {}),
      ...(parsed.designConstraints && typeof parsed.designConstraints === 'object' ? parsed.designConstraints : {}),
    },
    benchTemplate: {
      ...baseBench,
      ...aiBench,
      reactionVolumeUl,
      components: aiComponents.length ? aiComponents : baseBench.components || [],
      ...(aiIncubation.length ? { incubation: aiIncubation } : {}),
      ...(aiSteps.length ? { procedureSteps: aiSteps } : {}),
    },
  };

  // Validate compatibility.partCountRange so invalid AI shapes don't break schema validation
  const pcr = merged.compatibility?.partCountRange;
  if (pcr !== undefined && pcr !== null) {
    if (!Array.isArray(pcr) || pcr.length !== 2 || !Number.isFinite(Number(pcr[0])) || !Number.isFinite(Number(pcr[1]))) {
      delete merged.compatibility.partCountRange;
    }
  }

  const validation = Schema.validateProtocolDefinition(merged, { fallbackId: finalId, source: 'user' });
  if (!validation.valid || !validation.protocol) {
    return { success: false, error: `AI output failed schema validation: ${validation.errors.join('; ')}` };
  }

  return {
    success: true,
    protocol: validation.protocol,
    warnings: validation.warnings,
  };
}

const protocolPdfParserExports = {
  VENDOR_CATALOG,
  MAX_AI_PDF_CHARS,
  detectVendor,
  detectCatalogNumber,
  detectTitle,
  detectCategory,
  detectOfficialUrl,
  extractReactionComponents,
  extractThermocycler,
  extractProcedureAndIncubation,
  parseProtocolPdfText,
  buildAiProtocolExtractionMessages,
  mergeAiExtractedProtocol,
};

if (typeof window !== 'undefined') {
  window.ProtocolPdfParser = protocolPdfParserExports;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = protocolPdfParserExports;
}
