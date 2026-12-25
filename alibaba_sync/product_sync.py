"""Fetch official ICBU product-list and product-detail API data."""

from __future__ import annotations

import argparse
import json
import math
import os
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from dotenv import set_key

from .api_client import (
    AlibabaAPIError,
    ICBUClient,
    extract_product_detail,
    extract_product_list,
)
from .config import ENV_FILE, ConfigurationError, PROJECT_ROOT, Settings


LIST_METHOD = "alibaba.icbu.product.list"
DETAIL_METHOD = "alibaba.icbu.product.get"
MAX_LIST_WINDOW = 5000


def _utc_now() -> datetime:
    return datetime.now(timezone.utc).replace(microsecond=0)


def _parse_datetime(value: str) -> datetime:
    text = value.strip()
    if not text:
        raise ValueError("时间不能为空")
    if "T" in text:
        parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
    else:
        parsed = datetime.strptime(text, "%Y-%m-%d %H:%M:%S")
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc).replace(microsecond=0)


def _api_time(value: datetime) -> str:
    return value.astimezone(timezone.utc).strftime("%Y-%m-%d %H:%M:%S")


def _read_marker(path: Path) -> datetime:
    if not path.exists():
        raise ConfigurationError(
            f"找不到增量同步标记 {path}。首次请运行 --mode full，"
            "或用 --since 'YYYY-MM-DD HH:MM:SS' 指定开始时间。"
        )
    try:
        return _parse_datetime(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise ConfigurationError(f"增量同步标记无法读取：{path}") from exc


def _atomic_write(path: Path, content: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary_name = tempfile.mkstemp(
        prefix=path.name + ".", suffix=".tmp", dir=str(path.parent)
    )
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            stream.write(content)
            stream.flush()
            os.fsync(stream.fileno())
        Path(temporary_name).replace(path)
    except Exception:
        try:
            Path(temporary_name).unlink(missing_ok=True)
        except OSError:
            pass
        raise


def _record_key(record: dict[str, Any]) -> str:
    listing = record.get("list") if isinstance(record.get("list"), dict) else {}
    return str(
        listing.get("id")
        or record.get("product_id")
        or listing.get("product_id")
        or ""
    )


class ProductSynchronizer:
    """Page through active products, then request each full detail by ID."""

    def __init__(self, settings: Settings, client: ICBUClient) -> None:
        self.settings = settings
        self.client = client

    def _list_page(
        self,
        page: int,
        page_size: int,
        window_start: datetime | None,
        window_end: datetime | None,
    ) -> tuple[list[dict[str, Any]], int]:
        parameters: dict[str, Any] = {
            "current_page": page,
            "page_size": page_size,
            "language": self.settings.product_language,
            "status": "approved",
            "display": "Y",
        }
        if window_start is not None:
            parameters["gmt_modified_from"] = _api_time(window_start)
        if window_end is not None:
            parameters["gmt_modified_to"] = _api_time(window_end)
        payload = self.client.call(LIST_METHOD, parameters)
        return extract_product_list(payload)

    def _fetch_window(
        self, start: datetime, end: datetime, page_size: int
    ) -> list[dict[str, Any]]:
        first_page, total = self._list_page(1, page_size, start, end)
        if total > MAX_LIST_WINDOW:
            span_seconds = int((end - start).total_seconds())
            if span_seconds <= 1:
                raise AlibabaAPIError(
                    "单秒商品修改量仍超过 5000 条，无法安全分页；请联系平台确认接口限制。"
                )
            midpoint = start + timedelta(seconds=span_seconds // 2)
            print(
                f"当前修改时间段含 {total} 条商品，超过接口 5000 条分页窗口；"
                "正在按时间拆分查询。"
            )
            return self._fetch_window(start, midpoint, page_size) + self._fetch_window(
                midpoint, end, page_size
            )

        records = list(first_page)
        page_count = min(math.ceil(total / page_size), math.ceil(MAX_LIST_WINDOW / page_size))
        for page in range(2, page_count + 1):
            rows, _ = self._list_page(page, page_size, start, end)
            if not rows:
                break
            records.extend(rows)
        return records

    def fetch_listings(
        self,
        start: datetime,
        end: datetime,
        page_size: int,
    ) -> list[dict[str, Any]]:
        rows = self._fetch_window(start, end, page_size)
        unique: dict[str, dict[str, Any]] = {}
        for row in rows:
            key = str(row.get("id") or row.get("product_id") or "")
            if key:
                unique[key] = row
        return list(unique.values())

    def fetch_details(
        self, listings: list[dict[str, Any]]
    ) -> tuple[list[dict[str, Any]], list[dict[str, str]]]:
        records: list[dict[str, Any]] = []
        failures: list[dict[str, str]] = []
        for index, listing in enumerate(listings, start=1):
            # The official detail API requires the encrypted product_id,
            # distinct from the plaintext id returned for display.
            encrypted_id = listing.get("product_id")
            product_key = str(listing.get("id") or encrypted_id or "unknown")
            if not encrypted_id:
                failures.append(
                    {
                        "product_id": product_key,
                        "reason": "列表响应缺少 product_id（详情接口要求加密后的 product_id）",
                    }
                )
                continue
            try:
                payload = self.client.call(
                    DETAIL_METHOD,
                    {
                        "product_id": str(encrypted_id),
                        "language": self.settings.product_language,
                    },
                )
                detail = extract_product_detail(payload)
                records.append(
                    {
                        "product_id": str(encrypted_id),
                        "list": listing,
                        "detail": detail,
                    }
                )
            except AlibabaAPIError as exc:
                failures.append({"product_id": product_key, "reason": str(exc)})
            if index % 25 == 0 or index == len(listings):
                print(f"详情进度：{index}/{len(listings)}，成功 {len(records)}，失败 {len(failures)}")
        return records, failures


def _merge_records(
    new_records: list[dict[str, Any]],
    output_file: Path,
    *,
    replace: bool,
) -> list[dict[str, Any]]:
    merged: dict[str, dict[str, Any]] = {}
    if not replace and output_file.exists():
        try:
            existing = json.loads(output_file.read_text(encoding="utf-8"))
            for record in existing.get("products", []):
                if isinstance(record, dict):
                    key = _record_key(record)
                    if key:
                        merged[key] = record
        except (OSError, json.JSONDecodeError) as exc:
            raise ConfigurationError(
                f"无法读取现有原始商品文件 {output_file}；请先备份并修复 JSON。"
            ) from exc
    for record in new_records:
        key = _record_key(record)
        if key:
            merged[key] = record
    return list(merged.values())


def run_sync(args: argparse.Namespace) -> int:
    settings = Settings.load()
    client = ICBUClient(settings)
    synchronizer = ProductSynchronizer(settings, client)
    page_size = args.page_size or settings.product_page_size
    if not 1 <= page_size <= 30:
        raise ConfigurationError("page-size 必须在 1 到 30 之间。")

    until = _parse_datetime(args.until) if args.until else _utc_now()
    if args.mode == "full":
        start = _parse_datetime(args.since) if args.since else _parse_datetime(settings.full_sync_start)
    else:
        if args.since:
            start = _parse_datetime(args.since)
        else:
            # One-second overlap avoids a gap at an inclusive boundary.
            start = _read_marker(settings.sync_marker_file) - timedelta(seconds=1)
    if start >= until:
        raise ConfigurationError("同步开始时间必须早于结束时间。时间均按 UTC 解释。")

    print(
        f"开始{('全量' if args.mode == 'full' else '增量')}拉取："
        f"{_api_time(start)} 至 {_api_time(until)} UTC；每页 {page_size} 条。"
    )
    listings = synchronizer.fetch_listings(start, until, page_size)
    print(f"列表接口返回 {len(listings)} 条在售商品，开始逐个获取详情。")
    records, failures = synchronizer.fetch_details(listings)

    output_file = Path(args.output).expanduser() if args.output else settings.raw_products_file
    if not output_file.is_absolute():
        output_file = PROJECT_ROOT / output_file
    products = _merge_records(
        records, output_file, replace=(args.mode == "full")
    )
    document = {
        "format": "runledo-alibaba-raw-v1",
        "source": "official-alibaba-icbu-api",
        "language": settings.product_language,
        "mode": args.mode,
        "window_utc": {"from": _api_time(start), "to": _api_time(until)},
        "fetched_at_utc": _utc_now().isoformat(timespec="seconds"),
        "count": len(products),
        "products": products,
    }
    _atomic_write(output_file, json.dumps(document, ensure_ascii=False, indent=2) + "\n")

    log_path = settings.api_log_file.with_name("product_sync_failures.json")
    _atomic_write(
        log_path,
        json.dumps(
            {
                "mode": args.mode,
                "window_utc": {"from": _api_time(start), "to": _api_time(until)},
                "listed": len(listings),
                "details_succeeded": len(records),
                "details_failed": len(failures),
                "failures": failures,
            },
            ensure_ascii=False,
            indent=2,
        )
        + "\n",
    )

    if not failures:
        marker = _utc_now()
        _atomic_write(settings.sync_marker_file, marker.isoformat(timespec="seconds") + "\n")
        set_key(str(ENV_FILE), "LAST_SYNC_AT", marker.isoformat(timespec="seconds"), quote_mode="always")
        try:
            ENV_FILE.chmod(0o600)
        except OSError:
            pass

    print(f"详情成功 {len(records)} 条，失败 {len(failures)} 条。")
    print(f"原始 API 数据：{output_file}")
    print(f"请求日志：{settings.api_log_file}")
    print(f"失败清单：{log_path}")
    if failures:
        print("存在失败项，未推进增量同步标记；可修复权限/接口问题后重跑。", file=sys.stderr)
        return 2
    print(f"增量标记已更新：{settings.sync_marker_file}")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="通过 Alibaba.com 官方 ICBU API 拉取商品列表与详情"
    )
    parser.add_argument("--mode", choices=("full", "incremental"), default="full")
    parser.add_argument(
        "--since",
        help="UTC 开始时间，格式 YYYY-MM-DD HH:MM:SS；增量模式默认读取上次同步标记。",
    )
    parser.add_argument(
        "--until", help="UTC 结束时间，默认当前时间；格式 YYYY-MM-DD HH:MM:SS。"
    )
    parser.add_argument("--page-size", type=int, help="每页条数，最大 30。")
    parser.add_argument("--output", help="原始 JSON 文件路径；默认读取 .env 配置。")
    args = parser.parse_args(argv)
    try:
        return run_sync(args)
    except (AlibabaAPIError, ConfigurationError, ValueError) as exc:
        print(f"\n同步失败：{exc}", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        print("\n已取消；未推进增量同步标记。", file=sys.stderr)
        return 130


if __name__ == "__main__":
    raise SystemExit(main())
