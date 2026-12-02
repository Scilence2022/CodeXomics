(function () {
  'use strict';

  function renderBedGraphChart(svg, intervals, viewport, minValue, maxValue, color) {
    const width = 800;
    const height = 30;
    const padding = 2;
    const magnitude = Math.max(Math.abs(minValue), Math.abs(maxValue)) || 1;
    const min = Math.min(0, minValue / magnitude);
    const max = Math.max(0, maxValue / magnitude);
    const y = value => padding + ((max - value / magnitude) / (max - min || 1)) * (height - 2 * padding);
    const baseline = max === min ? height - padding : y(0);
    const x = position => ((position - viewport.start) / (viewport.end - viewport.start)) * width;
    const pathData = intervals.map(({ start, end, value }) => {
      const left = x(Math.max(start, viewport.start));
      const right = x(Math.min(end, viewport.end));
      const top = value === 0 ? baseline - 0.5 : y(value);
      return `M ${left} ${baseline} V ${top} H ${right} V ${baseline} Z`;
    });

    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svg.setAttribute('preserveAspectRatio', 'none');
    const path = svg.ownerDocument.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute('d', pathData.join(' '));
    path.setAttribute('fill', color);
    svg.appendChild(path);
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = renderBedGraphChart;
  } else {
    globalThis.renderBedGraphChart = renderBedGraphChart;
  }
})();
