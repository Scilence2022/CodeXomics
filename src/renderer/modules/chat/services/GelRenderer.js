/**
 * Displays a simulated gel and its fragment data in the floating results window.
 */
class GelRenderer {
  constructor(container, onDisplayChange) {
    this.onDisplayChange = onDisplayChange;
    this.colorSchemes = {
      gel_green: { name: 'GelGreen', rgb: '82, 255, 108', group: 'Green fluorescence' },
      sybr_green_i: { name: 'SYBR Green I', rgb: '136, 255, 59', group: 'Green fluorescence' },
      sybr_green_ii: { name: 'SYBR Green II', rgb: '65, 245, 141', group: 'Green fluorescence' },
      sybr_safe: { name: 'SYBR Safe', rgb: '102, 238, 159', group: 'Green fluorescence' },
      midori_green_advance: { name: 'MIDORI Green Advance', rgb: '164, 251, 80', group: 'Green fluorescence' },
      midori_green_direct: { name: 'MIDORI Green Direct', rgb: '123, 240, 87', group: 'Green fluorescence' },
      gelstar: { name: 'GelStar', rgb: '183, 247, 92', group: 'Green fluorescence' },
      diamond: { name: 'Diamond Nucleic Acid Dye', rgb: '110, 255, 126', group: 'Green fluorescence' },
      safeview_classic: { name: 'SafeView Classic', rgb: '94, 233, 106', group: 'Green fluorescence' },
      sybr_gold: { name: 'SYBR Gold', rgb: '232, 250, 79', group: 'Yellow, orange and red fluorescence' },
      ethidium_bromide: { name: 'Ethidium Bromide', rgb: '255, 117, 68', group: 'Yellow, orange and red fluorescence' },
      gel_red: { name: 'GelRed', rgb: '255, 77, 106', group: 'Yellow, orange and red fluorescence' },
      methylene_blue: { name: 'Methylene Blue', rgb: '113, 160, 255', group: 'Visible stains' },
      fast_blast: { name: 'Fast Blast', rgb: '86, 195, 255', group: 'Visible stains' },
      dnazure: { name: 'DNAzure 2.0', rgb: '80, 153, 246', group: 'Visible stains' },
      crystal_violet: { name: 'Crystal Violet', rgb: '166, 115, 255', group: 'Visible stains' },
      uv_default: { name: 'UV Default', rgb: '182, 146, 255', group: 'Display modes' },
      grayscale: { name: 'Grayscale', rgb: '245, 247, 250', group: 'Display modes' },
    };
    this.statusLabels = {
      in_gel: 'In gel',
      diffuse: 'Diffuse',
      in_well: 'In well',
      at_front: 'At front',
    };
    this.defaultLayout = { width: 560, height: 440 };
    this.layout = this._computeLayout(this.defaultLayout.width, this.defaultLayout.height);
    this.canvasScale = 0;
    this.renderedSampleLanes = [];
    this.laneHeaderHits = [];
    this._observedWindow = null;
    this._resizeObserver = null;
    this._boundViewportResize = () => this._handleViewportResize();
    this.pageSize = 40;
    this.number = new Intl.NumberFormat();
    this._bindControls(container);
  }

  _computeLayout(width, height) {
    const safeWidth = Math.max(200, Math.round(width || this.defaultLayout.width));
    const safeHeight = Math.max(200, Math.round(height || this.defaultLayout.height));
    const maxSlabHeight = 860;
    const topOffset = safeHeight > maxSlabHeight ? Math.floor((safeHeight - maxSlabHeight) / 2) : 0;
    const effectiveHeight = Math.min(safeHeight, maxSlabHeight);
    const well = topOffset + 60;
    const start = well + 18;
    const front = topOffset + effectiveHeight - 34;
    return {
      width: safeWidth,
      height: safeHeight,
      left: 72,
      right: safeWidth - 24,
      topOffset,
      well,
      start,
      front,
      footerY: topOffset + effectiveHeight - 15,
    };
  }

  _getGelBounds(totalLanes) {
    const { width } = this.layout;
    const rulerWidth = 72;
    const rightMargin = 24;
    const availPlotWidth = Math.max(220, width - rulerWidth - rightMargin);
    const idealMaxPlotWidth = Math.max(520, totalLanes * 220);
    const plotWidth = Math.min(availPlotWidth, idealMaxPlotWidth);
    const unitWidth = rulerWidth + plotWidth + rightMargin;
    const offsetX = Math.max(0, Math.floor((width - unitWidth) / 2));
    const gelLeft = offsetX + rulerWidth;
    const gelRight = gelLeft + plotWidth;
    return { gelLeft, gelRight, plotWidth };
  }

  _getSampleLanes() {
    if (Array.isArray(this.result?.lanes) && this.result.lanes.length > 0) {
      return this.result.lanes;
    }
    return [{ label: this.result?.laneLabel || this._copy('Digest'), bands: this.result?.bands || [] }];
  }

  render(result, ladderBands = result.ladderBands) {
    this.result = result;
    this.ladderBands = ladderBands ?? [];
    this.selectedSize = null;
    this.page = 0;
    this.descending = true;
    this.sizes = this._groupFragments(result.bands);
    this.sortedSizes = [...this.sizes.values()].sort((a, b) => b.band.size - a.band.size);
    this._applyCanvasSize();
    this.plottedBands = this._getPlottedBands();
    this.sampleName = result.laneLabel || 'Digest';
    this.ladderName = result.ladderName || result.ladderType;
    this.fields.sample.textContent = this.sampleName;
    this.fields.sample.title = this.sampleName;
    this.fields.sample.toggleAttribute('data-i18n-copy', !result.laneLabel);
    this.fields.agarose.textContent = `${result.gelPercentage}%`;
    this.fields.total.textContent = this.number.format(result.totalFragments);
    this.fields.range.textContent = `${result.gelConfig.effectiveRange.map(size => this.number.format(size)).join('–')} bp`;
    this.fields.filter.value = 'all';
    this.fields['export-status'].hidden = true;
    this.scheme.value = Object.hasOwn(this.colorSchemes, result.bandColorScheme)
      ? result.bandColorScheme
      : 'ethidium_bromide';
    this.fields.ladder.disabled = this.ladderBands.length === 0;
    this.fields.ladder.checked = result.showLadder && !this.fields.ladder.disabled;
    this.fields.ladder.parentElement.title = this.ladderName;

    this._renderTable();
    this._updateImage();
  }

  syncViewport() {
    const doc = this.container?.ownerDocument;
    const win = doc?.defaultView || (typeof window !== 'undefined' ? window : null);
    if (win && this._observedWindow !== win) {
      this._detachViewportObserver();
      this._observedWindow = win;
      if (typeof win.ResizeObserver === 'function' && this.imageBox) {
        this._resizeObserver = new win.ResizeObserver(() => this._handleViewportResize());
        this._resizeObserver.observe(this.imageBox);
      }
      win.addEventListener?.('resize', this._boundViewportResize);
      win.addEventListener?.('pagehide', () => this._detachViewportObserver(), { once: true });
    }
    this._handleViewportResize();
    win?.requestAnimationFrame?.(() => this._handleViewportResize());
  }

  _detachViewportObserver() {
    this._resizeObserver?.disconnect();
    this._resizeObserver = null;
    this._observedWindow?.removeEventListener?.('resize', this._boundViewportResize);
    this._observedWindow = null;
  }

  _measureTargetCanvasSize() {
    const doc = this.container?.ownerDocument;
    const isWorkspacePanel = Boolean(doc?.body?.classList?.contains('workspace-panel'));
    const rect = this.imageBox?.getBoundingClientRect?.();
    if (isWorkspacePanel && rect && rect.width >= 200 && rect.height >= 200) {
      return { width: Math.round(rect.width), height: Math.round(rect.height) };
    }
    if (!isWorkspacePanel && rect && rect.width >= 280) {
      const width = Math.min(Math.round(rect.width), 640);
      const height = Math.round((width * this.defaultLayout.height) / this.defaultLayout.width);
      return { width, height };
    }
    return { ...this.defaultLayout };
  }

  _applyCanvasSize() {
    if (!this.canvas) return false;
    const win = this.container?.ownerDocument?.defaultView || (typeof window !== 'undefined' ? window : null);
    const { width, height } = this._measureTargetCanvasSize();
    const scale = Math.max(2, Math.min(win?.devicePixelRatio || 1, 3));
    if (this.layout.width === width && this.layout.height === height && this.canvasScale === scale) {
      return false;
    }
    this.layout = this._computeLayout(width, height);
    this.canvasScale = scale;
    this.canvas.width = Math.round(this.layout.width * scale);
    this.canvas.height = Math.round(this.layout.height * scale);
    this.ctx?.setTransform(this.canvas.width / this.layout.width, 0, 0, this.canvas.height / this.layout.height, 0, 0);
    return true;
  }

  _handleViewportResize() {
    if (!this.ctx || !this.container?.isConnected) return;
    if (!this._applyCanvasSize()) return;
    if (this.result) {
      this.plottedBands = this._getPlottedBands();
      this._updateImage();
    }
  }

  _bindControls(container) {
    this.container = container;
    this.imageBox = container.querySelector('.gel-image');
    this.fields = Object.fromEntries(
      [...container.querySelectorAll('[data-gel]')].map(node => [node.dataset.gel, node])
    );
    this.canvas = container.querySelector('.gel-canvas');
    this.ctx = this.canvas.getContext('2d');
    this._applyCanvasSize();
    this.canvas.hidden = !this.ctx;
    this.fields['image-controls'].hidden = !this.ctx;

    this.scheme = this.fields.scheme;
    const groups = new Map();
    for (const [value, { name, group }] of Object.entries(this.colorSchemes)) {
      if (!groups.has(group)) groups.set(group, document.createElement('optgroup'));
      const option = new Option(name, value);
      option.dataset.i18nCopy = '';
      groups.get(group).append(option);
    }
    const translateGroups = () => {
      for (const [name, group] of groups) group.label = this._copy(name);
    };
    translateGroups();
    this.scheme.replaceChildren(...groups.values());
    window.addEventListener('app-language-changed', () => {
      translateGroups();
      if (this.result && container.isConnected) this._updateImage();
    });
    const updateDisplay = () => {
      this.onDisplayChange({ bandColorScheme: this.scheme.value, showLadder: this.fields.ladder.checked });
      this._updateImage();
    };
    this.scheme.addEventListener('change', updateDisplay);
    this.fields.ladder.addEventListener('change', updateDisplay);

    this.fields.sort.addEventListener('click', () => {
      this.descending = !this.descending;
      this.page = 0;
      this._renderTable();
    });
    this.fields.filter.addEventListener('change', () => {
      this._selectSize(null);
      this.page = 0;
      this._renderTable();
    });
    this.fields.previous.addEventListener('click', () => {
      this.page -= 1;
      this._renderTable();
    });
    this.fields.next.addEventListener('click', () => {
      this.page += 1;
      this._renderTable();
    });
    this.fields.rows.addEventListener('click', event => {
      const button = event.target.closest('button[data-size]');
      if (!button) return;
      const size = Number(button.dataset.size);
      this._selectSize(this.selectedSize === size ? null : size);
    });
    this.fields.clear.addEventListener('click', () => {
      const selectedButton = this.fields.rows.querySelector('button[aria-pressed="true"]');
      this._selectSize(null);
      (selectedButton || this.fields.filter).focus();
    });

    this.canvas.addEventListener('pointermove', event => {
      this.canvas.style.cursor = this._bandAtPointer(event) ? 'pointer' : '';
      const header = this._laneHeaderAtPointer(event);
      this.canvas.title = header ? header.label : '';
    });
    this.canvas.addEventListener('pointerleave', () => {
      this.canvas.title = '';
    });
    this.canvas.addEventListener('click', event => this._selectFromImage(event));

    const pngButton = this.fields.png;
    pngButton.disabled = !this.ctx;
    pngButton.addEventListener('click', () => this._exportPNG());
    this.fields.csv.addEventListener('click', () => this._exportCSV());
  }

  _bandStatus(band) {
    if (band.isInWell) return 'in_well';
    if (band.normalizedPosition >= 1) return 'at_front';
    return band.isSmear ? 'diffuse' : 'in_gel';
  }

  _groupFragments(bands) {
    const sizes = new Map();
    for (const band of bands) {
      const existing = sizes.get(band.size);
      if (existing) {
        existing.count += 1;
      } else {
        sizes.set(band.size, { band, count: 1, status: this._bandStatus(band) });
      }
    }
    return sizes;
  }

  _filteredSizes() {
    const filter = this.fields.filter.value;
    const rows = this.sortedSizes.filter(row => filter === 'all' || row.status === filter);
    return this.descending ? rows : rows.reverse();
  }

  _renderTable() {
    const rows = this._filteredSizes();
    const start = this.page * this.pageSize;
    const end = Math.min(start + this.pageSize, rows.length);
    this.fields.rows.replaceChildren(...rows.slice(start, end).map(row => this._buildRow(row)));
    this.fields.empty.hidden = rows.length > 0;
    this.fields.sort.parentElement.setAttribute('aria-sort', this.descending ? 'descending' : 'ascending');
    this.fields.sort.querySelector('span').textContent = this.descending ? '↓' : '↑';
    this.fields.count.textContent = rows.length
      ? `${this.number.format(start + 1)}–${this.number.format(end)} of ${this.number.format(rows.length)} sizes`
      : '0 sizes';
    window.i18nManager?.bindMessage(
      this.fields.count,
      rows.length ? '{{start}}–{{end}} of {{count}} sizes' : '0 sizes',
      {
        start: this.number.format(start + 1),
        end: this.number.format(end),
        count: this.number.format(rows.length),
      }
    );
    this.fields.previous.disabled = this.page === 0;
    this.fields.next.disabled = end === rows.length;
    this.fields['table-scroll'].scrollTop = 0;
    this._updateRowSelection();
  }

  _buildRow({ band, count, status }) {
    const row = document.createElement('tr');
    const size = document.createElement('button');
    size.type = 'button';
    size.className = 'gel-size-button';
    size.dataset.size = band.size;
    size.textContent = this.number.format(band.size);
    size.setAttribute('aria-label', `${size.textContent} bp`);
    row.insertCell().appendChild(size);
    row.insertCell().textContent = this.number.format(count);
    row.insertCell().textContent = `${(band.normalizedPosition * 100).toFixed(1)}%`;
    const statusCell = row.insertCell();
    statusCell.dataset.status = status;
    statusCell.dataset.i18nCopy = '';
    statusCell.textContent = this.statusLabels[status];
    return row;
  }

  _updateRowSelection() {
    for (const button of this.fields.rows.querySelectorAll('button')) {
      const selected = Number(button.dataset.size) === this.selectedSize;
      button.setAttribute('aria-pressed', String(selected));
      button.closest('tr').classList.toggle('is-selected', selected);
    }
  }

  _selectSize(size) {
    this.selectedSize = size;
    this._updateRowSelection();
    this._updateImage();
  }

  _selectFromImage(event) {
    const hit = this._bandAtPointer(event);
    if (!hit || this.selectedSize === hit.band.size) {
      this._selectSize(null);
      return;
    }
    const filter = this.fields.filter;
    if (filter.value !== 'all' && filter.value !== hit.status) filter.value = 'all';
    const index = this._filteredSizes().findIndex(row => row.band.size === hit.band.size);
    this.page = Math.floor(index / this.pageSize);
    this.selectedSize = hit.band.size;
    this._renderTable();
    this._updateImage();
    const button = this.fields.rows.querySelector('[aria-pressed="true"]');
    button?.scrollIntoView({ block: 'nearest' });
  }

  _pointerCoords(event) {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    return {
      x: ((event.clientX - rect.left) * this.layout.width) / rect.width,
      y: ((event.clientY - rect.top) * this.layout.height) / rect.height,
      rect,
    };
  }

  _laneHeaderAtPointer(event) {
    const coords = this._pointerCoords(event);
    if (!coords) return null;
    return (
      this.laneHeaderHits.find(
        hit => coords.x >= hit.left && coords.x <= hit.right && coords.y >= hit.top && coords.y <= hit.bottom
      ) || null
    );
  }

  _bandAtPointer(event) {
    if (!this.sampleLane) return null;
    const coords = this._pointerCoords(event);
    if (!coords) return null;
    const { x, y, rect } = coords;
    if (Math.abs(x - this.sampleLane.x) > this.sampleLane.width / 2 + 8) return null;

    let nearest = null;
    let distance = (7 * this.layout.height) / rect.height;
    for (const row of this.plottedBands.values()) {
      const offset = Math.abs(this._bandY(row.band) - y);
      if (offset < distance) {
        nearest = row;
        distance = offset;
      }
    }
    return nearest;
  }

  _updateImage() {
    this.fields.swatch.style.backgroundColor = `rgb(${this.colorSchemes[this.scheme.value].rgb})`;
    const selected = this.sizes.get(this.selectedSize);
    this.fields.clear.hidden = !selected;
    if (selected) {
      const { band, count, status } = selected;
      const fragments =
        count === 1
          ? this._copy('1 fragment')
          : this._copy('{{count}} fragments', { count: this.number.format(count) });
      const end = this._copy(this.statusLabels[status]);
      this.fields.detail.textContent = `${this.number.format(band.size)} bp · ${fragments} · ${end}`;
    } else {
      this.fields.detail.textContent = this._copy(
        this.ctx
          ? 'Select a band or a size to inspect it.'
          : 'Gel image is unavailable. Fragment data is available in the table.'
      );
    }
    if (this.ctx) this._drawGel(selected);
  }

  _copy(template, values = {}) {
    return (
      window.i18nManager?.copy(template, values) ??
      template.replace(/\{\{(\w+)\}\}/g, (match, name) => values[name] ?? match)
    );
  }

  _bandY(band) {
    const { start, front } = this.layout;
    return start + band.normalizedPosition * (front - start);
  }

  _measureTextWidth(text) {
    if (!text) return 0;
    return this.ctx?.measureText ? this.ctx.measureText(text).width : text.length * 7;
  }

  _truncateText(text, maxWidth) {
    const ellipsis = '…';
    if (!text) return '';
    if (this._measureTextWidth(text) <= maxWidth) return text;
    if (this._measureTextWidth(ellipsis) > maxWidth) return ellipsis;
    let lo = 0;
    let hi = text.length;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (this._measureTextWidth(`${text.slice(0, mid).trimEnd()}${ellipsis}`) <= maxWidth) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }
    return `${text.slice(0, lo).trimEnd()}${ellipsis}`;
  }

  _wrapLaneLabel(label, maxWidth) {
    const text = String(label ?? '')
      .trim()
      .replace(/\s+/g, ' ');
    if (!text) return { lines: [''], truncated: false };
    if (this._measureTextWidth(text) <= maxWidth) {
      return { lines: [text], truncated: false };
    }

    const parenIndex = text.indexOf(' (');
    if (parenIndex > 0) {
      const primary = text.slice(0, parenIndex).trimEnd();
      const secondary = text.slice(parenIndex + 1).trimStart();
      if (this._measureTextWidth(primary) <= maxWidth) {
        if (this._measureTextWidth(secondary) <= maxWidth) {
          return { lines: [primary, secondary], truncated: false };
        }
        return { lines: [primary, this._truncateText(secondary, maxWidth)], truncated: true };
      }
    }

    const tokens = text.split(/(?<=\s)|(?=\()|(?<=[+/_-])/).filter(Boolean);
    let line1 = '';
    let idx = 0;
    while (idx < tokens.length) {
      const next = `${line1}${tokens[idx]}`;
      if (this._measureTextWidth(next.trimEnd()) <= maxWidth) {
        line1 = next;
        idx += 1;
      } else {
        break;
      }
    }

    line1 = line1.trimEnd();
    let remainder = tokens.slice(idx).join('').trimStart();

    if (!line1) {
      let lo = 1;
      let hi = text.length;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        if (this._measureTextWidth(text.slice(0, mid)) <= maxWidth) {
          lo = mid;
        } else {
          hi = mid - 1;
        }
      }
      line1 = text.slice(0, lo).trimEnd();
      remainder = text.slice(lo).trimStart();
    }

    if (!remainder) return { lines: [line1], truncated: false };
    if (this._measureTextWidth(remainder) <= maxWidth) {
      return { lines: [line1, remainder], truncated: false };
    }
    return { lines: [line1, this._truncateText(remainder, maxWidth)], truncated: true };
  }

  _drawGel(selected) {
    const { ctx, layout } = this;
    const { width, height, well, start, front, footerY } = layout;
    const showLadder = this.fields.ladder.checked;
    const { name, rgb } = this.colorSchemes[this.scheme.value];
    const sampleLanes = this._getSampleLanes();
    const totalLanes = (showLadder ? 1 : 0) + sampleLanes.length;
    const { gelLeft, gelRight, plotWidth } = this._getGelBounds(totalLanes);

    ctx.fillStyle = '#0d131e';
    ctx.fillRect(0, 0, width, height);
    const gel = ctx.createLinearGradient(gelLeft, well, gelRight, front);
    gel.addColorStop(0, '#171f2f');
    gel.addColorStop(1, '#101725');
    ctx.fillStyle = gel;
    ctx.fillRect(gelLeft, well - 8, plotWidth, front - well + 8);
    ctx.strokeStyle = '#364155';
    ctx.strokeRect(gelLeft, well - 8, plotWidth, front - well + 8);

    const innerPad = Math.min(28, Math.max(12, plotWidth * 0.05));
    const usableWidth = Math.max(80, plotWidth - innerPad * 2);
    const slotWidth = usableWidth / totalLanes;
    const laneWidth =
      totalLanes === 1
        ? Math.min(182, Math.max(80, Math.round(slotWidth * 0.48)))
        : totalLanes === 2
          ? Math.min(148, Math.max(76, Math.round(slotWidth * 0.58)))
          : Math.min(126, Math.max(40, Math.round(slotWidth * 0.68)));

    const laneSpec = index => {
      const x = gelLeft + innerPad + slotWidth * (index + 0.5);
      const maxLabelWidth = Math.max(36, Math.min(slotWidth - 12, (x - gelLeft - 4) * 2, (gelRight - x - 4) * 2));
      return { x, width: laneWidth, maxLabelWidth };
    };

    this.laneHeaderHits = [];
    this.renderedSampleLanes = [];

    let slot = 0;
    if (showLadder) {
      this._drawLadder(laneSpec(slot), rgb, gelLeft);
      slot += 1;
    }

    for (let i = 0; i < sampleLanes.length; i++) {
      const laneBox = laneSpec(slot + i);
      this.renderedSampleLanes.push({ box: laneBox, lane: sampleLanes[i] });
      if (i === 0) this.sampleLane = laneBox;
      this._drawLane(laneBox, sampleLanes[i].label || this._copy('Digest'));
      if (i === 0) {
        this._drawSample(rgb);
      } else {
        this._drawLaneBands(laneBox, sampleLanes[i].bands || [], rgb);
      }
    }
    if (selected) this._drawSelection(selected);

    ctx.font = '12px system-ui';
    ctx.fillStyle = '#a8b7cd';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    if (!showLadder) ctx.fillText(this._copy('Well'), gelLeft - 10, start - 11);
    ctx.fillText(this._copy('Front'), gelLeft - 10, front);
    const concentration = this.result.gelPercentage;
    const agarose = this._copy('{{percent}}% agarose', { percent: concentration });
    ctx.fillText(agarose, gelRight, footerY);
    const available = plotWidth - this._measureTextWidth(agarose) - 12;
    if (available > 30) {
      ctx.textAlign = 'left';
      ctx.fillStyle = `rgb(${rgb})`;
      ctx.fillText(this._truncateText(this._copy(name), available), gelLeft, footerY);
    }
  }

  _drawLane({ x, width, maxLabelWidth }, label) {
    const { ctx, layout } = this;
    ctx.fillStyle = '#0a101a';
    ctx.fillRect(x - width / 2, layout.well, width, 10);
    ctx.strokeStyle = '#404d63';
    ctx.strokeRect(x - width / 2, layout.well, width, 10);

    const fontSize = maxLabelWidth < 130 ? 12 : 13;
    ctx.fillStyle = '#e2eaf5';
    ctx.font = `600 ${fontSize}px system-ui`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';

    const { lines } = this._wrapLaneLabel(label, maxLabelWidth);
    const headerTop = layout.topOffset + 6;
    const headerBottom = layout.well - 10;
    const centerY = (headerTop + headerBottom) / 2;

    if (lines.length === 1) {
      ctx.fillText(lines[0], x, centerY);
    } else {
      const lineGap = fontSize + 3;
      ctx.fillText(lines[0], x, centerY - lineGap / 2);
      ctx.fillText(lines[1], x, centerY + lineGap / 2);
    }

    this.laneHeaderHits.push({
      left: x - maxLabelWidth / 2,
      right: x + maxLabelWidth / 2,
      top: headerTop,
      bottom: layout.well,
      label: String(label ?? ''),
    });
  }

  _drawLadder(lane, rgb, gelLeft = this.layout.left) {
    const { ctx, layout } = this;
    this._drawLane(lane, this.ladderName);
    const visible = this.ladderBands
      .filter(band => !band.isInWell && band.normalizedPosition < 1)
      .sort((a, b) => a.normalizedPosition - b.normalizedPosition);
    let previousLabel = layout.start - 16;
    for (const band of visible) {
      const y = this._bandY(band);
      this._drawBand(lane, y, rgb, 0.75, 3);
      if (y - previousLabel < 17 || y > layout.front - 16) continue;
      previousLabel = y;
      ctx.fillStyle = '#a8b7cd';
      ctx.textAlign = 'right';
      ctx.font = '12px system-ui';
      ctx.fillText(this.number.format(band.size), gelLeft - 10, y);
      ctx.fillStyle = '#404d63';
      ctx.fillRect(gelLeft, Math.round(y), 12, 1);
    }
    ctx.fillStyle = '#a8b7cd';
    ctx.textAlign = 'right';
    ctx.font = '12px system-ui';
    ctx.fillText('bp', gelLeft - 10, (layout.topOffset + 6 + layout.well - 10) / 2);
  }

  _getPlottedBands() {
    // Collapse bands at indistinguishable display positions to bound drawing work for large digests.
    const plotted = new Map();
    for (const row of this.sizes.values()) {
      const { band, status } = row;
      if (status === 'in_well' || status === 'at_front') continue;
      const pixel = Math.round(this._bandY(band));
      if (!plotted.has(pixel) || plotted.get(pixel).band.intensity < band.intensity) {
        plotted.set(pixel, row);
      }
    }
    return plotted;
  }

  _drawSample(rgb) {
    for (const { band, count } of this.plottedBands.values()) {
      const intensity = Math.min(1, band.intensity * (0.72 + Math.log2(count) * 0.18));
      const height = Math.max(2, band.bandWidth * 10) * (band.isSmear ? 3 : 1);
      this._drawBand(this.sampleLane, this._bandY(band), rgb, intensity, height);
    }
  }

  _drawLaneBands(laneBox, bands, rgb) {
    const grouped = this._groupFragments(bands);
    for (const { band, count, status } of grouped.values()) {
      if (status === 'in_well' || status === 'at_front') continue;
      const intensity = Math.min(1, band.intensity * (0.72 + Math.log2(count) * 0.18));
      const height = Math.max(2, band.bandWidth * 10) * (band.isSmear ? 3 : 1);
      this._drawBand(laneBox, this._bandY(band), rgb, intensity, height);
    }
  }

  _drawBand({ x, width }, y, rgb, intensity, height) {
    const { ctx } = this;
    const left = x - width * 0.46;
    const right = x + width * 0.46;
    const gradient = ctx.createLinearGradient(left, y, right, y);
    gradient.addColorStop(0, `rgba(${rgb}, 0.05)`);
    gradient.addColorStop(0.18, `rgba(${rgb}, ${intensity})`);
    gradient.addColorStop(0.82, `rgba(${rgb}, ${intensity})`);
    gradient.addColorStop(1, `rgba(${rgb}, 0.05)`);
    ctx.save();
    ctx.shadowColor = `rgba(${rgb}, ${intensity})`;
    ctx.shadowBlur = 8;
    ctx.fillStyle = gradient;
    ctx.fillRect(left, y - height / 2, right - left, height);
    ctx.restore();
  }

  _drawSelection({ band, status }) {
    const { ctx, layout } = this;
    const { x, width } = this.sampleLane;
    const y = status === 'in_well' ? layout.well + 5 : this._bandY(band);
    ctx.strokeStyle = '#e2eaf5';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x - width / 2 - 4, y - 7, width + 8, 14);
    ctx.lineWidth = 1;
  }

  _exportPNG() {
    try {
      this._drawGel();
      this._download(this.canvas.toDataURL('image/png'), 'gel_electrophoresis.png');
    } catch (error) {
      this._showExportError('gel image', error);
    } finally {
      this._updateImage();
    }
  }

  _exportCSV() {
    try {
      const rows = this.result.bands.map(band =>
        [band.index + 1, band.size, (band.normalizedPosition * 100).toFixed(3), this._bandStatus(band)].join(',')
      );
      const csv = ['fragment,size_bp,migration_pct,status', ...rows, ''].join('\r\n');
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      try {
        this._download(url, 'gel_fragments.csv');
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    } catch (error) {
      this._showExportError('fragment data', error);
    }
  }

  _download(url, filename) {
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    try {
      link.click();
      this.fields['export-status'].hidden = true;
    } finally {
      link.remove();
    }
  }

  _showExportError(label, error) {
    console.error(`GelRenderer: Failed to export ${label}`, error);
    const status = this.fields['export-status'];
    status.textContent = `Could not export ${label}.`;
    status.dataset.i18nCopy = '';
    status.hidden = false;
  }
}

if (typeof window !== 'undefined') {
  window.GelRenderer = GelRenderer;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = GelRenderer;
}
