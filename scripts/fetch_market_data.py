from __future__ import annotations

import csv
import hashlib
import json
import math
import os
import re
import statistics
import subprocess
import sys
import time
from dataclasses import dataclass
from datetime import date, datetime, time as dtime, timedelta, timezone
from pathlib import Path
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlencode
from urllib.request import Request, urlopen


START_DATE = date(1900, 1, 1)
END_DATE = date(2026, 6, 5)
ROOT = Path(__file__).resolve().parents[1]
DATA_DIR = ROOT / "data"
RAW_DIR = DATA_DIR / "raw"
CURL_COOKIE_JAR = DATA_DIR / ".curl-cookies.txt"
USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/125.0 Safari/537.36"
)


@dataclass(frozen=True)
class Instrument:
    id: str
    label: str
    yahoo_symbol: str
    stooq_symbol: str
    asset_type: str
    launch_date: str
    reference: str


INSTRUMENTS: list[Instrument] = [
    Instrument(
        id="NDX",
        label="Nasdaq-100",
        yahoo_symbol="^NDX",
        stooq_symbol="^ndx",
        asset_type="指数",
        launch_date="1985-01-31",
        reference="https://www.nasdaq.com/newsroom/celebrating-40-year-rise-nasdaq-100-index",
    ),
    Instrument(
        id="SPX",
        label="S&P 500",
        yahoo_symbol="^GSPC",
        stooq_symbol="^spx",
        asset_type="指数",
        launch_date="1957-03-04",
        reference="https://www.spglobal.com/spdji/en/indices/equity/sp-500/",
    ),
    Instrument(
        id="QQQ",
        label="QQQ",
        yahoo_symbol="QQQ",
        stooq_symbol="qqq.us",
        asset_type="ETF",
        launch_date="1999-03-10",
        reference="https://www.invesco.com/us/financial-products/etfs/product-detail?audienceType=investors&productId=QQQ&ticker=QQQ",
    ),
    Instrument(
        id="QQQM",
        label="QQQM",
        yahoo_symbol="QQQM",
        stooq_symbol="qqqm.us",
        asset_type="ETF",
        launch_date="2020-10-13",
        reference="https://www.invesco.com/us/en/financial-products/etfs/invesco-nasdaq-100-etf.html",
    ),
    Instrument(
        id="TQQQ",
        label="TQQQ",
        yahoo_symbol="TQQQ",
        stooq_symbol="tqqq.us",
        asset_type="3x ETF",
        launch_date="2010-02-09",
        reference="https://www.proshares.com/our-etfs/leveraged-and-inverse/tqqq",
    ),
    Instrument(
        id="SPY",
        label="SPY",
        yahoo_symbol="SPY",
        stooq_symbol="spy.us",
        asset_type="ETF",
        launch_date="1993-01-22",
        reference="https://www.ssga.com/us/en/intermediary/etfs/state-street-spdr-sp-500-etf-trust-spy",
    ),
    Instrument(
        id="VOO",
        label="VOO",
        yahoo_symbol="VOO",
        stooq_symbol="voo.us",
        asset_type="ETF",
        launch_date="2010-09-07",
        reference="https://investor.vanguard.com/investment-products/etfs/profile/voo",
    ),
]


def iso_to_yyyymmdd(value: date) -> str:
    return value.strftime("%Y%m%d")


def as_epoch(value: date) -> int:
    return int(datetime.combine(value, dtime.min, tzinfo=timezone.utc).timestamp())


def date_from_epoch(seconds: int | float) -> date:
    return (datetime(1970, 1, 1, tzinfo=timezone.utc) + timedelta(seconds=seconds)).date()


def request_text(url: str) -> str:
    headers = {"User-Agent": USER_AGENT}
    request = Request(url, headers=headers)
    try:
        with urlopen(request, timeout=40) as response:
            return response.read().decode("utf-8")
    except (HTTPError, URLError, TimeoutError):
        text = curl_get(url)
        if "This site requires JavaScript to verify your browser" in text:
            solve_stooq_browser_check(text)
            text = curl_get(url)
        return text


def curl_get(url: str) -> str:
    DATA_DIR.mkdir(exist_ok=True)
    command = [
        "curl.exe",
        "--ssl-no-revoke",
        "-L",
        "--silent",
        "--show-error",
        "--max-time",
        "80",
        "-A",
        USER_AGENT,
        "-b",
        str(CURL_COOKIE_JAR),
        "-c",
        str(CURL_COOKIE_JAR),
        url,
    ]
    completed = subprocess.run(command, check=True, capture_output=True)
    return completed.stdout.decode("utf-8", errors="replace")


def curl_post(url: str, body: str) -> str:
    command = [
        "curl.exe",
        "--ssl-no-revoke",
        "-L",
        "--silent",
        "--show-error",
        "--max-time",
        "80",
        "-A",
        USER_AGENT,
        "-H",
        "Content-Type: application/x-www-form-urlencoded",
        "-b",
        str(CURL_COOKIE_JAR),
        "-c",
        str(CURL_COOKIE_JAR),
        "-d",
        body,
        url,
    ]
    completed = subprocess.run(command, check=True, capture_output=True)
    return completed.stdout.decode("utf-8", errors="replace")


def solve_stooq_browser_check(html: str) -> None:
    match = re.search(r'const c="([^"]+)",d=(\d+)', html)
    if not match:
        raise RuntimeError("Stooq browser verification challenge was not parseable")
    challenge = match.group(1)
    difficulty = int(match.group(2))
    prefix = "0" * difficulty
    nonce = 0
    while True:
        digest = hashlib.sha256(f"{challenge}{nonce}".encode("utf-8")).hexdigest()
        if digest.startswith(prefix):
            break
        nonce += 1
    curl_post(
        "https://stooq.com/__verify",
        f"c={quote(challenge, safe='')}&n={nonce}",
    )


def clean_number(value: Any) -> float | None:
    if value is None:
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if math.isnan(number) or math.isinf(number):
        return None
    return number


def fetch_yahoo(instrument: Instrument) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    params = urlencode(
        {
            "period1": as_epoch(START_DATE),
            "period2": as_epoch(END_DATE + timedelta(days=1)),
            "interval": "1d",
            "events": "history",
            "includeAdjustedClose": "true",
        }
    )
    url = (
        "https://query1.finance.yahoo.com/v8/finance/chart/"
        f"{quote(instrument.yahoo_symbol, safe='')}?{params}"
    )
    payload = json.loads(request_text(url))
    result = payload.get("chart", {}).get("result") or []
    if not result:
        error = payload.get("chart", {}).get("error")
        raise RuntimeError(f"Yahoo Finance returned no result: {error}")

    item = result[0]
    timestamps = item.get("timestamp") or []
    quote_data = (item.get("indicators", {}).get("quote") or [{}])[0]
    adj_data = (item.get("indicators", {}).get("adjclose") or [{}])[0]
    adj_closes = adj_data.get("adjclose") or []
    rows: list[dict[str, Any]] = []

    for index, timestamp in enumerate(timestamps):
        row_date = date_from_epoch(timestamp)
        if row_date < START_DATE or row_date > END_DATE:
            continue
        raw_close = clean_number((quote_data.get("close") or [None])[index])
        adj_close = clean_number(adj_closes[index] if index < len(adj_closes) else None)
        close_for_analysis = adj_close if adj_close is not None else raw_close
        if close_for_analysis is None:
            continue
        rows.append(
            {
                "date": row_date.isoformat(),
                "open": clean_number((quote_data.get("open") or [None])[index]),
                "high": clean_number((quote_data.get("high") or [None])[index]),
                "low": clean_number((quote_data.get("low") or [None])[index]),
                "close": raw_close,
                "adj_close": close_for_analysis,
                "volume": clean_number((quote_data.get("volume") or [None])[index]),
            }
        )

    return normalize_rows(rows), {
        "source": "Yahoo Finance Chart API",
        "source_url": url,
        "price_field": "Adj Close" if any(row.get("adj_close") != row.get("close") for row in rows) else "Close",
    }


def fetch_stooq(instrument: Instrument) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    params = urlencode(
        {
            "s": instrument.stooq_symbol,
            "d1": iso_to_yyyymmdd(START_DATE),
            "d2": iso_to_yyyymmdd(END_DATE),
            "i": "d",
        }
    )
    url = f"https://stooq.com/q/d/l/?{params}"
    text = request_text(url)
    rows: list[dict[str, Any]] = []
    reader = csv.DictReader(text.splitlines())
    if not reader.fieldnames or "Date" not in reader.fieldnames:
        raise RuntimeError("Stooq returned an unexpected CSV shape")

    for raw in reader:
        if not raw.get("Date") or raw.get("Close", "").upper() == "N/D":
            continue
        row_date = datetime.strptime(raw["Date"], "%Y-%m-%d").date()
        close = clean_number(raw.get("Close"))
        if close is None:
            continue
        rows.append(
            {
                "date": row_date.isoformat(),
                "open": clean_number(raw.get("Open")),
                "high": clean_number(raw.get("High")),
                "low": clean_number(raw.get("Low")),
                "close": close,
                "adj_close": close,
                "volume": clean_number(raw.get("Volume")),
            }
        )

    return normalize_rows(rows), {
        "source": "Stooq CSV",
        "source_url": url,
        "price_field": "Close",
    }


def normalize_rows(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    by_date: dict[str, dict[str, Any]] = {}
    for row in rows:
        by_date[row["date"]] = row
    return [by_date[key] for key in sorted(by_date)]


def filter_to_launch_date(instrument: Instrument, rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [row for row in rows if row["date"] >= instrument.launch_date]


def write_raw_csv(instrument_id: str, rows: list[dict[str, Any]]) -> None:
    path = RAW_DIR / f"{instrument_id}.csv"
    fields = ["date", "open", "high", "low", "close", "adj_close", "volume"]
    with path.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=fields)
        writer.writeheader()
        for row in rows:
            writer.writerow({field: row.get(field) for field in fields})


def calculate_default_stats(rows: list[dict[str, Any]], threshold_percent: float = 4.77) -> dict[str, Any]:
    if len(rows) < 2:
        return {}

    events: list[dict[str, Any]] = []
    threshold = -abs(threshold_percent) / 100
    for index in range(1, len(rows)):
        previous = clean_number(rows[index - 1].get("adj_close"))
        current = clean_number(rows[index].get("adj_close"))
        if previous is None or current is None or previous <= 0:
            continue
        daily_return = current / previous - 1
        if daily_return <= threshold:
            recovery_index = None
            for probe in range(index + 1, len(rows)):
                future_close = clean_number(rows[probe].get("adj_close"))
                if future_close is not None and future_close >= previous:
                    recovery_index = probe
                    break
            events.append(
                {
                    "date": rows[index]["date"],
                    "drop": daily_return,
                    "recovery_days": recovery_index - index if recovery_index is not None else None,
                }
            )

    recovered_days = [event["recovery_days"] for event in events if event["recovery_days"] is not None]
    drops = [event["drop"] for event in events]
    return {
        "default_threshold_percent": threshold_percent,
        "event_count": len(events),
        "recovered_count": len(recovered_days),
        "avg_recovery_days": round(statistics.mean(recovered_days), 2) if recovered_days else None,
        "median_recovery_days": statistics.median(recovered_days) if recovered_days else None,
        "max_drop_percent": round(min(drops) * 100, 2) if drops else None,
        "avg_drop_percent": round(statistics.mean(drops) * 100, 2) if drops else None,
    }


def fetch_instrument(instrument: Instrument) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    errors: list[str] = []
    for fetcher in (fetch_yahoo, fetch_stooq):
        try:
            rows, source = fetcher(instrument)
            rows = filter_to_launch_date(instrument, rows)
            if rows:
                return rows, source
            errors.append(f"{fetcher.__name__}: no rows")
        except (HTTPError, URLError, TimeoutError, RuntimeError, json.JSONDecodeError) as exc:
            errors.append(f"{fetcher.__name__}: {exc}")
            time.sleep(0.6)
    raise RuntimeError("; ".join(errors))


def build_payload() -> dict[str, Any]:
    DATA_DIR.mkdir(exist_ok=True)
    RAW_DIR.mkdir(exist_ok=True)

    instruments_payload: list[dict[str, Any]] = []
    price_payload: dict[str, list[dict[str, Any]]] = {}

    for instrument in INSTRUMENTS:
        print(f"Fetching {instrument.id} ({instrument.label})...", flush=True)
        try:
            rows, source = fetch_instrument(instrument)
            write_raw_csv(instrument.id, rows)
            first_date = rows[0]["date"] if rows else None
            last_date = rows[-1]["date"] if rows else None
            instruments_payload.append(
                {
                    "id": instrument.id,
                    "label": instrument.label,
                    "asset_type": instrument.asset_type,
                    "launch_date": instrument.launch_date,
                    "reference": instrument.reference,
                    "yahoo_symbol": instrument.yahoo_symbol,
                    "stooq_symbol": instrument.stooq_symbol,
                    "source": source["source"],
                    "source_url": source["source_url"],
                    "price_field": source["price_field"],
                    "first_date": first_date,
                    "last_date": last_date,
                    "row_count": len(rows),
                    "status": "ok",
                    "default_stats": calculate_default_stats(rows),
                }
            )
            price_payload[instrument.id] = [
                {
                    "d": row["date"],
                    "c": round(float(row["adj_close"]), 6),
                    "raw": round(float(row["close"]), 6) if row.get("close") is not None else None,
                }
                for row in rows
                if row.get("adj_close") is not None
            ]
            print(f"  {len(rows)} rows, {first_date} to {last_date}, {source['source']}", flush=True)
        except Exception as exc:
            instruments_payload.append(
                {
                    "id": instrument.id,
                    "label": instrument.label,
                    "asset_type": instrument.asset_type,
                    "launch_date": instrument.launch_date,
                    "reference": instrument.reference,
                    "yahoo_symbol": instrument.yahoo_symbol,
                    "stooq_symbol": instrument.stooq_symbol,
                    "source": None,
                    "source_url": None,
                    "price_field": None,
                    "first_date": None,
                    "last_date": None,
                    "row_count": 0,
                    "status": "error",
                    "error": str(exc),
                    "default_stats": {},
                }
            )
            price_payload[instrument.id] = []
            print(f"  ERROR: {exc}", flush=True)

    return {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "requested_start": START_DATE.isoformat(),
        "requested_end": END_DATE.isoformat(),
        "methodology": {
            "drop_rule": "当日分析价 / 前一交易日分析价 - 1 <= -阈值",
            "recovery_rule": "暴跌后第一个收盘分析价 >= 暴跌前一交易日分析价",
            "recovery_days": "交易日天数，暴跌日后的第一个交易日记为 1",
            "authenticity": "不补齐、不模拟、不向前外推。无真实日线数据时显示 N/A。",
            "launch_filter": "所有标的均过滤到其官方推出/上市日期之后；例如 S&P 500 不使用 1957-03-04 之前的前身序列。",
            "analysis_price": "Yahoo Finance 可用时使用 Adj Close；Stooq 备用源仅提供 Close。",
        },
        "instruments": instruments_payload,
        "prices": price_payload,
    }


def write_outputs(payload: dict[str, Any]) -> None:
    json_path = DATA_DIR / "market-data.json"
    js_path = DATA_DIR / "market-data.js"
    with json_path.open("w", encoding="utf-8") as handle:
        json.dump(payload, handle, ensure_ascii=False, indent=2)
    with js_path.open("w", encoding="utf-8") as handle:
        handle.write("window.MARKET_DATA = ")
        json.dump(payload, handle, ensure_ascii=False, separators=(",", ":"))
        handle.write(";\n")
    print(f"Wrote {json_path}")
    print(f"Wrote {js_path}")


def main() -> int:
    payload = build_payload()
    write_outputs(payload)
    failures = [item for item in payload["instruments"] if item["status"] != "ok"]
    if failures:
        print("Some symbols failed; dashboard will show N/A for them.", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
