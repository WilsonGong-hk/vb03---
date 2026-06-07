const fs = require("fs");
const vm = require("vm");

class ClassList {
  constructor() {
    this.values = new Set();
  }
  add(value) {
    this.values.add(value);
  }
  remove(value) {
    this.values.delete(value);
  }
  contains(value) {
    return this.values.has(value);
  }
}

class Element {
  constructor(id, tagName = "div") {
    this.id = id;
    this.tagName = tagName;
    this.value = "";
    this.textContent = "";
    this._innerHTML = "";
    this.hidden = false;
    this.href = "";
    this.style = {};
    this.children = [];
    this.listeners = {};
    this.classList = new ClassList();
    this.offsetWidth = 240;
    this.offsetHeight = 120;
  }
  set innerHTML(value) {
    this._innerHTML = value;
    this.textContent = String(value).replace(/<[^>]+>/g, "");
  }
  get innerHTML() {
    return this._innerHTML;
  }
  appendChild(child) {
    this.children.push(child);
    return child;
  }
  remove() {}
  click() {}
  addEventListener(type, handler) {
    if (!this.listeners[type]) this.listeners[type] = [];
    this.listeners[type].push(handler);
  }
  dispatchEvent(type, event = {}) {
    const payload = {
      clientX: 0,
      clientY: 0,
      pointerId: 1,
      key: "",
      shiftKey: false,
      deltaX: 0,
      deltaY: 0,
      deltaMode: 0,
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
      ...event,
    };
    for (const handler of this.listeners[type] || []) handler(payload);
  }
  setAttribute(name, value) {
    this[name] = value;
  }
  removeAttribute(name) {
    delete this[name];
  }
  getBoundingClientRect() {
    return { left: 0, top: 0, width: 720, height: 240 };
  }
  setPointerCapture() {}
  releasePointerCapture() {}
}

class CanvasElement extends Element {
  constructor(id) {
    super(id, "canvas");
    this.width = 0;
    this.height = 0;
    this.clientWidth = 720;
  }
  getContext() {
    const noop = () => {};
    return {
      setTransform: noop,
      scale: noop,
      clearRect: noop,
      fillRect: noop,
      beginPath: noop,
      moveTo: noop,
      lineTo: noop,
      stroke: noop,
      arc: noop,
      fill: noop,
      save: noop,
      restore: noop,
      rect: noop,
      clip: noop,
      fillText: noop,
      set fillStyle(value) {},
      set strokeStyle(value) {},
      set lineWidth(value) {},
      set font(value) {},
      set textAlign(value) {},
      set textBaseline(value) {},
      set globalAlpha(value) {},
    };
  }
}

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

const elements = Object.fromEntries(ids.map((id) => [
  id,
  id.endsWith("Chart") ? new CanvasElement(id) : new Element(id),
]));
elements.thresholdInput.value = "4.77";
elements.startDate.value = "1900-01-01";
elements.endDate.value = "2026-06-05";

const document = {
  body: new Element("body", "body"),
  getElementById(id) {
    return elements[id] || null;
  },
  createElement(tagName) {
    return new Element("", tagName);
  },
};

const window = {
  MARKET_DATA: JSON.parse(fs.readFileSync("data/market-data.json", "utf8")),
  devicePixelRatio: 2,
  innerWidth: 1200,
  innerHeight: 800,
  addEventListener() {},
};

const context = {
  window,
  document,
  Blob: class Blob {},
  URL: {
    createObjectURL() {
      return "blob:test";
    },
    revokeObjectURL() {},
  },
  Date,
  Math,
  Number,
  String,
  Array,
  Object,
  Set,
  console,
};
context.globalThis = context;

vm.createContext(context);
vm.runInContext(fs.readFileSync("assets/app-v3.js", "utf8"), context, {
  filename: "assets/app-v3.js",
});

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const dashboard = context.window.__DASHBOARD_V3__;
elements.symbolSelect.value = "QQQ";
elements.symbolSelect.dispatchEvent("change");
elements.startDate.value = "2020-01-01";
elements.endDate.value = "2026-06-05";
elements.runButton.dispatchEvent("click");

const expectedHeight = elements.timelineChart.height;
for (let index = 0; index < 8; index += 1) {
  elements.runButton.dispatchEvent("click");
}
assert(elements.timelineChart.height === expectedHeight, "timeline canvas height grew after repeated queries");
assert(elements.histogramChart.height === expectedHeight, "histogram canvas height grew after repeated queries");

assert(dashboard.state.events.length === 13, "QQQ default event count should be 13");
assert(elements.eventTable.innerHTML.trim().startsWith("<tr>\n            <td>2026-06-05</td>"), "event table is not sorted newest first");

dashboard.state.charts.timeline.offset = 0;
dashboard.render();
const timelinePoint = dashboard.state.charts.timeline.points[0];
assert(timelinePoint.event.date === "2026-06-05", "timeline should place newest event first at the left");
elements.timelineChart.dispatchEvent("pointermove", { clientX: timelinePoint.x, clientY: timelinePoint.y });
const tooltip = document.body.children[0];
assert(tooltip.hidden === false, "timeline hover did not show tooltip");
assert(tooltip.innerHTML.includes("暴跌日期"), "timeline tooltip missing event details");

dashboard.render();
const histogram = dashboard.state.charts.histogram;
assert(histogram.bars.length > 0, "histogram bars were not drawn");
const bar = histogram.bars.find((item) => item.bin.events.length > 0);
elements.histogramChart.dispatchEvent("pointermove", { clientX: bar.x + 2, clientY: Math.max(bar.y + 2, bar.bottom - 10) });
assert(tooltip.hidden === false, "histogram hover did not show tooltip");
assert(tooltip.innerHTML.includes("恢复天数"), "histogram tooltip missing bin details");

assert(dashboard.state.charts.histogram.bins.some((bin) => bin.label === "1"), "histogram should split 1-day recoveries");
assert(dashboard.state.charts.histogram.bins.some((bin) => bin.label === "4-5"), "histogram should split early recovery days in detail");
assert(dashboard.state.charts.histogram.bins.some((bin) => bin.label === "41-50"), "histogram should keep 1-50 days detailed");
dashboard.state.charts.histogram.offset = 0;
dashboard.render();
const histogramStart = dashboard.state.charts.histogram.offset;
elements.histogramChart.dispatchEvent("wheel", { shiftKey: true, deltaY: 120 });
assert(dashboard.state.charts.histogram.offset > histogramStart, "shift+wheel down should move histogram right");
const histogramRight = dashboard.state.charts.histogram.offset;
elements.histogramChart.dispatchEvent("wheel", { shiftKey: true, deltaY: -120 });
assert(dashboard.state.charts.histogram.offset < histogramRight, "shift+wheel up should move histogram left");

elements.symbolSelect.value = "NDX";
elements.symbolSelect.dispatchEvent("change");
elements.startDate.value = "1900-01-01";
elements.endDate.value = "2026-06-05";
elements.runButton.dispatchEvent("click");
const timeline = dashboard.state.charts.timeline;
assert(timeline.maxOffset > 0, "long timeline should be horizontally draggable");
const timelineStart = timeline.offset;
elements.timelineChart.dispatchEvent("pointerdown", { clientX: 620, clientY: 120 });
elements.timelineChart.dispatchEvent("pointermove", { clientX: 360, clientY: 120 });
elements.timelineChart.dispatchEvent("pointerup", { clientX: 360, clientY: 120 });
assert(timeline.offset > timelineStart, "left drag should move timeline toward older years");
const olderOffset = timeline.offset;
elements.timelineChart.dispatchEvent("pointerdown", { clientX: 360, clientY: 120 });
elements.timelineChart.dispatchEvent("pointermove", { clientX: 620, clientY: 120 });
elements.timelineChart.dispatchEvent("pointerup", { clientX: 620, clientY: 120 });
assert(timeline.offset < olderOffset, "right drag should move timeline back toward newer years");
timeline.offset = 0;
dashboard.render();
const wheelStart = timeline.offset;
elements.timelineChart.dispatchEvent("wheel", { shiftKey: true, deltaY: 120 });
assert(timeline.offset > wheelStart, "shift+wheel down should move timeline right toward older years");
const wheelOlder = timeline.offset;
elements.timelineChart.dispatchEvent("wheel", { shiftKey: true, deltaY: -120 });
assert(timeline.offset < wheelOlder, "shift+wheel up should move timeline left toward newer years");

console.log("dashboard v3 checks passed");
