(function () {
  "use strict";

  const data = window.MARKET_DATA;
  const state = {
    events: [],
    instrument: null,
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

  function clampDate(value, fallback) {
    return value || fallback;
  }

  function parseDate(value) {
    const parsed = Date.parse(`${value}T00:00:00Z`);
    return Number.isNaN(parsed) ? null : parsed;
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
    el.dataStatus.textContent = `生成时间 ${new Date(data.generated_at).toLocaleString("zh-CN")}`;

    el.symbolSelect.addEventListener("change", () => {
      state.instrument = getInstrument(el.symbolSelect.value);
      render();
    });
    el.runButton.addEventListener("click", render);
    el.thresholdInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter") render();
    });
    el.resetButton.addEventListener("click", () => {
      el.thresholdInput.value = "4.77";
      el.startDate.value = data.requested_start || "1900-01-01";
      el.endDate.value = data.requested_end || "2026-06-05";
      render();
    });
    el.downloadButton.addEventListener("click", downloadCsv);

    window.addEventListener("resize", () => {
      drawTimeline(state.events);
      drawHistogram(state.events);
    });

    render();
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
    el.tableNote.textContent = `当前阈值：单日跌幅 <= -${threshold}%。恢复状态截至 ${el.endDate.value || data.requested_end}。`;
  }

  function renderTable(events) {
    if (!events.length) {
      el.eventTable.innerHTML = "<tr class='empty-row'><td colspan='7'>当前条件下没有检测到暴跌事件，或该标的无真实数据。</td></tr>";
      return;
    }

    el.eventTable.innerHTML = events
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
    const ratio = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    canvas.width = Math.max(1, Math.floor(rect.width * ratio));
    canvas.height = Math.max(1, Math.floor(Number(canvas.getAttribute("height")) * ratio));
    const ctx = canvas.getContext("2d");
    ctx.scale(ratio, ratio);
    return { ctx, width: rect.width, height: Number(canvas.getAttribute("height")) };
  }

  function drawAxes(ctx, width, height) {
    ctx.strokeStyle = "#33373b";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(42, 18);
    ctx.lineTo(42, height - 32);
    ctx.lineTo(width - 16, height - 32);
    ctx.stroke();
  }

  function drawEmpty(canvas, message) {
    const { ctx, width, height } = setupCanvas(canvas);
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = "#8f949b";
    ctx.font = "14px Microsoft YaHei, Arial";
    ctx.textAlign = "center";
    ctx.fillText(message, width / 2, height / 2);
  }

  function drawTimeline(events) {
    if (!events.length) {
      el.timelineHint.textContent = "无事件";
      drawEmpty(el.timelineChart, "当前条件下没有暴跌事件");
      return;
    }

    const { ctx, width, height } = setupCanvas(el.timelineChart);
    ctx.clearRect(0, 0, width, height);
    drawAxes(ctx, width, height);

    const dates = events.map((event) => parseDate(event.date));
    const minDate = Math.min(...dates);
    const maxDate = Math.max(...dates);
    const minDrop = Math.min(...events.map((event) => event.drop));
    const left = 50;
    const right = width - 20;
    const top = 24;
    const bottom = height - 38;

    ctx.fillStyle = "#8f949b";
    ctx.font = "12px Microsoft YaHei, Arial";
    ctx.textAlign = "left";
    ctx.fillText(new Date(minDate).getUTCFullYear(), left, height - 12);
    ctx.textAlign = "right";
    ctx.fillText(new Date(maxDate).getUTCFullYear(), right, height - 12);

    events.forEach((event) => {
      const x = minDate === maxDate ? (left + right) / 2 : left + ((parseDate(event.date) - minDate) / (maxDate - minDate)) * (right - left);
      const y = top + (Math.abs(event.drop) / Math.abs(minDrop)) * (bottom - top);
      const radius = event.recoveryDays === null ? 6 : Math.max(3, Math.min(8, 3 + event.recoveryDays / 30));
      ctx.beginPath();
      ctx.fillStyle = event.recoveryDays === null ? "#f4b84d" : "#f05c63";
      ctx.globalAlpha = 0.82;
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.globalAlpha = 1;

    el.timelineHint.textContent = `${events[0].date} 至 ${events[events.length - 1].date}`;
  }

  function drawHistogram(events) {
    const recovered = events.filter((event) => event.recoveryDays !== null);
    if (!recovered.length) {
      el.histogramHint.textContent = "无已恢复事件";
      drawEmpty(el.histogramChart, "当前条件下没有已恢复事件");
      return;
    }

    const bins = [
      { label: "1-5", min: 1, max: 5, count: 0 },
      { label: "6-20", min: 6, max: 20, count: 0 },
      { label: "21-60", min: 21, max: 60, count: 0 },
      { label: "61-120", min: 61, max: 120, count: 0 },
      { label: "121+", min: 121, max: Infinity, count: 0 },
    ];
    recovered.forEach((event) => {
      const bin = bins.find((item) => event.recoveryDays >= item.min && event.recoveryDays <= item.max);
      if (bin) bin.count += 1;
    });

    const { ctx, width, height } = setupCanvas(el.histogramChart);
    ctx.clearRect(0, 0, width, height);
    drawAxes(ctx, width, height);

    const left = 52;
    const right = width - 20;
    const bottom = height - 36;
    const top = 24;
    const maxCount = Math.max(...bins.map((bin) => bin.count), 1);
    const gap = 12;
    const barWidth = (right - left - gap * (bins.length - 1)) / bins.length;

    bins.forEach((bin, index) => {
      const x = left + index * (barWidth + gap);
      const barHeight = (bin.count / maxCount) * (bottom - top);
      ctx.fillStyle = "#1677ff";
      ctx.fillRect(x, bottom - barHeight, barWidth, barHeight);
      ctx.fillStyle = "#d9ecff";
      ctx.font = "12px Microsoft YaHei, Arial";
      ctx.textAlign = "center";
      ctx.fillText(String(bin.count), x + barWidth / 2, bottom - barHeight - 7);
      ctx.fillStyle = "#8f949b";
      ctx.fillText(bin.label, x + barWidth / 2, height - 12);
    });

    el.histogramHint.textContent = `${recovered.length} 个已恢复事件`;
  }

  function downloadCsv() {
    const rows = [
      ["symbol", "drop_date", "previous_close", "drop_close", "drop_percent", "recovery_date", "recovery_trading_days", "status"],
      ...state.events.map((event) => [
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
    link.download = `${state.instrument.id}_drop_recovery_${el.thresholdInput.value || "threshold"}pct.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  function csvCell(value) {
    const text = String(value);
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }

  initialize();
})();
