(function () {
  "use strict";

  const data = window.MARKET_DATA;
  const CHART_HEIGHT = 240;
  const CHART_TOP = 24;
  const CHART_BOTTOM_PAD = 38;
  const CHART_LEFT = 52;
  const CHART_RIGHT_PAD = 20;

  const state = {
    events: [],
    instrument: null,
    charts: {
      timeline: newChartState(),
      histogram: newChartState(),
    },
  };

  const ids = [
    "symbolSelect",
    "thresholdInput",
    "startDate",
    "endDate",
    "runButton",
    "resetButton",
    "downloadButton",
    "dataStatus",
    "instrumentMeta",
    "dateMeta",
    "priceMeta",
    "sourceMeta",
    "eventCount",
    "recoveredCount",
    "avgRecovery",
    "medianRecovery",
    "maxDrop",
    "avgDrop",
    "eventTable",
    "timelineChart",
    "histogramChart",
    "timelineHint",
    "histogramHint",
    "tableNote",
  ];

  const el = Object.fromEntries(ids.map((id) => [id, document.getElementById(id)]));
  const tooltip = document.createElement("div");
  tooltip.className = "chart-tooltip";
  tooltip.hidden = true;
  document.body.appendChild(tooltip);

  function newChartState() {
    return {
      offset: 0,
      maxOffset: 0,
      isDragging: false,
      dragMoved: false,
      dragStartX: 0,
      dragStartOffset: 0,
      hoverKey: null,
      points: [],
      bars: [],
      bins: [],
    };
  }

  function formatNumber(value, digits = 2) {
    if (value === null || value === undefined || Number.isNaN(value)) return "N/A";
    return Number(value).toLocaleString("zh-CN", {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
  }

  function formatInteger(value) {
    if (value === null || value === undefined || Number.isNaN(value)) return "N/A";
    return Number(value).toLocaleString("zh-CN", { maximumFractionDigits: 0 });
  }

  function formatPercent(value, digits = 2) {
    if (value === null || value === undefined || Number.isNaN(value)) return "N/A";
    return `${(Number(value) * 100).toFixed(digits)}%`;
  }

  function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
  }

  function clampDate(value, fallback) {
    return value || fallback;
  }

  function parseDate(value) {
    const parsed = Date.parse(`${value}T00:00:00Z`);
    return Number.isNaN(parsed) ? null : parsed;
  }

  function formatDateFromMs(value) {
    return new Date(value).toISOString().slice(0, 10);
  }

  function median(values) {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    if (sorted.length % 2) return sorted[middle];
    return (sorted[middle - 1] + sorted[middle]) / 2;
  }

  function average(values) {
    if (!values.length) return null;
    return values.reduce((sum, value) => sum + value, 0) / values.length;
  }

  function currentPrices() {
    if (!state.instrument) return [];
    return data.prices[state.instrument.id] || [];
  }

  function getInstrument(id) {
    return data.instruments.find((item) => item.id === id) || data.instruments[0] || null;
  }

  function sortedEventsDesc(events) {
    return [...events].sort((a, b) => parseDate(b.date) - parseDate(a.date));
  }

  function initialize() {
    if (!data || !Array.isArray(data.instruments)) {
      document.body.innerHTML = "<main class='shell'><h1>数据文件缺失</h1><p>请先运行 scripts/fetch_market_data.py 生成真实日线数据。</p></main>";
      return;
    }

    el.symbolSelect.innerHTML = data.instruments
      .map((instrument) => {
        const disabled = instrument.status === "ok" ? "" : " disabled";
        return `<option value="${instrument.id}"${disabled}>${instrument.label}</option>`;
      })
      .join("");

    state.instrument = getInstrument(el.symbolSelect.value);
    el.startDate.value = data.requested_start || "1900-01-01";
    el.endDate.value = data.requested_end || "2026-06-05";
    el.dataStatus.textContent = `v3 · 生成时间 ${new Date(data.generated_at).toLocaleString("zh-CN")}`;

    el.symbolSelect.addEventListener("change", () => {
      state.instrument = getInstrument(el.symbolSelect.value);
      resetChartOffsets();
      render();
    });
    el.runButton.addEventListener("click", () => {
      resetChartOffsets();
      render();
    });
    el.thresholdInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        resetChartOffsets();
        render();
      }
    });
    el.resetButton.addEventListener("click", () => {
      el.thresholdInput.value = "4.77";
      el.startDate.value = data.requested_start || "1900-01-01";
      el.endDate.value = data.requested_end || "2026-06-05";
      resetChartOffsets();
      render();
    });
    el.downloadButton.addEventListener("click", downloadCsv);
    addCanvasInteractions(el.timelineChart, "timeline");
    addCanvasInteractions(el.histogramChart, "histogram");

    window.addEventListener("resize", () => {
      drawTimeline(state.events);
      drawHistogram(state.events);
    });

    render();
  }

  function resetChartOffsets() {
    for (const chart of Object.values(state.charts)) {
      chart.offset = 0;
      chart.maxOffset = 0;
      chart.hoverKey = null;
    }
    hideTooltip();
  }

  function analyze() {
    const instrument = state.instrument;
    const rows = currentPrices();
    const start = clampDate(el.startDate.value, data.requested_start);
    const end = clampDate(el.endDate.value, data.requested_end);
    const startMs = parseDate(start);
    const endMs = parseDate(end);
    const thresholdPercent = Math.abs(Number(el.thresholdInput.value || 0));
    const threshold = -thresholdPercent / 100;

    if (!instrument || rows.length < 2 || !startMs || !endMs || !thresholdPercent) {
      return [];
    }

    const events = [];
    for (let index = 1; index < rows.length; index += 1) {
      const row = rows[index];
      const rowMs = parseDate(row.d);
      if (rowMs < startMs || rowMs > endMs) continue;

      const previous = rows[index - 1];
      const previousClose = Number(previous.c);
      const currentClose = Number(row.c);
      if (!(previousClose > 0) || !(currentClose > 0)) continue;

      const drop = currentClose / previousClose - 1;
      if (drop > threshold) continue;

      let recovery = null;
      for (let probe = index + 1; probe < rows.length; probe += 1) {
        const future = rows[probe];
        const futureMs = parseDate(future.d);
        if (futureMs > endMs) break;
        if (Number(future.c) >= previousClose) {
          recovery = {
            date: future.d,
            days: probe - index,
          };
          break;
        }
      }

      events.push({
        symbol: instrument.id,
        date: row.d,
        previousClose,
        close: currentClose,
        drop,
        recoveryDate: recovery ? recovery.date : null,
        recoveryDays: recovery ? recovery.days : null,
      });
    }
    return events;
  }

  function render() {
    state.events = analyze();
    renderMeta();
    renderStats(state.events);
    renderTable(state.events);
    drawTimeline(state.events);
    drawHistogram(state.events);
  }

  function renderMeta() {
    const instrument = state.instrument;
    if (!instrument) return;

    el.instrumentMeta.textContent = `${instrument.label} · ${instrument.asset_type} · 推出/上市 ${instrument.launch_date}`;
    el.dateMeta.textContent =
      instrument.status === "ok" ? `${instrument.first_date} 至 ${instrument.last_date} · ${formatInteger(instrument.row_count)} 条` : "N/A";
    el.priceMeta.textContent = instrument.price_field || "N/A";
    el.sourceMeta.textContent = instrument.source || "N/A";
    if (instrument.source_url) {
      el.sourceMeta.href = instrument.source_url;
      el.sourceMeta.removeAttribute("aria-disabled");
    } else {
      el.sourceMeta.href = "#";
      el.sourceMeta.setAttribute("aria-disabled", "true");
    }
  }

  function renderStats(events) {
    const recovered = events.filter((event) => event.recoveryDays !== null);
    const recoveryDays = recovered.map((event) => event.recoveryDays);
    const drops = events.map((event) => event.drop);

    el.eventCount.textContent = formatInteger(events.length);
    el.recoveredCount.textContent = events.length ? `${recovered.length} / ${events.length} (${Math.round((recovered.length / events.length) * 100)}%)` : "N/A";
    el.avgRecovery.textContent = recoveryDays.length ? formatNumber(average(recoveryDays), 1) : "N/A";
    el.medianRecovery.textContent = recoveryDays.length ? formatNumber(median(recoveryDays), 1) : "N/A";
    el.maxDrop.textContent = drops.length ? formatPercent(Math.min(...drops)) : "N/A";
    el.avgDrop.textContent = drops.length ? formatPercent(average(drops)) : "N/A";

    const threshold = Number(el.thresholdInput.value || 0).toFixed(2);
    el.tableNote.textContent = `当前阈值：单日跌幅 <= -${threshold}%。恢复状态截至 ${el.endDate.value || data.requested_end}。列表按暴跌日期倒序排列。`;
  }

  function renderTable(events) {
    const rows = sortedEventsDesc(events);
    if (!rows.length) {
      el.eventTable.innerHTML = "<tr class='empty-row'><td colspan='7'>当前条件下没有检测到暴跌事件，或该标的无真实数据。</td></tr>";
      return;
    }

    el.eventTable.innerHTML = rows
      .map((event) => {
        const status = event.recoveryDate
          ? "<span class='badge ok'>已恢复</span>"
          : "<span class='badge warn'>未恢复</span>";
        return `
          <tr>
            <td>${event.date}</td>
            <td>${formatNumber(event.previousClose)}</td>
            <td class="down">${formatNumber(event.close)}</td>
            <td class="down">${formatPercent(event.drop)}</td>
            <td>${event.recoveryDate || "-"}</td>
            <td>${event.recoveryDays === null ? "-" : formatInteger(event.recoveryDays)}</td>
            <td>${status}</td>
          </tr>
        `;
      })
      .join("");
  }

  function setupCanvas(canvas) {
    const ratio = Math.max(1, window.devicePixelRatio || 1);
    const rect = canvas.getBoundingClientRect();
    const width = Math.max(1, rect.width || canvas.clientWidth || 800);
    const height = Math.max(1, rect.height || CHART_HEIGHT);
    const pixelWidth = Math.floor(width * ratio);
    const pixelHeight = Math.floor(height * ratio);
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
    const ctx = canvas.getContext("2d");
    if (ctx.setTransform) {
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    } else {
      ctx.scale(ratio, ratio);
    }
    return { ctx, width, height };
  }

  function drawAxes(ctx, width, height) {
    ctx.strokeStyle = "#33373b";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(CHART_LEFT, CHART_TOP);
    ctx.lineTo(CHART_LEFT, height - 32);
    ctx.lineTo(width - CHART_RIGHT_PAD, height - 32);
    ctx.stroke();
  }

  function drawEmpty(canvas, chart, message) {
    const { ctx, width, height } = setupCanvas(canvas);
    chart.points = [];
    chart.bars = [];
    chart.bins = [];
    chart.maxOffset = 0;
    chart.offset = 0;
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = "#8f949b";
    ctx.font = "14px Microsoft YaHei, Arial";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(message, width / 2, height / 2);
  }

  function drawTimeline(events) {
    const chart = state.charts.timeline;
    if (!events.length) {
      el.timelineHint.textContent = "无事件";
      drawEmpty(el.timelineChart, chart, "当前条件下没有暴跌事件");
      return;
    }

    const { ctx, width, height } = setupCanvas(el.timelineChart);
    ctx.clearRect(0, 0, width, height);
    drawAxes(ctx, width, height);

    const dates = events.map((event) => parseDate(event.date));
    const minDate = Math.min(...dates);
    const maxDate = Math.max(...dates);
    const minDrop = Math.min(...events.map((event) => event.drop));
    const right = width - CHART_RIGHT_PAD;
    const bottom = height - CHART_BOTTOM_PAD;
    const plotWidth = Math.max(1, right - CHART_LEFT);
    const contentWidth = Math.max(plotWidth, events.length * 48);
    chart.maxOffset = Math.max(0, CHART_LEFT + contentWidth + CHART_RIGHT_PAD - width);
    chart.offset = clamp(chart.offset, 0, chart.maxOffset);
    chart.points = [];

    ctx.save();
    ctx.beginPath();
    ctx.rect(CHART_LEFT, 0, plotWidth, height);
    ctx.clip();

    sortedEventsDesc(events).forEach((event) => {
      const fraction = minDate === maxDate ? 0.5 : (maxDate - parseDate(event.date)) / (maxDate - minDate);
      const x = CHART_LEFT + fraction * contentWidth - chart.offset;
      if (x < CHART_LEFT - 16 || x > right + 16) return;
      const y = CHART_TOP + (Math.abs(event.drop) / Math.abs(minDrop)) * (bottom - CHART_TOP);
      const radius = event.recoveryDays === null ? 6 : Math.max(3, Math.min(8, 3 + event.recoveryDays / 30));
      const isHover = chart.hoverKey === event.date;
      ctx.beginPath();
      ctx.fillStyle = event.recoveryDays === null ? "#f4b84d" : "#f05c63";
      ctx.globalAlpha = isHover ? 1 : 0.82;
      ctx.arc(x, y, isHover ? radius + 2 : radius, 0, Math.PI * 2);
      ctx.fill();
      if (isHover) {
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      chart.points.push({ x, y, radius: radius + 7, event });
    });
    ctx.restore();
    ctx.globalAlpha = 1;

    drawTimelineLabels(ctx, width, height, minDate, maxDate, contentWidth);
    const visibleRange = visibleDateRange(minDate, maxDate, contentWidth, width);
    el.timelineHint.textContent = chart.maxOffset > 0
      ? `${visibleRange.start} 至 ${visibleRange.end} · 最新在左，左拖或 Shift+下滚看更早`
      : `${events[events.length - 1].date} 至 ${events[0].date}`;
  }

  function drawTimelineLabels(ctx, width, height, minDate, maxDate, contentWidth) {
    const visible = visibleDateRange(minDate, maxDate, contentWidth, width);
    const newestYear = Number(visible.start.slice(0, 4));
    const oldestYear = Number(visible.end.slice(0, 4));
    const visibleYears = Math.max(1, newestYear - oldestYear + 1);
    const step = visibleYears <= 8 ? 1 : visibleYears <= 18 ? 2 : 5;
    const bottom = height - 32;

    ctx.strokeStyle = "#2b2f33";
    ctx.lineWidth = 1;
    ctx.fillStyle = "#8f949b";
    ctx.font = "12px Microsoft YaHei, Arial";
    ctx.textBaseline = "alphabetic";
    ctx.textAlign = "center";

    let tickCount = 0;
    for (let year = Math.floor(newestYear / step) * step; year >= oldestYear; year -= step) {
      if (year > newestYear) continue;
      const yearDate = Date.parse(`${year}-01-01T00:00:00Z`);
      const fraction = maxDate === minDate ? 0.5 : (maxDate - yearDate) / (maxDate - minDate);
      const x = CHART_LEFT + fraction * contentWidth - state.charts.timeline.offset;
      if (x < CHART_LEFT + 18 || x > width - CHART_RIGHT_PAD - 18) continue;
      ctx.beginPath();
      ctx.moveTo(x, bottom - 5);
      ctx.lineTo(x, bottom + 5);
      ctx.stroke();
      ctx.fillText(String(year), x, height - 12);
      tickCount += 1;
    }

    if (!tickCount) {
      ctx.fillStyle = "#8f949b";
      ctx.font = "12px Microsoft YaHei, Arial";
      ctx.textBaseline = "alphabetic";
      ctx.textAlign = "left";
      ctx.fillText(visible.start.slice(0, 4), CHART_LEFT, height - 12);
      ctx.textAlign = "right";
      ctx.fillText(visible.end.slice(0, 4), width - CHART_RIGHT_PAD, height - 12);
    }
  }

  function visibleDateRange(minDate, maxDate, contentWidth, width) {
    const chart = state.charts.timeline;
    const right = width - CHART_RIGHT_PAD;
    const startFraction = clamp(chart.offset / contentWidth, 0, 1);
    const endFraction = clamp((chart.offset + right - CHART_LEFT) / contentWidth, 0, 1);
    const span = maxDate - minDate;
    return {
      start: formatDateFromMs(maxDate - span * startFraction),
      end: formatDateFromMs(maxDate - span * endFraction),
    };
  }

  function buildRecoveryBins(events) {
    const recovered = events.filter((event) => event.recoveryDays !== null);
    if (!recovered.length) return [];
    const maxDays = Math.max(...recovered.map((event) => event.recoveryDays));
    const boundaries = [
      [1, 1],
      [2, 2],
      [3, 3],
      [4, 5],
      [6, 10],
      [11, 15],
      [16, 20],
      [21, 30],
      [31, 40],
      [41, 50],
      [51, 75],
      [76, 100],
      [101, 150],
      [151, 200],
      [201, 300],
      [301, 400],
      [401, 600],
      [601, 900],
      [901, 1200],
      [1201, Infinity],
    ];
    const bins = boundaries
      .filter(([min]) => min <= maxDays)
      .map(([min, max]) => ({
        min,
        max,
        label: max === Infinity ? `${min}+` : min === max ? `${min}` : `${min}-${max}`,
        events: [],
      }));
    recovered.forEach((event) => {
      const bin = bins.find((item) => event.recoveryDays >= item.min && event.recoveryDays <= item.max);
      if (bin) bin.events.push(event);
    });
    return bins;
  }

  function drawHistogram(events) {
    const chart = state.charts.histogram;
    const bins = buildRecoveryBins(events);
    if (!bins.length) {
      el.histogramHint.textContent = "无已恢复事件";
      drawEmpty(el.histogramChart, chart, "当前条件下没有已恢复事件");
      return;
    }

    const { ctx, width, height } = setupCanvas(el.histogramChart);
    ctx.clearRect(0, 0, width, height);
    drawAxes(ctx, width, height);

    const right = width - CHART_RIGHT_PAD;
    const bottom = height - 36;
    const top = CHART_TOP;
    const plotWidth = Math.max(1, right - CHART_LEFT);
    const contentWidth = Math.max(plotWidth, bins.length * 62);
    const maxCount = Math.max(...bins.map((bin) => bin.events.length), 1);
    const slot = contentWidth / bins.length;
    const barWidth = Math.max(18, Math.min(48, slot - 10));
    chart.maxOffset = Math.max(0, CHART_LEFT + contentWidth + CHART_RIGHT_PAD - width);
    chart.offset = clamp(chart.offset, 0, chart.maxOffset);
    chart.bins = bins;
    chart.bars = [];

    ctx.save();
    ctx.beginPath();
    ctx.rect(CHART_LEFT, 0, plotWidth, height);
    ctx.clip();
    bins.forEach((bin, index) => {
      const count = bin.events.length;
      const x = CHART_LEFT + index * slot + (slot - barWidth) / 2 - chart.offset;
      if (x + barWidth < CHART_LEFT || x > right) return;
      const barHeight = (count / maxCount) * (bottom - top);
      const y = bottom - barHeight;
      const isHover = chart.hoverKey === bin.label;
      ctx.fillStyle = isHover ? "#5eb1ff" : "#1677ff";
      ctx.fillRect(x, y, barWidth, barHeight);
      ctx.fillStyle = "#d9ecff";
      ctx.font = "12px Microsoft YaHei, Arial";
      ctx.textAlign = "center";
      ctx.textBaseline = "alphabetic";
      ctx.fillText(String(count), x + barWidth / 2, y - 7);
      ctx.fillStyle = "#8f949b";
      ctx.fillText(bin.label, x + barWidth / 2, height - 12);
      chart.bars.push({ x, y, width: barWidth, height: barHeight, bottom, bin });
    });
    ctx.restore();

    const recoveredCount = events.filter((event) => event.recoveryDays !== null).length;
    const visibleStart = bins[Math.floor((chart.offset / contentWidth) * bins.length)] || bins[0];
    const visibleEnd = bins[Math.min(bins.length - 1, Math.floor(((chart.offset + plotWidth) / contentWidth) * bins.length))] || bins[bins.length - 1];
    el.histogramHint.textContent = chart.maxOffset > 0
      ? `${visibleStart.label} 至 ${visibleEnd.label} 天 · ${recoveredCount} 个已恢复事件 · 可拖动/Shift+滚轮`
      : `${recoveredCount} 个已恢复事件`;
  }

  function addCanvasInteractions(canvas, chartKey) {
    canvas.addEventListener("wheel", (event) => {
      if (!event.shiftKey) return;
      const chart = state.charts[chartKey];
      if (!chart.maxOffset) return;
      if (event.preventDefault) event.preventDefault();
      const delta = normalizedWheelDelta(event, canvas);
      if (!delta) return;
      chart.offset = clamp(chart.offset + delta, 0, chart.maxOffset);
      chart.hoverKey = null;
      hideTooltip();
      redrawChart(chartKey);
    }, { passive: false });

    canvas.addEventListener("pointerdown", (event) => {
      const chart = state.charts[chartKey];
      chart.isDragging = true;
      chart.dragMoved = false;
      chart.dragStartX = event.clientX;
      chart.dragStartOffset = chart.offset;
      canvas.classList.add("dragging");
      if (canvas.setPointerCapture && event.pointerId !== undefined) {
        canvas.setPointerCapture(event.pointerId);
      }
      hideTooltip();
    });

    canvas.addEventListener("pointermove", (event) => {
      const chart = state.charts[chartKey];
      if (chart.isDragging) {
        const delta = event.clientX - chart.dragStartX;
        if (Math.abs(delta) > 2) chart.dragMoved = true;
        chart.offset = clamp(chart.dragStartOffset - delta, 0, chart.maxOffset);
        chart.hoverKey = null;
        hideTooltip();
        redrawChart(chartKey);
        return;
      }
      updateHover(canvas, chartKey, event);
    });

    const endDrag = (event) => {
      const chart = state.charts[chartKey];
      if (!chart.isDragging) return;
      chart.isDragging = false;
      canvas.classList.remove("dragging");
      if (canvas.releasePointerCapture && event.pointerId !== undefined) {
        canvas.releasePointerCapture(event.pointerId);
      }
      if (!chart.dragMoved) updateHover(canvas, chartKey, event);
    };

    canvas.addEventListener("pointerup", endDrag);
    canvas.addEventListener("pointercancel", endDrag);
    canvas.addEventListener("pointerleave", () => {
      if (!state.charts[chartKey].isDragging) {
        state.charts[chartKey].hoverKey = null;
        hideTooltip();
        redrawChart(chartKey);
      }
    });
  }

  function normalizedWheelDelta(event, canvas) {
    const rawY = Number(event.deltaY || 0);
    const rawX = Number(event.deltaX || 0);
    let delta = Math.abs(rawY) >= Math.abs(rawX) ? rawY : rawX;
    if (event.deltaMode === 1) delta *= 18;
    if (event.deltaMode === 2) delta *= canvas.getBoundingClientRect().width || 720;
    return delta;
  }

  function redrawChart(chartKey) {
    if (chartKey === "timeline") {
      drawTimeline(state.events);
    } else {
      drawHistogram(state.events);
    }
  }

  function updateHover(canvas, chartKey, event) {
    const point = localPoint(canvas, event);
    const chart = state.charts[chartKey];
    let hit = null;

    if (chartKey === "timeline") {
      hit = findTimelineHit(chart.points, point);
      chart.hoverKey = hit ? hit.event.date : null;
    } else {
      hit = findHistogramHit(chart.bars, point);
      chart.hoverKey = hit ? hit.bin.label : null;
    }

    redrawChart(chartKey);
    if (!hit) {
      hideTooltip();
      return;
    }
    showTooltip(event.clientX, event.clientY, chartKey === "timeline" ? timelineTooltip(hit.event) : histogramTooltip(hit.bin));
  }

  function localPoint(canvas, event) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
    };
  }

  function findTimelineHit(points, point) {
    let winner = null;
    let winnerDistance = Infinity;
    points.forEach((item) => {
      const distance = Math.hypot(point.x - item.x, point.y - item.y);
      if (distance <= item.radius && distance < winnerDistance) {
        winner = item;
        winnerDistance = distance;
      }
    });
    return winner;
  }

  function findHistogramHit(bars, point) {
    return bars.find((bar) => (
      point.x >= bar.x &&
      point.x <= bar.x + bar.width &&
      point.y >= Math.min(bar.y, bar.bottom - 8) - 12 &&
      point.y <= bar.bottom
    ));
  }

  function timelineTooltip(event) {
    const recovery = event.recoveryDate
      ? `<span class="ok-text">已恢复：${event.recoveryDate}，${event.recoveryDays} 个交易日</span>`
      : '<span class="warn-text">截至当前结束日仍未恢复</span>';
    return `
      <strong>暴跌日期 ${event.date}</strong>
      <div>暴跌前收盘：${formatNumber(event.previousClose)}</div>
      <div>暴跌日收盘：${formatNumber(event.close)}</div>
      <div class="danger-text">跌幅：${formatPercent(event.drop)}</div>
      <div>${recovery}</div>
    `;
  }

  function histogramTooltip(bin) {
    const events = bin.events;
    const drops = events.map((event) => event.drop);
    const days = events.map((event) => event.recoveryDays);
    const newest = sortedEventsDesc(events)[0];
    return `
      <strong>恢复天数 ${bin.label}</strong>
      <div>事件数：${events.length}</div>
      <div>平均恢复：${formatNumber(average(days), 1)} 个交易日</div>
      <div class="danger-text">平均跌幅：${formatPercent(average(drops))}</div>
      <div>最近事件：${newest ? newest.date : "N/A"}</div>
    `;
  }

  function showTooltip(clientX, clientY, html) {
    tooltip.innerHTML = html;
    tooltip.hidden = false;
    const offset = 14;
    const width = tooltip.offsetWidth || 240;
    const height = tooltip.offsetHeight || 120;
    const left = clamp(clientX + offset, 8, Math.max(8, window.innerWidth - width - 8));
    const top = clamp(clientY + offset, 8, Math.max(8, window.innerHeight - height - 8));
    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${top}px`;
  }

  function hideTooltip() {
    tooltip.hidden = true;
  }

  function downloadCsv() {
    const rows = [
      ["symbol", "drop_date", "previous_close", "drop_close", "drop_percent", "recovery_date", "recovery_trading_days", "status"],
      ...sortedEventsDesc(state.events).map((event) => [
        event.symbol,
        event.date,
        event.previousClose.toFixed(6),
        event.close.toFixed(6),
        (event.drop * 100).toFixed(6),
        event.recoveryDate || "",
        event.recoveryDays === null ? "" : String(event.recoveryDays),
        event.recoveryDate ? "recovered" : "unrecovered",
      ]),
    ];
    const csv = rows.map((row) => row.map(csvCell).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${state.instrument.id}_drop_recovery_${el.thresholdInput.value || "threshold"}pct_v3.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  function csvCell(value) {
    const text = String(value);
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }

  window.__DASHBOARD_V3__ = {
    state,
    render,
    analyze,
    sortedEventsDesc,
  };

  initialize();
})();
