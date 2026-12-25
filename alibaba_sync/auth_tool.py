"""OAuth authorization-code helper for Alibaba.com ICBU Open Platform.

Usage:
    python -m alibaba_sync.auth_tool authorize
    python -m alibaba_sync.auth_tool refresh
    python -m alibaba_sync.auth_tool status

The authorization code and access tokens are never written to logs or printed
in full. A successful response is written to the repository-root .env file.
"""

from __future__ import annotations

import argparse
import hashlib
import hmac
import os
import secrets
import sys
import time
import webbrowser
from datetime import datetime, timedelta, timezone
from typing import Any
from urllib.parse import parse_qs, urlencode, urlparse

import requests
from dotenv import get_key, set_key

from .config import ENV_FILE, ConfigurationError, Settings


class AlibabaAuthError(RuntimeError):
    """An actionable authorization or token API error."""


_last_request_at = 0.0


def _wait_for_request_slot(settings: Settings) -> None:
    """Enforce the configured minimum gap between requests in this process."""
    global _last_request_at
    elapsed = time.monotonic() - _last_request_at
    remaining = settings.request_interval_seconds - elapsed
    if _last_request_at and remaining > 0:
        time.sleep(remaining)
    _last_request_at = time.monotonic()


def build_authorization_url(settings: Settings, state: str) -> str:
    """Build the authorization URL shown in Alibaba's seller authorization guide."""
    query = urlencode(
        {
            "client_id": settings.app_key,
            "redirect_uri": settings.redirect_uri,
            "response_type": "code",
            "force_auth": "true",
            "state": state,
        }
    )
    separator = "&" if "?" in settings.oauth_authorize_url else "?"
    return f"{settings.oauth_authorize_url}{separator}{query}"


def _callback_values(raw_input: str) -> tuple[str, str | None, str | None]:
    """Return code, state and OAuth error from a pasted callback URL or query."""
    text = raw_input.strip()
    if not text:
        raise AlibabaAuthError("没有收到授权回调内容。")

    if "://" in text:
        parsed = urlparse(text)
        values = parse_qs(parsed.query, keep_blank_values=True)
        if not values and parsed.fragment:
            values = parse_qs(parsed.fragment, keep_blank_values=True)
    elif "=" in text:
        values = parse_qs(text.lstrip("?"), keep_blank_values=True)
    else:
        # A bare code is accepted; the caller will separately request state.
        return text, None, None

    code = (values.get("code") or [""])[0].strip()
    state = (values.get("state") or [""])[0].strip() or None
    error = (values.get("error") or [""])[0].strip() or None
    error_description = (values.get("error_description") or [""])[0].strip() or None
    if error:
        message = f"Alibaba OAuth 返回错误：{error}"
        if error_description:
            message += f"（{error_description}）"
        raise AlibabaAuthError(message)
    if not code:
        raise AlibabaAuthError(
            "回调内容中没有 code。请粘贴完整回调地址，或只粘贴 code 并按提示补充 state。"
        )
    return code, state, error_description


def verify_callback_state(raw_input: str, expected_state: str) -> str:
    """Validate OAuth state and return the single-use authorization code."""
    code, returned_state, _ = _callback_values(raw_input)
    if returned_state is None:
        returned_state = input("请再粘贴回调地址中的 state：").strip()
    if not returned_state or not hmac.compare_digest(returned_state, expected_state):
        raise AlibabaAuthError(
            "state 校验失败。为保护授权，请重新运行 authorize 并使用本次生成的回调。"
        )
    return code


def make_signature(
    parameters: dict[str, Any], app_secret: str, *, api_name: str
) -> str:
    """Sign an ICBU registered API request with HMAC-SHA256.

    Parameter names are sorted by ASCII order. The sign field is excluded; the
    API path is prepended to the concatenated name/value pairs, as required by
    the official ICBU registered API signing examples for /auth/token/*.
    """
    keys = sorted(
        (
            key
            for key, value in parameters.items()
            if key != "sign" and value not in (None, "")
        ),
        key=lambda key: key.encode("ascii"),
    )
    message = api_name + "".join(f"{key}{parameters[key]}" for key in keys)
    digest = hmac.new(
        app_secret.encode("utf-8"), message.encode("utf-8"), hashlib.sha256
    ).hexdigest()
    return digest.upper()


def _find_token_payload(payload: Any) -> dict[str, Any] | None:
    """Find access_token in common Open Platform response envelopes."""
    if isinstance(payload, dict):
        if payload.get("access_token"):
            return payload
        for key in ("data", "result", "response", "token", "auth_token_create_response", "auth_token_refresh_response"):
            nested = payload.get(key)
            found = _find_token_payload(nested)
            if found:
                return found
        for nested in payload.values():
            found = _find_token_payload(nested)
            if found:
                return found
    elif isinstance(payload, list):
        for nested in payload:
            found = _find_token_payload(nested)
            if found:
                return found
    return None


def _find_api_error(payload: Any) -> dict[str, Any] | None:
    """Find standard API error objects without exposing request secrets."""
    if isinstance(payload, dict):
        for key in ("error_response", "error", "errorResponse"):
            value = payload.get(key)
            if isinstance(value, dict):
                return value
        if payload.get("error_code") or payload.get("errorCode"):
            return payload
        for nested in payload.values():
            found = _find_api_error(nested)
            if found:
                return found
    return None


def _friendly_api_error(error: dict[str, Any], status_code: int) -> AlibabaAuthError:
    code = str(error.get("code") or error.get("error_code") or error.get("errorCode") or "unknown")
    message = str(
        error.get("msg")
        or error.get("message")
        or error.get("sub_msg")
        or error.get("subMessage")
        or "接口返回错误"
    )
    detail = str(error.get("sub_code") or error.get("subCode") or "")
    searchable = f"{code} {detail} {message}".lower()

    if any(word in searchable for word in ("invalidappkey", "param-appkey.not.exists")):
        suggestion = (
            "官方错误说明中，App Key 无效可能表示应用未上线、应用不存在，或 App Key 与 App Secret 不属于同一应用。"
            "请在开放平台确认应用状态及凭证配对；若授权策略限制卖家，还需检查授权卖家白名单。"
        )
    elif any(word in searchable for word in ("permission", "no_permission", "unauthorized", "forbidden")):
        suggestion = "请在国际站开放平台确认应用已开通 ICBU 商品 API 权限，并确认该应用与授权店铺匹配。"
    elif any(word in searchable for word in ("rate", "limit", "throttle", "429")) or status_code == 429:
        suggestion = "接口触发频率限制；请稍后再试，并保持请求间隔至少 1 秒。"
    elif any(word in searchable for word in ("invalid_grant", "invalid code", "code expired", "code invalid", "授权码")):
        suggestion = "授权 code 可能已过期或已被使用；重新运行 authorize，获取新的 code 后再换取 token。"
    elif any(word in searchable for word in ("sign", "signature", "app_key", "app_secret")):
        suggestion = "请核对 APP_KEY、APP_SECRET、SIGN_METHOD、系统时间和签名参数。"
    elif any(word in searchable for word in ("parameter", "missing", "invalid_param", "required")):
        suggestion = "请核对 .env 中的授权回调地址、应用配置和接口参数。"
    else:
        suggestion = "请记录错误码并检查开放平台应用权限与接口文档。"
    return AlibabaAuthError(f"接口错误 {code}: {message}。{suggestion}")


def _post_token_request(
    settings: Settings,
    method: str,
    business_parameters: dict[str, str],
) -> dict[str, Any]:
    """Send a signed registered-API request with safe retry handling.

    Authorization codes and refresh tokens may be single-use or rotated. A
    read timeout or an ambiguous 5xx is therefore not retried automatically.
    Explicit 429 responses and connection timeouts before connection are safe
    to retry, up to MAX_SAFE_RETRIES.
    """
    params: dict[str, str] = {
        "app_key": settings.app_key,
        "format": settings.api_format,
        "sign_method": settings.sign_method,
        "simplify": "true",
        "timestamp": str(int(time.time() * 1000)),
        **business_parameters,
    }
    params["sign"] = make_signature(params, settings.app_secret, api_name=method)
    headers = {"Content-Type": "application/x-www-form-urlencoded;charset=UTF-8"}
    endpoint = f"{settings.api_gateway.rstrip('/')}/{method.lstrip('/')}"

    for attempt in range(settings.max_safe_retries + 1):
        _wait_for_request_slot(settings)
        try:
            response = requests.post(
                endpoint,
                data=params,
                headers=headers,
                timeout=settings.request_timeout_seconds,
                allow_redirects=False,
            )
        except requests.exceptions.ConnectTimeout as exc:
            if attempt < settings.max_safe_retries:
                delay = max(settings.request_interval_seconds, 2**attempt)
                print(f"连接超时，{delay:.0f} 秒后安全重试（{attempt + 1}/{settings.max_safe_retries}）…")
                time.sleep(delay)
                continue
            raise AlibabaAuthError("连接阿里巴巴 API 超时；请检查网络后重试。") from exc
        except requests.exceptions.ReadTimeout as exc:
            raise AlibabaAuthError(
                "等待 token 接口响应超时，授权 code 可能已被消费。请重新运行 authorize 获取新 code。"
            ) from exc
        except requests.exceptions.RequestException as exc:
            raise AlibabaAuthError(
                f"请求未能完成（{type(exc).__name__}）。为避免重复使用授权 code，请重新运行 authorize 后重试。"
            ) from exc

        try:
            payload = response.json()
        except ValueError as exc:
            if response.status_code >= 500:
                raise AlibabaAuthError(
                    f"阿里巴巴 API 返回 HTTP {response.status_code} 且响应不是 JSON。"
                    "该请求可能已处理，请重新授权后再试，避免复用单次 code。"
                ) from exc
            raise AlibabaAuthError(
                f"接口返回非 JSON 响应（HTTP {response.status_code}）。请检查 API_GATEWAY 和应用权限。"
            ) from exc

        if response.status_code == 429 and attempt < settings.max_safe_retries:
            retry_after = response.headers.get("Retry-After", "")
            try:
                delay = max(settings.request_interval_seconds, float(retry_after))
            except ValueError:
                delay = max(settings.request_interval_seconds, 2**attempt)
            print(f"接口限流，{delay:.0f} 秒后重试（{attempt + 1}/{settings.max_safe_retries}）…")
            time.sleep(delay)
            continue

        api_error = _find_api_error(payload)
        if api_error:
            error_text = " ".join(
                str(api_error.get(key) or "")
                for key in ("code", "error_code", "errorCode", "msg", "message", "sub_code", "sub_msg")
            ).lower()
            if any(word in error_text for word in ("rate", "limit", "throttle", "429")) and attempt < settings.max_safe_retries:
                delay = max(settings.request_interval_seconds, 2**attempt)
                print(f"接口限流，{delay:.0f} 秒后安全重试（{attempt + 1}/{settings.max_safe_retries}）…")
                time.sleep(delay)
                continue
            raise _friendly_api_error(api_error, response.status_code)
        if response.status_code >= 500:
            raise AlibabaAuthError(
                f"阿里巴巴 API 返回 HTTP {response.status_code}。"
                "为避免重复使用授权 code，没有自动重放这次 POST；请重新授权后再试。"
            )
        if not response.ok:
            raise AlibabaAuthError(
                f"阿里巴巴 API 返回 HTTP {response.status_code}。请检查接口参数和应用权限。"
            )

        token_payload = _find_token_payload(payload)
        if token_payload is None:
            raise AlibabaAuthError(
                "API 响应中没有 access_token。请检查应用权限、接口方法名及授权店铺。"
            )
        return token_payload

    raise AlibabaAuthError("安全重试次数已用完。请稍后重新授权并再试。")


def _mask(value: str | None) -> str:
    if not value:
        return "(未返回)"
    if len(value) <= 8:
        return "*" * len(value)
    return f"{'*' * (len(value) - 4)}{value[-4:]}"


def save_tokens(token_data: dict[str, Any], *, previous_refresh_token: str = "") -> datetime | None:
    """Persist only known token/account fields in the ignored local .env file."""
    access_token = str(token_data.get("access_token") or "").strip()
    refresh_token = str(token_data.get("refresh_token") or previous_refresh_token).strip()
    if not access_token:
        raise AlibabaAuthError("响应中没有 access_token，未写入 .env。")

    expires_in = token_data.get("expires_in")
    previous = {
        key: (get_key(str(ENV_FILE), key) or "")
        for key in (
            "REFRESH_TOKEN_EXPIRES_IN",
            "REFRESH_TOKEN_EXPIRES_AT",
            "ACCOUNT_ID",
            "ACCOUNT",
            "ACCOUNT_PLATFORM",
            "COUNTRY",
        )
    }
    expiry: datetime | None = None
    if expires_in not in (None, ""):
        try:
            expiry = datetime.now(timezone.utc) + timedelta(seconds=int(expires_in))
        except (TypeError, ValueError):
            expiry = None

    refresh_expires_in = token_data.get("refresh_expires_in")
    refresh_expiry: str = previous["REFRESH_TOKEN_EXPIRES_AT"]
    if refresh_expires_in not in (None, ""):
        try:
            refresh_expiry = (
                datetime.now(timezone.utc)
                + timedelta(seconds=int(refresh_expires_in))
            ).isoformat(timespec="seconds")
        except (TypeError, ValueError):
            pass

    updated_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
    token_values = {
        "ACCESS_TOKEN": access_token,
        "REFRESH_TOKEN": refresh_token,
        "ACCESS_TOKEN_EXPIRES_AT": expiry.isoformat(timespec="seconds") if expiry else "",
        "ACCESS_TOKEN_EXPIRES_IN": str(expires_in) if expires_in not in (None, "") else "",
        "REFRESH_TOKEN_EXPIRES_IN": (
            str(refresh_expires_in)
            if refresh_expires_in not in (None, "")
            else previous["REFRESH_TOKEN_EXPIRES_IN"]
        ),
        "REFRESH_TOKEN_EXPIRES_AT": refresh_expiry,
        "ACCOUNT_ID": str(token_data.get("account_id") or previous["ACCOUNT_ID"]),
        "ACCOUNT": str(token_data.get("account") or previous["ACCOUNT"]),
        "ACCOUNT_PLATFORM": str(token_data.get("account_platform") or previous["ACCOUNT_PLATFORM"]),
        "COUNTRY": str(token_data.get("country") or previous["COUNTRY"]),
        "TOKEN_UPDATED_AT": updated_at,
    }
    for key, value in token_values.items():
        set_key(str(ENV_FILE), key, value, quote_mode="always")
    try:
        os.chmod(ENV_FILE, 0o600)
    except OSError:
        # chmod is best-effort on file systems that do not expose POSIX modes.
        pass
    return expiry


def authorize(settings: Settings) -> None:
    """Run the interactive OAuth authorization-code flow."""
    state = secrets.token_urlsafe(32)
    authorization_url = build_authorization_url(settings, state)
    print("\n1) 在浏览器打开此链接并登录润乐多店铺账号：\n")
    print(authorization_url)
    print("\n2) 确认授权后，等待浏览器跳转到已登记的 REDIRECT_URI。")
    print("   即使回调页无法打开，也请从浏览器地址栏复制完整回调地址。")
    print("   工具会校验回调中的 state，再用一次性 code 换取 token。\n")
    if settings.open_browser:
        webbrowser.open(authorization_url)

    pasted = input("粘贴完整回调地址（或 code）：").strip()
    code = verify_callback_state(pasted, state)

    print("\n正在向 Alibaba.com 官方 token API 发送签名请求…")
    token_data = _post_token_request(
        settings,
        settings.token_create_method,
        {"code": code},
    )
    expiry = save_tokens(token_data)
    print(f"\n授权成功，token 已安全写入 {ENV_FILE}。")
    print(f"ACCESS_TOKEN: {_mask(str(token_data.get('access_token') or ''))}")
    print(f"REFRESH_TOKEN: {_mask(str(token_data.get('refresh_token') or ''))}")
    if expiry:
        print(f"ACCESS_TOKEN_EXPIRES_AT (UTC): {expiry.isoformat(timespec='seconds')}")
    else:
        print("接口未返回 expires_in；请查看 .env 的 ACCESS_TOKEN_EXPIRES_IN。")
    refresh_seconds = token_data.get("refresh_expires_in")
    if refresh_seconds:
        print(f"REFRESH_TOKEN_EXPIRES_IN: {refresh_seconds} 秒")
    if not token_data.get("refresh_token"):
        print("提示：接口没有返回 refresh_token；请按开放平台应用授权设置检查 refresh 权限。")


def refresh(settings: Settings) -> None:
    """Use the official ICBU refresh endpoint and save rotated token values."""
    refresh_token = (get_key(str(ENV_FILE), "REFRESH_TOKEN") or "").strip()
    if not refresh_token:
        raise AlibabaAuthError(".env 中没有 REFRESH_TOKEN；请先运行 authorize。")
    token_data = _post_token_request(
        settings,
        settings.token_refresh_method,
        {"refresh_token": refresh_token},
    )
    expiry = save_tokens(token_data, previous_refresh_token=refresh_token)
    print(f"刷新成功，token 已写入 {ENV_FILE}。")
    print(f"ACCESS_TOKEN: {_mask(str(token_data.get('access_token') or ''))}")
    print(f"REFRESH_TOKEN: {_mask(str(token_data.get('refresh_token') or refresh_token))}")
    if expiry:
        print(f"ACCESS_TOKEN_EXPIRES_AT (UTC): {expiry.isoformat(timespec='seconds')}")


def show_status() -> None:
    """Display token metadata without printing credential values."""
    load_settings_for_status()
    from dotenv import dotenv_values

    values = dotenv_values(ENV_FILE)
    access = values.get("ACCESS_TOKEN") or ""
    refresh_token = values.get("REFRESH_TOKEN") or ""
    expires_at = values.get("ACCESS_TOKEN_EXPIRES_AT") or ""
    refresh_expires_at = values.get("REFRESH_TOKEN_EXPIRES_AT") or ""
    print(f"ACCESS_TOKEN: {_mask(access)}")
    print(f"REFRESH_TOKEN: {_mask(refresh_token)}")
    print(f"ACCESS_TOKEN_EXPIRES_AT: {expires_at or '(unknown; run authorize/refresh to update)'}")
    print(f"REFRESH_TOKEN_EXPIRES_AT: {refresh_expires_at or '(unknown)'}")
    for label, timestamp in (
        ("ACCESS_TOKEN", expires_at),
        ("REFRESH_TOKEN", refresh_expires_at),
    ):
        if not timestamp:
            continue
        try:
            expiry = datetime.fromisoformat(timestamp)
            remaining = expiry - datetime.now(timezone.utc)
            print(f"{label} 剩余时间: {max(0, int(remaining.total_seconds()))} 秒")
        except ValueError:
            print(f"{label} 过期时间无法解析，请重新运行 authorize 或 refresh。")


def load_settings_for_status() -> None:
    if not ENV_FILE.exists():
        raise ConfigurationError(f"找不到 {ENV_FILE}，请先复制 .env.example 为 .env。")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="润乐多 Alibaba.com ICBU 授权辅助工具")
    parser.add_argument(
        "command",
        nargs="?",
        choices=("authorize", "refresh", "status"),
        default="authorize",
        help="authorize 换取 token（默认）；refresh 刷新 token；status 查看过期信息",
    )
    args = parser.parse_args(argv)

    try:
        if args.command == "status":
            show_status()
            return 0
        settings = Settings.load()
        if settings.sign_method != "sha256":
            raise ConfigurationError(
                "Alibaba.com ICBU 官方 HTTP 示例要求 SIGN_METHOD=sha256；"
                "底层签名算法为 HMAC-SHA256，请在 .env 中设置 SIGN_METHOD=sha256。"
            )
        if args.command == "refresh":
            refresh(settings)
        else:
            authorize(settings)
        return 0
    except (AlibabaAuthError, ConfigurationError) as exc:
        print(f"\n错误：{exc}", file=sys.stderr)
        return 1
    except (EOFError, KeyboardInterrupt):
        print("\n已取消。", file=sys.stderr)
        return 130


if __name__ == "__main__":
    raise SystemExit(main())
