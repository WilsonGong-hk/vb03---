# 暴跌统计 - 单日暴跌检测与恢复分析

这是一个本地 HTML 看板，用真实日线数据统计单日暴跌事件与恢复天数。

## 标的顺序

1. Nasdaq-100
2. S&P 500
3. QQQ
4. QQQM
5. TQQQ
6. SPY
7. VOO

## 数据与口径

- 请求区间：1900-01-01 到 2026-06-05。
- 所有标的均过滤到其官方推出/上市日期之后；例如 S&P 500 不使用 1957-03-04 之前的前身序列。
- 优先数据源：Yahoo Finance Chart API。
- 备用数据源：Stooq CSV。
- ETF 优先使用 `Adj Close`，指数使用指数收盘价。
- 不补齐、不模拟、不向前外推；无真实数据时显示 N/A。
- 暴跌规则：当日分析价 / 前一交易日分析价 - 1 <= -阈值。
- 恢复规则：暴跌后第一个收盘分析价 >= 暴跌前一交易日收盘分析价。
- 恢复天数按交易日计算。

## 使用

生成或刷新数据：

```powershell
& "C:\Users\Gong9\.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe" scripts\fetch_market_data.py
```

打开 `index-v3.html` 查看最新版看板。旧版入口仍保留为 `index.html` 和 `index-v2.html`。

## v2 验收

```powershell
& "C:\Users\Gong9\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe" --check assets\app-v2.js
& "C:\Users\Gong9\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe" scripts\test_dashboard_v2.js
```

v2 修复了重复查询导致图表变高的问题，并为暴跌时间轴、恢复天数分布加入拖动和悬停明细。历史暴跌列表按暴跌日期倒序排列。

v3 将暴跌时间轴改为最新日期在左、越往右越早，并压密年份刻度；拖动采用自然手感，向左拖动查看更早年份，向右拖回更新年份。也支持 Excel 风格的 `Shift + 滚轮`：下滑向右浏览，上滚向左浏览。恢复天数分布把 1-50 天区间进一步细分。
