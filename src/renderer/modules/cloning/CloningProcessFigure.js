// A report illustration only. The colours link input labels to the simulated
// product. The segments do not encode coordinates, orientation or junctions.
class CloningProcessFigure {
  static render({
    title = '',
    method = '',
    vector = {},
    inserts = [],
    partCount,
    vectorPreparation = null,
    length,
    topology,
    evidence = {},
    checks = [],
  } = {}) {
    const zh = /\p{Script=Han}/u.test(String(title || ''));
    const tr = (en, cn) => (zh ? cn : en);
    const caption = tr(
      'Cloning design overview · Software simulation, not to scale',
      '克隆设计过程示意图 · 仅为软件模拟，未按比例绘制'
    );
    const ink = '#153449';
    const muted = '#49677b';
    const teal = '#087887';
    const border = '#d6e5ea';
    const palette = [teal, '#d57524', '#7358bb', '#258456', '#b54d73'];
    const escapeXml = value =>
      String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
    const svg = [
      '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="332" viewBox="0 0 900 332" role="img">',
      `<title>${escapeXml(caption)}</title>`,
      `<rect x="1" y="1" width="898" height="330" rx="12" fill="#fff" stroke="${border}" stroke-width="1.5"/>`,
      '<path d="M13 1.75 H887 A11.25 11.25 0 0 1 898.25 13 V56 H1.75 V13 A11.25 11.25 0 0 1 13 1.75 Z" fill="#f4f9fb"/>',
      `<path d="M1.75 56 H898.25" stroke="${border}"/>`,
      '<g font-family="Arial, PingFang SC, Microsoft YaHei, sans-serif" text-anchor="middle">',
    ];
    const text = (x, y, value, size = 17, color = ink, weight = 500, anchor = 'middle') => {
      svg.push(
        `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${color}" text-anchor="${anchor}">${escapeXml(value)}</text>`
      );
    };
    const bp = n => (Number.isSafeInteger(n) && n > 0 ? n.toLocaleString('en-US') + ' bp' : tr('Unknown', '长度未知'));
    const label = (name, fallback) => {
      const clean = String(name || '')
        .replace(/[\p{Cc}\p{Cs}\uFFFE\uFFFF]/gu, ' ')
        .trim();
      if (!clean || /[\\/]/.test(clean)) return fallback;
      let result = '';
      let width = 0;
      for (const char of clean) {
        width += char.charCodeAt(0) > 127 || /[MW]/.test(char) ? 2 : 1;
        if (width > 14) return result + '…';
        result += char;
      }
      return result;
    };
    const polar = (cx, cy, r, deg) => {
      const rad = ((deg - 90) * Math.PI) / 180;
      return [Number((cx + r * Math.cos(rad)).toFixed(2)), Number((cy + r * Math.sin(rad)).toFixed(2))];
    };
    const arcPath = (cx, cy, r, startDeg, endDeg) => {
      const [x1, y1] = polar(cx, cy, r, startDeg);
      const [x2, y2] = polar(cx, cy, r, endDeg);
      const largeArc = endDeg - startDeg > 180 ? 1 : 0;
      return `M${x1} ${y1} A${r} ${r} 0 ${largeArc} 1 ${x2} ${y2}`;
    };

    // Keep the report readable at page width even for large component lists.
    const safeVector = vector && typeof vector === 'object' ? vector : {};
    const safeInserts = Array.isArray(inserts) ? inserts : [];
    const safeChecks = Array.isArray(checks) ? checks : [];
    const safeEvidence = evidence && typeof evidence === 'object' ? evidence : {};
    const count = Math.max(1, safeInserts.length, Number.isSafeInteger(partCount) && partCount > 0 ? partCount : 1);
    const rows = [safeVector, ...Array.from({ length: Math.min(4, count) }, (_, i) => safeInserts[i] || {})];
    if (count > 4) rows[4] = { name: tr(`+${count - 3} more`, `另有 ${count - 3} 个片段`), grouped: true };
    const headers = [
      tr('Design inputs', '设计输入'),
      tr('Simulated construct', '模拟构建体'),
      tr('Software checks', '计算验证'),
    ];
    headers.forEach((header, i) => {
      const x = [131, 450, 758][i];
      const start = x - (zh ? 60 : header.length * 4.5 + 16);
      svg.push(`<circle cx="${start}" cy="29" r="13" fill="${teal}"/>`);
      text(start, 35, i + 1, 16, '#fff', 700);
      text(start + 23, 35, header, 18, ink, 700, 'start');
    });

    const mid = 186;
    const isVectorPcr = String(vectorPreparation || '').toLowerCase() === 'pcr';
    const cardH = rows.length <= 2 ? 58 : rows.length === 3 ? 54 : rows.length === 4 ? 44 : 38;
    const cardGap = rows.length <= 2 ? 18 : rows.length === 3 ? 14 : rows.length === 4 ? 10 : 7;
    const spacing = cardH + cardGap;
    const titleSize = rows.length <= 3 ? 16 : rows.length === 4 ? 15 : 14;
    const subSize = rows.length <= 3 ? 13.5 : 12.5;
    const ringR = rows.length <= 3 ? 14 : rows.length === 4 ? 12 : 10.5;
    const ringStroke = rows.length <= 3 ? 5.5 : 4.5;

    rows.forEach((row, i) => {
      const y = Number((mid + (i - (rows.length - 1) / 2) * spacing).toFixed(2));
      const color = palette[i];
      const fallback = i ? tr(`Insert ${i}`, `片段 ${i}`) : tr('Vector', '载体');
      const cardTop = Number((y - cardH / 2).toFixed(2));
      svg.push(
        `<rect x="18" y="${cardTop}" width="226" height="${cardH}" rx="9" fill="#f8fbfc" stroke="#dce8ed"/>`
      );
      if (i === 0) {
        if (isVectorPcr) {
          svg.push(
            `<path d="${arcPath(46, y, ringR, 108, 432)}" fill="none" stroke="${color}" stroke-width="${ringStroke}" stroke-linecap="butt"/>`
          );
        } else {
          svg.push(`<circle cx="46" cy="${y}" r="${ringR}" fill="none" stroke="${color}" stroke-width="${ringStroke}"/>`);
        }
      } else if (row.grouped) {
        svg.push(`<rect x="29" y="${Number((y - 7).toFixed(2))}" width="28" height="6" rx="3" fill="${color}" fill-opacity=".6"/>`);
        svg.push(`<rect x="35" y="${Number((y + 1).toFixed(2))}" width="28" height="6" rx="3" fill="${color}"/>`);
      } else {
        svg.push(`<rect x="28" y="${Number((y - 5.5).toFixed(2))}" width="36" height="11" rx="4.5" fill="${color}"/>`);
        svg.push(`<path d="M33 ${y} H59" stroke="#fff" stroke-opacity=".42" stroke-width="1.5" stroke-linecap="round"/>`);
      }
      text(76, y + (row.grouped ? 5 : -2), label(row.name, fallback), titleSize, ink, 700, 'start');
      if (!row.grouped) {
        const subText = i === 0 && isVectorPcr ? `${bp(row.lengthBp)} · PCR` : bp(row.lengthBp);
        text(76, y + (rows.length >= 5 ? 14 : 16), subText, subSize, muted, 500, 'start');
      }
      svg.push(
        `<path d="M244 ${y} C276 ${y} 274 ${mid} 298 ${mid}" stroke="${color}" stroke-width="2.5" fill="none" stroke-linecap="round"/>`
      );
    });
    svg.push(`<circle cx="298" cy="${mid}" r="3.5" fill="#648599"/>`);
    for (const [from, to, y] of [
      [298, 331, mid],
      [564, 608, mid],
    ]) {
      svg.push(
        `<path d="M${from} ${y} H${to} m-8 -7 8 7 -8 7" fill="none" stroke="#648599" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`
      );
    }

    const circular = topology === 'circular';
    const size = bp(length);
    const insertCount = rows.length - 1;
    const constructY = 178;
    if (circular) {
      svg.push(`<circle cx="450" cy="${constructY}" r="94" fill="#f5fafb" stroke="${border}" stroke-width="1.5"/>`);
      svg.push(`<circle cx="450" cy="${constructY}" r="63" fill="#fff" stroke="#e4eff3"/>`);
      // Render explicit circular arcs (no pathLength) for consistent cross-renderer output.
      svg.push(
        `<path d="${arcPath(450, constructY, 78, 85, 275)}" fill="none" stroke="${palette[0]}" stroke-width="19" stroke-linecap="butt"/>`
      );
      const gap = 4;
      const totalInsertSpan = 162 - gap * (insertCount - 1);
      const eachSpan = totalInsertSpan / insertCount;
      for (let k = 0; k < insertCount; k++) {
        const a1 = 279 + k * (eachSpan + gap);
        const a2 = a1 + eachSpan;
        svg.push(
          `<path d="${arcPath(450, constructY, 78, a1, a2)}" fill="none" stroke="${palette[k + 1]}" stroke-width="19" stroke-linecap="butt"/>`
        );
      }
      text(450, constructY - 2, size, size.length > 10 ? 16 : 21, ink, 700);
      text(450, constructY + 22, tr('Circular', '环状'), 15.5, muted);
    } else {
      const barX = 348;
      const barW = 204;
      const barY = constructY - 12;
      const gap = 3;
      const vecW = insertCount >= 4 ? 88 : 96;
      const eachW = (barW - vecW - gap * insertCount) / insertCount;
      svg.push(`<rect x="${barX}" y="${barY}" width="${vecW}" height="24" rx="4" fill="${palette[0]}"/>`);
      for (let k = 0; k < insertCount; k++) {
        const x = Number((barX + vecW + gap + k * (eachW + gap)).toFixed(2));
        svg.push(
          `<rect x="${x}" y="${barY}" width="${Number(eachW.toFixed(2))}" height="24" rx="4" fill="${palette[k + 1]}"/>`
        );
      }
      text(450, constructY - 30, size, size.length > 10 ? 16 : 21, ink, 700);
      text(450, constructY + 38, tr('Linear', '线性'), 15.5, muted);
    }

    const methodNames = {
      in_fusion: 'In-Fusion',
      nebuilder: 'NEBuilder',
      gibson: 'Gibson',
      golden_gate: 'Golden Gate',
      restriction_insertion: 'Restriction insertion',
      linear_ligation: 'Linear ligation',
      gateway: 'Gateway',
      gateway_bp: 'Gateway BP',
      gateway_lr: 'Gateway LR',
      oligo_annealing: 'Oligo annealing',
    };
    const safeMethod = String(method || '').trim();
    const methodLabel = Object.hasOwn(methodNames, safeMethod)
      ? methodNames[safeMethod]
      : label(safeMethod.replace(/_/g, ' '), '');
    if (methodLabel) {
      const pillW = Math.max(108, Math.min(214, methodLabel.length * 9.5 + 32));
      svg.push(
        `<rect x="${Number((450 - pillW / 2).toFixed(2))}" y="286" width="${Number(pillW.toFixed(2))}" height="28" rx="14" fill="#e8f4f6" stroke="#b9dce3"/>`
      );
      text(450, 305, methodLabel, 15, teal, 700);
    }

    // Use only the reviewed report. Empty legacy checks must never get a tick.
    const states = {
      pass: [tr('Passed', '通过'), '#147354', '✓'],
      warn: [tr('Warning', '警告'), '#985209', '!'],
      fail: [tr('Failed', '未通过'), '#b03942', '×'],
      incomplete: [tr('Incomplete', '未完成'), '#985209', '!'],
      not_applicable: [tr('N/A', '不适用'), muted, '–'],
      not_evaluated: [tr('Unevaluated', '未评估'), muted, '?'],
      not_run: [tr('Not run', '未运行'), muted, '?'],
      unverified: [tr('Unverified', '未验证'), muted, '?'],
      unknown: [tr('Unknown', '未知'), muted, '?'],
    };
    const [status, color, mark] = states[safeEvidence.status] || states.unknown;
    svg.push(`<circle cx="758" cy="120" r="30" fill="${color}" fill-opacity=".1" stroke="${color}" stroke-width="2"/>`);
    text(758, 132, mark, 35, color, 700);
    text(758, 182, status, 22, color, 700);
    const gates = Array.from({ length: 6 }, (_, i) => {
      const gate = safeChecks.find(c => String(c?.gate).startsWith(`G${i + 1}_`));
      return gate && (Object.hasOwn(states, gate.status) ? gate.status : 'not_evaluated');
    });
    if (gates.some(Boolean)) {
      gates.forEach((key, i) => {
        const x = 758 + (i - 2.5) * 40;
        const [description, shade, symbol] = states[key || 'not_evaluated'];
        svg.push(
          `<g><title>G${i + 1} · ${escapeXml(description)}</title><rect x="${x - 16}" y="202" width="32" height="32" rx="7" fill="${shade}"/>`
        );
        text(x, 225, symbol, 21, '#fff', 700);
        text(x, 253, `G${i + 1}`, 14.5, muted);
        svg.push('</g>');
      });
      const notes = ['not_applicable', 'not_evaluated'].filter(key => gates.some(g => (g || 'not_evaluated') === key));
      if (notes.length) {
        text(758, 294, notes.map(key => states[key][2] + ' ' + states[key][0]).join('   ·   '), 15, muted);
      }
    } else {
      text(758, 226, tr('No gate details recorded', '无分项验证记录'), 15.5, muted);
    }
    svg.push('</g></svg>');
    return { caption, svg: svg.join('') };
  }
}

if (typeof window !== 'undefined') window.CloningProcessFigure = CloningProcessFigure;
if (typeof module !== 'undefined' && module.exports) module.exports = CloningProcessFigure;
