"""Official Alibaba.com ICBU API client for signed /sync requests."""

from __future__ import annotations

import hashlib
import hmac
import json
import logging
import time
from typing import Any

import requests

from .config import Settings


class AlibabaAPIError(RuntimeError):
    """An API or transport failure with a safe, actionable message."""


def sign_sync_parameters(parameters: dict[str, Any], app_secret: str) -> str:
    """Sign a legacy ICBU /sync call using its documented TOP-style format.

    The API name is already present in the ``method`` parameter, so the
    /sync signature is the ASCII-sorted parameter-name/value pairs without an
    extra API-path prefix. This is distinct from the /rest token API signature.
    """
    keys = sorted(
        (
            key
            for key, value in parameters.items()
            if key != "sign" and value is not None and value != ""
        ),
        key=lambda key: key.encode("ascii"),
    )
    message = "".join(f"{key}{parameters[key]}" for key in keys)
    digest = hmac.new(
        app_secret.encode("utf-8"), message.encode("utf-8"), hashlib.sha256
    ).hexdigest()
    return digest.upper()


def _find_api_error(payload: Any) -> dict[str, Any] | None:
    """Find an Alibaba error envelope without assuming a single wrapper."""
    if isinstance(payload, dict):
        for key in ("error_response", "error", "errorResponse"):
            value = payload.get(key)
            if isinstance(value, dict):
                return value

        code = payload.get("error_code") or payload.get("errorCode")
        if code:
            return payload

        code = payload.get("code")
        message = payload.get("msg") or payload.get("message")
        if code not in (None, "", "0", 0, "success", "SUCCESS") and message:
            return payload

        for value in payload.values():
            found = _find_api_error(value)
            if found:
                return found
    elif isinstance(payload, list):
        for value in payload:
            found = _find_api_error(value)
            if found:
                return found
    return None


def _error_details(error: dict[str, Any]) -> tuple[str, str, str]:
    code = str(
        error.get("code")
        or error.get("error_code")
        or error.get("errorCode")
        or "unknown"
    )
    message = str(
        error.get("msg")
        or error.get("message")
        or error.get("sub_msg")
        or error.get("subMessage")
        or "Alibaba API returned an error"
    )
    sub_code = str(error.get("sub_code") or error.get("subCode") or "")
    return code, message, sub_code


def _friendly_error(code: str, message: str, sub_code: str = "") -> str:
    searchable = f"{code} {message} {sub_code}".lower()
    if any(term in searchable for term in ("permission", "no_permission", "forbidden")):
        return (
            "应用尚无权调用该商品接口。请在开放平台确认 ICBU 商品 API 权限组已生效，"
            "并确认润乐多店铺已授权此应用。"
        )
    if any(term in searchable for term in ("token", "session", "invalid_grant", "expire")):
        return "Access token 无效或已过期；运行 `python -m alibaba_sync.auth_tool refresh` 后重试。"
    if any(term in searchable for term in ("appkey", "app_key", "signature", "sign")):
        return "App Key 或签名校验失败；确认 App Key、App Secret 与同一应用匹配，且系统时间正确。"
    if any(term in searchable for term in ("rate", "limit", "throttle", "frequency", "429")):
        return "接口触发频率限制；程序会自动等待并重试，请稍后再次运行。"
    if any(term in searchable for term in ("parameter", "missing", "invalid_param", "required")):
        return "请求参数不符合接口要求；检查 API 日志中的接口名和非敏感业务参数。"
    return "请检查开放平台 API 访问日志中的 request_id，并确认接口权限和参数。"


class ICBUClient:
    """Rate-limited, signed client for official Alibaba.com ICBU APIs."""

    def __init__(self, settings: Settings) -> None:
        if not settings.access_token:
            raise AlibabaAPIError(
                "本机 .env 中没有 ACCESS_TOKEN；先运行 authorize 并完成授权。"
            )
        self.settings = settings
        self._last_request_at = 0.0
        self._session = requests.Session()
        self._logger = self._make_logger()

    def _make_logger(self) -> logging.Logger:
        logger = logging.getLogger("alibaba_sync.api")
        logger.setLevel(logging.INFO)
        logger.propagate = False
        if not logger.handlers:
            self.settings.api_log_file.parent.mkdir(parents=True, exist_ok=True)
            handler = logging.FileHandler(self.settings.api_log_file, encoding="utf-8")
            handler.setFormatter(
                logging.Formatter("%(asctime)s %(levelname)s %(message)s")
            )
            logger.addHandler(handler)
        return logger

    def _wait_for_request_slot(self) -> None:
        elapsed = time.monotonic() - self._last_request_at
        remaining = self.settings.request_interval_seconds - elapsed
        if self._last_request_at and remaining > 0:
            time.sleep(remaining)
        self._last_request_at = time.monotonic()

    @staticmethod
    def _safe_parameters(parameters: dict[str, Any]) -> dict[str, Any]:
        return {
            key: "[REDACTED]" if key.lower() in {"access_token", "session", "sign"} else value
            for key, value in parameters.items()
        }

    def call(self, method: str, business_parameters: dict[str, Any]) -> Any:
        """Call an official API through /sync and return its JSON response."""
        base_parameters: dict[str, Any] = {
            "app_key": self.settings.app_key,
            "access_token": self.settings.access_token,
            "format": self.settings.api_format,
            "method": method,
            "sign_method": self.settings.sign_method,
            "timestamp": "",
        }
        base_parameters.update(business_parameters)
        safe_params = self._safe_parameters(base_parameters)
        retry_limit = self.settings.max_safe_retries

        for attempt in range(retry_limit + 1):
            self._wait_for_request_slot()
            parameters = dict(base_parameters)
            parameters["timestamp"] = str(int(time.time() * 1000))
            parameters["sign"] = sign_sync_parameters(
                parameters, self.settings.app_secret
            )
            started = time.monotonic()
            try:
                response = self._session.post(
                    self.settings.product_api_endpoint,
                    data=parameters,
                    headers={
                        "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
                        "Accept": "application/json",
                    },
                    timeout=self.settings.request_timeout_seconds,
                )
            except requests.exceptions.RequestException as exc:
                elapsed_ms = (time.monotonic() - started) * 1000
                self._logger.warning(
                    "api=%s status=network_error elapsed_ms=%.1f params=%s",
                    method,
                    elapsed_ms,
                    json.dumps(safe_params, ensure_ascii=False, sort_keys=True),
                )
                if attempt < retry_limit:
                    time.sleep(max(self.settings.request_interval_seconds, 2**attempt))
                    continue
                raise AlibabaAPIError(
                    f"请求 {method} 失败（{type(exc).__name__}）；检查网络后重试。"
                ) from exc

            elapsed_ms = (time.monotonic() - started) * 1000
            try:
                payload = response.json()
            except ValueError:
                self._logger.warning(
                    "api=%s status=http_%s_non_json elapsed_ms=%.1f params=%s",
                    method,
                    response.status_code,
                    elapsed_ms,
                    json.dumps(safe_params, ensure_ascii=False, sort_keys=True),
                )
                if response.status_code >= 500 and attempt < retry_limit:
                    time.sleep(max(self.settings.request_interval_seconds, 2**attempt))
                    continue
                raise AlibabaAPIError(
                    f"{method} 返回非 JSON 响应（HTTP {response.status_code}）。"
                )

            api_error = _find_api_error(payload)
            code, message, sub_code = _error_details(api_error) if api_error else ("", "", "")
            is_rate_limited = response.status_code == 429 or any(
                term in f"{code} {message} {sub_code}".lower()
                for term in ("rate", "limit", "throttle", "frequency")
            )
            is_transient = response.status_code >= 500

            if (is_rate_limited or is_transient) and attempt < retry_limit:
                status = f"http_{response.status_code}" if response.status_code >= 400 else code
                self._logger.warning(
                    "api=%s status=%s elapsed_ms=%.1f retry=%s params=%s",
                    method,
                    status,
                    elapsed_ms,
                    attempt + 1,
                    json.dumps(safe_params, ensure_ascii=False, sort_keys=True),
                )
                retry_after = response.headers.get("Retry-After", "")
                try:
                    delay = max(self.settings.request_interval_seconds, float(retry_after))
                except ValueError:
                    delay = max(self.settings.request_interval_seconds, 2**attempt)
                time.sleep(delay)
                continue

            if api_error:
                self._logger.error(
                    "api=%s status=api_error code=%s elapsed_ms=%.1f params=%s",
                    method,
                    code,
                    elapsed_ms,
                    json.dumps(safe_params, ensure_ascii=False, sort_keys=True),
                )
                raise AlibabaAPIError(
                    f"接口 {method} 错误 {code}: {message}。"
                    f"{_friendly_error(code, message, sub_code)}"
                )

            if not response.ok:
                self._logger.error(
                    "api=%s status=http_%s elapsed_ms=%.1f params=%s",
                    method,
                    response.status_code,
                    elapsed_ms,
                    json.dumps(safe_params, ensure_ascii=False, sort_keys=True),
                )
                raise AlibabaAPIError(
                    f"接口 {method} 返回 HTTP {response.status_code}。"
                    f"{_friendly_error(str(response.status_code), response.reason)}"
                )

            self._logger.info(
                "api=%s status=success elapsed_ms=%.1f params=%s",
                method,
                elapsed_ms,
                json.dumps(safe_params, ensure_ascii=False, sort_keys=True),
            )
            return payload

        raise AlibabaAPIError(f"接口 {method} 重试次数已用完。")


def _walk_dicts(value: Any):
    if isinstance(value, dict):
        yield value
        for nested in value.values():
            yield from _walk_dicts(nested)
    elif isinstance(value, list):
        for nested in value:
            yield from _walk_dicts(nested)


def extract_product_list(payload: Any) -> tuple[list[dict[str, Any]], int]:
    """Find the list API result despite the standard response envelope."""
    for node in _walk_dicts(payload):
        if "products" in node:
            products = node.get("products")
            rows: list[dict[str, Any]] = []
            if isinstance(products, list):
                rows = [row for row in products if isinstance(row, dict)]
            elif isinstance(products, dict):
                # ICBU JSON wraps the Object[] response as
                # products.alibaba_product_brief_response.
                wrapper_rows = products.get("alibaba_product_brief_response")
                if isinstance(wrapper_rows, list):
                    rows = [row for row in wrapper_rows if isinstance(row, dict)]
                elif any(key in products for key in ("id", "product_id", "subject")):
                    # Some JSON encoders collapse a one-element Object[] to an object.
                    rows = [products]
            try:
                total = int(node.get("total_item") or len(rows))
            except (TypeError, ValueError):
                total = len(rows)
            return [row for row in rows if isinstance(row, dict)], total
    raise AlibabaAPIError("商品列表响应中找不到 products 字段；查看 API 日志与官方访问日志。")


def extract_product_detail(payload: Any) -> dict[str, Any]:
    """Find the detail object in the standard product-get response envelope."""
    for node in _walk_dicts(payload):
        product = node.get("product")
        if isinstance(product, dict):
            return product
    raise AlibabaAPIError("商品详情响应中找不到 product 字段；查看 API 日志与官方访问日志。")
