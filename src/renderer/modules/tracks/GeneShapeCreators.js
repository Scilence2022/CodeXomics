'use strict';

const SVG_NS = 'http://www.w3.org/2000/svg';

// Geometry is expressed in feature-local coordinates. Each part carries a
// paint role, so SVG, Canvas and the circular map use the same outlines.
class GeneShapeCreators {
  static styles = Object.freeze({
    promoter: ['promoter', '#2563eb', '#60a5fa', '#a855f7'],
    terminator: ['terminator', '#ef4444', '#f87171'],
    regulatory: ['regulatory', '#ea580c', '#fb923c'],
    repeat_region: ['repeat', '#e53945', '#fb7185'],
    trna: ['trna', '#168044', '#22c55e', '#bef264'],
    rrna: ['rrna', '#146c49', '#21a574', '#86efac'],
    mrna: ['mrna', '#15803d', '#4ade80'],
    comment: ['comment', '#9333ea', '#c084fc'],
  });
  static userColor = '#10b981';
  static gradientScope = 0;

  static type(feature) {
    const type = String(feature.type || '').toLowerCase();
    return type === 'note' || type === 'misc_feature' ? 'comment' : type;
  }

  static strand(strand) {
    if ([-1, '-1', '-'].includes(strand)) return -1;
    if ([1, '1', '+'].includes(strand)) return 1;
    return 0;
  }

  static sourceFeature(feature) {
    return feature._genbankSourceFeature || feature;
  }

  static operonInfo(browser, feature, operons) {
    return browser.getGeneOperonInfo?.(GeneShapeCreators.sourceFeature(feature), operons);
  }

  static normalizeColor(color) {
    const hex = typeof color === 'string' ? color.trim() : '';
    if (/^#[0-9a-f]{6}$/i.test(hex)) return hex.toLowerCase();
    if (/^#[0-9a-f]{3}$/i.test(hex)) return hex.toLowerCase().replace(/[0-9a-f]/g, digit => digit + digit);
    return null;
  }

  static annotationColor(feature) {
    const { ApEinfo_fwdcolor, color } = feature.qualifiers || {};
    const first = value => (Array.isArray(value) ? value[0] : value);
    return GeneShapeCreators.normalizeColor(first(ApEinfo_fwdcolor)) || GeneShapeCreators.normalizeColor(first(color));
  }

  static tint(color, amount) {
    const target = amount < 0 ? 0 : 255;
    return (
      '#' +
      color
        .slice(1)
        .match(/../g)
        .map(pair => {
          const channel = parseInt(pair, 16);
          return Math.round(channel + (target - channel) * Math.abs(amount))
            .toString(16)
            .padStart(2, '0');
        })
        .join('')
    );
  }

  static trackPaint(feature, operonInfo, palette) {
    if (palette?.byType) {
      const type=GeneShapeCreators.type(GeneShapeCreators.sourceFeature(feature));
      if (Object.hasOwn(palette.byType, type)) palette=palette.byType[type];
    }
    const paint = GeneShapeCreators.paint(feature, operonInfo, GeneShapeCreators.normalizeColor(palette?.fill));
    paint.stroke = GeneShapeCreators.normalizeColor(palette?.outline) || paint.stroke;
    return paint;
  }

  static paint(feature, operonInfo, override) {
    const source = GeneShapeCreators.sourceFeature(feature);
    const style = GeneShapeCreators.styles[GeneShapeCreators.type(source)];
    const custom =
      GeneShapeCreators.normalizeColor(override) ||
      (source.userDefined ? GeneShapeCreators.userColor : GeneShapeCreators.annotationColor(source));
    const fill = custom || style?.[1] || GeneShapeCreators.normalizeColor(operonInfo?.color) || '#64748b';
    return {
      fill,
      light: (custom ? null : style?.[2]) || GeneShapeCreators.tint(fill, 0.2),
      stroke: GeneShapeCreators.tint(fill, -0.25),
      accent: (custom ? null : style?.[3]) || GeneShapeCreators.tint(fill, 0.55),
    };
  }

  static splitPromoters(features) {
    const forward = [];
    const reverse = [];
    const other = [];
    for (const feature of features) {
      const strand = GeneShapeCreators.type(feature) === 'promoter' ? GeneShapeCreators.strand(feature.strand) : 0;
      if (strand === 1) forward.push(feature);
      else if (strand === -1) reverse.push(feature);
      else other.push(feature);
    }
    return { forward, reverse, other };
  }

  static minWidth(feature) {
    return ['promoter', 'terminator', 'regulatory', 'comment'].includes(GeneShapeCreators.type(feature)) ? 8 : 1;
  }

  static promoterArrowLength(h) {
    return Math.max(12, Math.min(20, h * 1.15));
  }

  // Keep the full coordinates of each visible copy. The glyph clips them at
  // the viewport or sequence-line edges, so only real ends can carry tips.
  static project(feature, viewport, length) {
    if (!length) return [feature];
    const start = Number(feature.start) - 1;
    const sourceEnd = Number(feature.end);
    if (!Number.isFinite(start) || !Number.isFinite(sourceEnd)) return [];
    const end = sourceEnd + (sourceEnd < start + 1 ? length : 0);

    const copies = [];
    const first = Math.floor((viewport.start - end) / length) + 1;
    const last = Math.ceil((viewport.end - start) / length) - 1;
    for (let i = first; i <= last; i++) {
      if (i === 0 && end === sourceEnd) {
        copies.push(feature);
      } else {
        copies.push({
          ...feature,
          start: start + 1 + i * length,
          end: end + i * length,
          _genbankSourceFeature: GeneShapeCreators.sourceFeature(feature),
          _sourceStart: feature._sourceStart ?? feature.start,
          _sourceEnd: feature._sourceEnd ?? feature.end,
        });
      }
    }
    return copies;
  }

  static polygon(points) {
    return [...points.map(([x, y], i) => [i === 0 ? 'M' : 'L', x, y]), ['Z']];
  }

  static ellipse(x, y, rx, ry) {
    const dx = rx * 0.55228475;
    const dy = ry * 0.55228475;
    return [
      ['M', x + rx, y],
      ['C', x + rx, y + dy, x + dx, y + ry, x, y + ry],
      ['C', x - dx, y + ry, x - rx, y + dy, x - rx, y],
      ['C', x - rx, y - dy, x - dx, y - ry, x, y - ry],
      ['C', x + dx, y - ry, x + rx, y - dy, x + rx, y],
      ['Z'],
    ];
  }

  static circle(x, y, r) {
    return GeneShapeCreators.ellipse(x, y, r, r);
  }

  static band(w, top, h, radius, clipLeft = false, clipRight = false, x = 0) {
    const r = Math.min(radius, h / 2, w / 2);
    const left = x + (clipLeft ? 0 : r);
    const right = x + (clipRight ? w : w - r);
    const end = x + w;
    const bottom = top + h;
    const depth = Math.min(4, h * 0.2, w / 2);
    const path = [
      ['M', left, top],
      ['L', right, top],
    ];
    if (clipRight) {
      GeneShapeCreators.jaggedEdge(path, end, top, h, -depth);
    } else {
      path.push(['Q', end, top, end, top + r], ['L', end, bottom - r], ['Q', end, bottom, right, bottom]);
    }
    path.push(['L', left, bottom]);
    if (clipLeft) {
      GeneShapeCreators.jaggedEdge(path, x, bottom, -h, depth);
    } else {
      path.push(['Q', x, bottom, x, bottom - r], ['L', x, top + r], ['Q', x, top, left, top]);
    }
    path.push(['Z']);
    return path;
  }

  static jaggedEdge(path, x, y, height, depth) {
    for (let i = 0; i < 3; i++) {
      path.push(['L', x + depth, y + (height * (i + 0.5)) / 3], ['L', x, y + (height * (i + 1)) / 3]);
    }
  }

  static arrow(w, h, direction, { clipLeft, clipRight, headCap, headWidth, headHeight }) {
    const head = headCap !== false && ((direction === 1 && !clipRight) || (direction === -1 && !clipLeft));
    if (head && w < 8 && !clipLeft && !clipRight) {
      const x = direction === 1 ? 0 : w;
      return GeneShapeCreators.polygon([
        [x, 0],
        [w - x, h / 2],
        [x, h],
      ]);
    }

    const defaultSize = Math.max(2, Math.min(w * 0.3, 15));
    const size = Math.min(w / 2, headWidth ?? defaultSize);
    const left = head && direction === -1 ? size : 0;
    const right = head && direction === 1 ? w - size : w;
    const flare = ((headHeight ?? h) - h) / 2;
    const depth = Math.min(4, h * 0.2, w / 2);
    const path = [
      ['M', left, 0],
      ['L', right, 0],
    ];
    if (clipRight) {
      GeneShapeCreators.jaggedEdge(path, w, 0, h, -depth);
    } else {
      if (right < w) {
        if (flare) path.push(['L', right, -flare]);
        path.push(['L', w, h / 2]);
        if (flare) path.push(['L', right, h + flare]);
      }
      path.push(['L', right, h]);
    }
    path.push(['L', left, h]);
    if (clipLeft) {
      GeneShapeCreators.jaggedEdge(path, 0, h, -h, depth);
    } else if (left > 0) {
      if (flare) path.push(['L', left, h + flare]);
      path.push(['L', 0, h / 2]);
      if (flare) path.push(['L', left, -flare]);
    }
    path.push(['Z']);
    return path;
  }

  static glyph(feature, w, h, options = {}) {
    const type = GeneShapeCreators.type(feature);
    const direction = GeneShapeCreators.strand(feature.strand);
    const { clipLeft, clipRight } = options;
    const style = GeneShapeCreators.styles[type];
    const clipped = clipLeft || clipRight;
    const parts = [];
    const add = (path, role = 'body') => parts.push({ path, role });
    const { band, polygon, circle } = GeneShapeCreators;
    let shape = style?.[0];

    switch (shape) {
      case 'promoter': {
        // Rotate the whole elbow on the reverse strand, including the single vane.
        const reverse = direction === -1;
        const endVisible = !(reverse ? clipLeft : clipRight) && options.headCap !== false;
        const x = value => (reverse ? w - value : value);
        const y = fraction => h * (reverse ? 1 - fraction : fraction);
        if (options.circular && endVisible) {
          // One continuous outline avoids a round stroke cap protruding through
          // the projected tip. The shaft follows the ring up to the vane.
          const base = w - Math.min(w * 0.4, h * 0.58, 7);
          const edge = h * 0.32;
          const point = (u, v) => [x(u), reverse ? h - v : v];
          add(
            polygon([
              point(0, h * 0.96),
              point(0, edge),
              point(base, edge),
              point(base, 0),
              point(w, edge + 1),
              point(1, edge + 1),
              point(1, h * 0.96),
            ]),
            'promoterHead'
          );
          break;
        }
        // Horizontal baseline marks the promoter's genomic span along the
        // genome-facing edge; at the 3' end, a vertical stem rises into a
        // fixed-size bent arrow independent of the promoter's length.
        const baseY = y(0.88);
        const shaftY = y(0.3);
        const path = [
          ['M', x(0), baseY],
          ['L', x(w), baseY],
        ];
        if (endVisible) {
          const arrowLen = GeneShapeCreators.promoterArrowLength(h);
          const headLen = Math.max(5, Math.min(7.5, h * 0.44));
          const headHalfH = Math.min(h * 0.26, headLen * 0.62);
          const tip = x(w + arrowLen);
          const headBase = x(w + arrowLen - headLen);
          const shaftEnd = x(w + arrowLen - headLen * 0.6);
          path.push(['L', x(w), shaftY], ['L', shaftEnd, shaftY]);
          add(path, 'promoterLine');
          add(
            polygon([
              [headBase, shaftY - headHalfH],
              [tip, shaftY],
              [headBase, shaftY + headHalfH],
            ]),
            'promoterHead'
          );
        } else {
          add(path, 'promoterLine');
        }
        break;
      }
      case 'terminator': {
        if (clipped) {
          add(band(w, h * 0.22, h * 0.56, h * 0.2, clipLeft, clipRight));
          break;
        }
        const r = Math.min(h * 0.26, w / 2);
        const stem = Math.min(h * 0.25, r);
        add(
          polygon([
            [w / 2 - stem / 2, r],
            [w / 2 + stem / 2, r],
            [w / 2 + stem / 2, h],
            [w / 2 - stem / 2, h],
          ])
        );
        add(circle(w / 2, r, r));
        break;
      }
      case 'regulatory':
        add(
          clipped
            ? band(w, 0, h, 0, clipLeft, clipRight)
            : polygon([
                [w / 2, 0],
                [w, h / 2],
                [w / 2, h],
                [0, h / 2],
              ])
        );
        break;
      case 'repeat': {
        // Fit upright tiles to the visible span, even for a one-base line fragment.
        const gap = h * 0.1;
        const count = h > 0 ? Math.max(1, Math.round((w + gap) / (h * 0.4 + gap))) : 1;
        const tileWidth = (w - (count - 1) * gap) / count;
        for (let i = 0; i < count; i++) {
          const x = i * (tileWidth + gap);
          add(band(tileWidth, 0, h, h * 0.16, i === 0 && clipLeft, i === count - 1 && clipRight, x));
        }
        break;
      }
      case 'trna': {
        if (clipped || w < 10) {
          add(band(w, h * 0.1, h * 0.8, h * 0.18, clipLeft, clipRight));
          break;
        }
        const tip = Math.min(w * 0.2, h * 0.36);
        add(
          polygon([
            [0, h / 2],
            [tip, h * 0.1],
            [w - tip, h * 0.1],
            [w, h / 2],
            [w - tip, h * 0.9],
            [tip, h * 0.9],
          ])
        );
        if (w >= 18) add(circle(direction === -1 ? tip * 1.4 : w - tip * 1.4, h / 2, h * 0.12), 'accent');
        break;
      }
      case 'rrna': {
        add(band(w, h * 0.1, h * 0.8, h * 0.4, clipLeft, clipRight));
        if (w >= 20) {
          for (const y of [h * 0.37, h * 0.63]) {
            add(
              [
                ['M', w * 0.19, y],
                ['L', w * 0.81, y],
              ],
              'detail'
            );
          }
        }
        break;
      }
      case 'mrna': {
        if (clipped) {
          add(band(w, h * 0.25, h * 0.5, h * 0.16, clipLeft, clipRight));
          break;
        }
        const path = [['M', 0, h * 0.38]];
        const wave = (start, end, y) => {
          const dx = (end - start) / 2;
          for (let i = 0; i < 2; i++) {
            const x = start + i * dx;
            path.push(['C', x + dx / 3, y - h * 0.55, x + (2 * dx) / 3, y + h * 0.55, x + dx, y]);
          }
        };
        wave(0, w, h * 0.38);
        path.push(['L', w, h * 0.62]);
        // Reverse the lower contour while keeping it parallel to the upper one.
        for (let i = 2; i > 0; i--) {
          const x = (i * w) / 2;
          path.push(['C', x - w / 6, h * 1.17, x - w / 3, h * 0.07, x - w / 2, h * 0.62]);
        }
        path.push(['Z']);
        add(path);
        break;
      }
      case 'comment': {
        add(band(w, h * 0.08, h * 0.72, h * 0.15, clipLeft, clipRight));
        if (!clipped && w >= 10) {
          add(
            polygon([
              [w * 0.67, h * 0.72],
              [w * 0.83, h],
              [w * 0.8, h * 0.72],
            ])
          );
        }
        break;
      }
      default: {
        shape = direction && w < 8 && !clipped && options.headCap !== false ? 'triangle' : 'arrow';
        add(GeneShapeCreators.arrow(w, h, direction, options));
      }
    }

    const className = ['gene-' + shape, clipLeft && 'left-truncated', clipRight && 'right-truncated']
      .filter(Boolean)
      .join(' ');
    return { className, parts };
  }

  static pathData(path) {
    return path.map(command => command.join(' ')).join(' ');
  }

  static partPaint(role, paint, strokeWidth, fill = paint.fill) {
    if (role === 'promoterLine') return { fill: 'none', stroke: paint.fill, width: 1.6, opacity: 1 };
    if (role === 'promoterHead') return { fill: paint.fill, stroke: 'none', width: 0, opacity: 1 };
    if (role === 'detail') return { fill: 'none', stroke: paint.accent, width: strokeWidth || 0.6, opacity: 0.6 };
    if (role === 'accent') return { fill: paint.accent, stroke: 'none', width: 0, opacity: 1 };
    return { fill, stroke: paint.stroke, width: strokeWidth, opacity: 1 };
  }

  static svgPart(part, paint, strokeWidth, fill, d = GeneShapeCreators.pathData(part.path)) {
    const ink = GeneShapeCreators.partPaint(part.role, paint, strokeWidth, fill);
    return `<path d="${d}" fill="${ink.fill}" stroke="${ink.stroke}" stroke-width="${ink.width}" opacity="${ink.opacity}" stroke-linejoin="round" stroke-linecap="round"/>`;
  }

  static svgPaths(glyph, paint, strokeWidth, fill) {
    return glyph.parts.map(part => GeneShapeCreators.svgPart(part, paint, strokeWidth, fill)).join('');
  }

  static createSVGGeneShape(gene, width, height, operonInfo, options, strokeWidth, defs, gradientPrefix) {
    const glyph = GeneShapeCreators.glyph(gene, width, height, options);
    const paint = GeneShapeCreators.trackPaint(gene, operonInfo, options?.pluginPalette);
    const id = `${gradientPrefix}-${paint.fill.slice(1)}-${paint.light.slice(1)}`;
    if (!defs.querySelector(`#${id}`)) {
      const gradient = document.createElementNS(SVG_NS, 'linearGradient');
      gradient.setAttribute('id', id);
      gradient.setAttribute('gradientUnits', 'userSpaceOnUse');
      gradient.setAttribute('x2', '0');
      gradient.setAttribute('y2', height);
      [paint.fill, paint.light].forEach((color, i) => {
        const stop = document.createElementNS(SVG_NS, 'stop');
        stop.setAttribute('offset', i);
        stop.setAttribute('stop-color', color);
        gradient.appendChild(stop);
      });
      defs.appendChild(gradient);
    }
    const group = document.createElementNS(SVG_NS, 'g');
    group.setAttribute('class', glyph.className);
    if (['promoter', 'repeat_region'].includes(GeneShapeCreators.type(gene))) {
      group.setAttribute('pointer-events', 'bounding-box');
    }
    group.innerHTML = GeneShapeCreators.svgPaths(glyph, paint, strokeWidth, `url(#${id})`);
    return group;
  }

  static drawCanvas(ctx, glyph, paint, strokeWidth, height) {
    const gradient = ctx.createLinearGradient(0, 0, 0, height);
    gradient.addColorStop(0, paint.fill);
    gradient.addColorStop(1, paint.light);
    const methods = { M: 'moveTo', L: 'lineTo', Q: 'quadraticCurveTo', C: 'bezierCurveTo', Z: 'closePath' };
    const alpha = ctx.globalAlpha;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    for (const part of glyph.parts) {
      const ink = GeneShapeCreators.partPaint(part.role, paint, strokeWidth, gradient);
      ctx.globalAlpha = alpha * ink.opacity;
      ctx.beginPath();
      for (const [command, ...points] of part.path) ctx[methods[command]](...points);
      if (ink.fill !== 'none') {
        ctx.fillStyle = ink.fill;
        ctx.fill();
      }
      if (ink.width > 0) {
        ctx.strokeStyle = ink.stroke;
        ctx.lineWidth = ink.width;
        ctx.stroke();
      }
    }
    ctx.globalAlpha = alpha;
  }

  // Text label helpers
  // ---------------------------------------------------------------------------

  static label(feature) {
    const gene = GeneShapeCreators.sourceFeature(feature);
    const { qualifiers = {} } = gene;
    const values = [qualifiers.label, gene.name, qualifiers.gene, qualifiers.locus_tag, qualifiers.product, gene.type];
    for (const value of values) {
      const label = Array.isArray(value) ? value[0] : value;
      if (label) return String(label);
    }
    return '';
  }

  /**
   * Create an SVG text label sized in the same units as its glyph.
   * @param {Object} gene     - Gene data object
   * @param {number} width    - Available width in px
   * @param {number} height   - Available height in px
   * @param {Object} settings - Rendering settings object
   * @returns {SVGGElement|null}
   */
  static createSVGGeneText(gene, width, height, settings) {
    const geneName = GeneShapeCreators.label(gene);

    // Use fixed font size to prevent stretching, with reasonable scaling
    const baseFontSize = settings?.fontSize || 11;
    const maxFontSize = Math.min(baseFontSize, height * 0.7);
    const minFontSize = 8;
    const fontSize = Math.max(minFontSize, Math.min(maxFontSize, baseFontSize));

    // Smart text truncation based on available width and font size
    let displayText = geneName;
    const estimatedCharWidth = fontSize * 0.6; // Approximate character width
    const maxChars = Math.floor(width / estimatedCharWidth);

    if (geneName.length > maxChars && maxChars > 3) {
      displayText = geneName.substring(0, maxChars - 3) + '...';
    } else if (maxChars <= 3) {
      displayText = '...';
    }

    const textGroup = document.createElementNS(SVG_NS, 'g');
    textGroup.setAttribute('class', 'svg-text-protected');

    const isPromoter = GeneShapeCreators.type(gene) === 'promoter';
    const isReverse = GeneShapeCreators.strand(gene.strand) === -1;
    const textY = isPromoter ? height * (isReverse ? 0.62 : 0.38) : height / 2;

    const text = document.createElementNS(SVG_NS, 'text');
    text.setAttribute('x', width / 2);
    text.setAttribute('y', textY);
    text.setAttribute('text-anchor', 'middle');
    text.setAttribute('dominant-baseline', 'central');
    text.setAttribute('font-size', `${fontSize}px`);
    text.setAttribute('font-family', settings?.fontFamily || 'Arial, sans-serif');
    text.setAttribute('font-weight', '500');
    text.setAttribute('fill', settings?.geneNameColor || '#333333');
    text.setAttribute('pointer-events', 'none');
    text.textContent = displayText;

    textGroup.appendChild(text);
    return textGroup;
  }

  // ---------------------------------------------------------------------------
  // Interaction handlers
  // ---------------------------------------------------------------------------

  /**
   * Add interaction handlers to SVG gene element.
   * @param {Object}      self       - TrackRenderer instance (for genomeBrowser, viewport, event handlers)
   * @param {SVGGElement} geneGroup  - The SVG group element for the gene
   * @param {Object}      gene       - Gene data object
   * @param {Array}       operons    - Array of operon data
   * @param {Object}      operonInfo - Operon metadata for this gene
   * @param {number}      rowIndex   - Row index of the gene
   */
  static addSVGGeneInteraction(self, geneGroup, gene, operons, operonInfo, rowIndex) {
    const source = GeneShapeCreators.sourceFeature(gene);
    geneGroup.setAttribute('data-gene-start', source.start);
    geneGroup.setAttribute('data-gene-end', source.end);
    geneGroup.setAttribute('data-gene-type', gene.type);
    const geneNameAttr = self.genomeBrowser.getQualifierValue(gene.qualifiers, 'gene');
    if (geneNameAttr) {
      geneGroup.setAttribute('data-gene-name', geneNameAttr);
    }
    const locusTagAttr = self.genomeBrowser.getQualifierValue(gene.qualifiers, 'locus_tag');
    if (locusTagAttr) {
      geneGroup.setAttribute('data-locus-tag', locusTagAttr);
    }

    // Create comprehensive tooltip
    const geneInfo = `${GeneShapeCreators.label(gene)} (${gene.type})`;
    const strand = GeneShapeCreators.strand(gene.strand);
    const positionInfo = `${source.start}-${source.end} (${strand === -1 ? '−' : strand === 1 ? '+' : '·'} strand)`;
    const operonDisplay = operonInfo?.isInOperon ? `\nOperon: ${operonInfo.operonName}` : '';
    const rowInfo = `\nRow: ${rowIndex + 1}`;

    // Add truncation info for partially visible genes
    const viewport = self.getCurrentViewport();
    const isLeftTruncated = gene.start - 1 < viewport.start;
    const isRightTruncated = gene.end > viewport.end;
    let truncationInfo = '';

    if (isLeftTruncated && isRightTruncated) {
      truncationInfo = '\n⚠️ Gene extends beyond both edges of current view';
    } else if (isLeftTruncated) {
      truncationInfo = '\n⚠️ Gene extends beyond left edge of current view';
    } else if (isRightTruncated) {
      truncationInfo = '\n⚠️ Gene extends beyond right edge of current view';
    }

    // Add tooltip using title element
    const title = document.createElementNS(SVG_NS, 'title');
    title.textContent = `${geneInfo}\nPosition: ${positionInfo}${operonDisplay}${rowInfo}${truncationInfo}`;
    geneGroup.appendChild(title);

    // Add hover effects
    geneGroup.style.cursor = 'pointer';
    geneGroup.addEventListener('mouseenter', () => {
      geneGroup.style.opacity = '0.8';
      geneGroup.style.transform = geneGroup.getAttribute('transform') + ' scale(1.05)';
    });

    geneGroup.addEventListener('mouseleave', () => {
      geneGroup.style.opacity = '1';
      geneGroup.style.transform = geneGroup.getAttribute('transform');
    });

    // Add click handler
    geneGroup.addEventListener('click', () => {
      self.showGeneDetails(gene, operonInfo);
    });

    // Add right-click context menu for opening in new tab
    geneGroup.addEventListener('contextmenu', e => {
      e.preventDefault();
      self.showGeneContextMenu(e, gene);
    });

    // Handle selection state
    if (
      self.genomeBrowser.selectedGene &&
      self.genomeBrowser.selectedGene.gene &&
      self.genomeBrowser.selectedGene.gene.start === source.start &&
      self.genomeBrowser.selectedGene.gene.end === source.end &&
      self.genomeBrowser.selectedGene.gene.type === gene.type
    ) {
      geneGroup.setAttribute('class', geneGroup.getAttribute('class') + ' selected');
      geneGroup.style.filter = 'drop-shadow(0 0 6px rgba(0,100,200,0.8))';
    }
  }
}

if (typeof window !== 'undefined') {
  window.GeneShapeCreators = GeneShapeCreators;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = GeneShapeCreators;
}
