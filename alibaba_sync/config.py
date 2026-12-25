"""Configuration loading for the local Alibaba ICBU tools.

All credentials and endpoint settings are read from the repository-root .env
file. Keep secrets out of source control and out of command-line arguments.
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlparse

from dotenv import load_dotenv


PROJECT_ROOT = Path(__file__).resolve().parents[1]
ENV_FILE = PROJECT_ROOT / ".env"


class ConfigurationError(RuntimeError):
    """Raised when required local configuration is missing or invalid."""


@dataclass(frozen=True)
class Settings:
    app_key: str
    app_secret: str
    access_token: str
    redirect_uri: str
    oauth_authorize_url: str
    api_gateway: str
    product_api_endpoint: str
    token_create_method: str
    token_refresh_method: str
    sign_method: str
    api_format: str
    product_language: str
    product_page_size: int
    full_sync_start: str
    raw_products_file: Path
    sync_marker_file: Path
    api_log_file: Path
    category_map_file: Path
    clean_products_file: Path
    products_csv_file: Path
    category_products_dir: Path
    product_image_dir: Path
    website_products_file: Path
    image_download_workers: int
    image_max_dimension: int
    image_webp_quality: int
    compress_images: bool
    request_timeout_seconds: int
    request_interval_seconds: float
    max_safe_retries: int
    open_browser: bool

    @classmethod
    def load(cls) -> "Settings":
        if not ENV_FILE.exists():
            raise ConfigurationError(
                f"找不到 {ENV_FILE}。请先将 .env.example 复制为 .env 并填写应用凭证。"
            )

        # The local .env is the source of truth for this tool.
        load_dotenv(ENV_FILE, override=True)

        required = (
            "APP_KEY",
            "APP_SECRET",
            "REDIRECT_URI",
            "OAUTH_AUTHORIZE_URL",
            "API_GATEWAY",
            "TOKEN_CREATE_METHOD",
            "TOKEN_REFRESH_METHOD",
            "SIGN_METHOD",
            "API_FORMAT",
        )
        missing = [name for name in required if not os.getenv(name, "").strip()]
        if missing:
            raise ConfigurationError(
                "请先在 .env 中填写以下配置：" + ", ".join(missing)
            )

        gateway = os.environ["API_GATEWAY"].strip()
        product_endpoint = os.environ.get(
            "PRODUCT_API_ENDPOINT", "https://open-api.alibaba.com/sync"
        ).strip()
        authorize_url = os.environ["OAUTH_AUTHORIZE_URL"].strip()
        redirect_uri = os.environ["REDIRECT_URI"].strip()
        for name, value in (
            ("API_GATEWAY", gateway),
            ("PRODUCT_API_ENDPOINT", product_endpoint),
            ("OAUTH_AUTHORIZE_URL", authorize_url),
            ("REDIRECT_URI", redirect_uri),
        ):
            parsed = urlparse(value)
            if parsed.scheme not in {"https", "http"} or not parsed.netloc:
                raise ConfigurationError(f".env 中的 {name} 不是有效 URL：{value}")
        if urlparse(gateway).scheme != "https" or urlparse(product_endpoint).scheme != "https":
            raise ConfigurationError("API_GATEWAY 和 PRODUCT_API_ENDPOINT 必须使用 HTTPS。")

        try:
            timeout = int(os.getenv("REQUEST_TIMEOUT_SECONDS", "30"))
            interval = float(os.getenv("REQUEST_INTERVAL_SECONDS", "1"))
            retries = int(os.getenv("MAX_SAFE_RETRIES", "3"))
            page_size = int(os.getenv("PRODUCT_PAGE_SIZE", "30"))
            image_workers = int(os.getenv("IMAGE_DOWNLOAD_WORKERS", "8"))
            image_max_dimension = int(os.getenv("IMAGE_MAX_DIMENSION", "1800"))
            image_webp_quality = int(os.getenv("IMAGE_WEBP_QUALITY", "82"))
        except ValueError as exc:
            raise ConfigurationError(
                "请求参数、商品分页大小和图片处理数值配置必须是数字。"
            ) from exc
        if timeout <= 0 or interval < 1 or retries < 0:
            raise ConfigurationError(
                "请求超时必须大于 0、请求间隔必须至少为 1 秒，重试次数不能小于 0。"
            )
        if not 1 <= page_size <= 30:
            raise ConfigurationError("PRODUCT_PAGE_SIZE 必须在 1 到 30 之间。")
        if not 1 <= image_workers <= 16:
            raise ConfigurationError("IMAGE_DOWNLOAD_WORKERS 必须在 1 到 16 之间。")
        if image_max_dimension < 320 or not 1 <= image_webp_quality <= 100:
            raise ConfigurationError("图片最大尺寸需至少 320，WebP 质量需在 1 到 100 之间。")

        def workspace_path(name: str, default: str) -> Path:
            value = Path(os.getenv(name, default).strip()).expanduser()
            return value if value.is_absolute() else PROJECT_ROOT / value

        return cls(
            app_key=os.environ["APP_KEY"].strip(),
            app_secret=os.environ["APP_SECRET"].strip(),
            access_token=os.getenv("ACCESS_TOKEN", "").strip(),
            redirect_uri=redirect_uri,
            oauth_authorize_url=authorize_url,
            api_gateway=gateway,
            product_api_endpoint=product_endpoint,
            token_create_method=os.environ["TOKEN_CREATE_METHOD"].strip(),
            token_refresh_method=os.environ["TOKEN_REFRESH_METHOD"].strip(),
            sign_method=os.environ["SIGN_METHOD"].strip().lower(),
            api_format=os.environ["API_FORMAT"].strip(),
            product_language=os.getenv("PRODUCT_LANGUAGE", "ENGLISH").strip(),
            product_page_size=page_size,
            full_sync_start=os.getenv("FULL_SYNC_START", "2000-01-01 00:00:00").strip(),
            raw_products_file=workspace_path(
                "RAW_PRODUCTS_FILE", "data/raw/alibaba-products.json"
            ),
            sync_marker_file=workspace_path(
                "SYNC_MARKER_FILE", "data/raw/last_sync_at.txt"
            ),
            api_log_file=workspace_path("API_LOG_FILE", "logs/alibaba_api.log"),
            category_map_file=workspace_path(
                "CATEGORY_MAP_FILE", "data/raw/category-map.json"
            ),
            clean_products_file=workspace_path(
                "CLEAN_PRODUCTS_FILE", "data/processed/products.json"
            ),
            products_csv_file=workspace_path(
                "PRODUCTS_CSV_FILE", "data/processed/products.csv"
            ),
            category_products_dir=workspace_path(
                "CATEGORY_PRODUCTS_DIR", "data/processed/categories"
            ),
            product_image_dir=workspace_path(
                "PRODUCT_IMAGE_DIR", "src/assets/products"
            ),
            website_products_file=workspace_path(
                "WEBSITE_PRODUCTS_FILE", "src/data/products.json"
            ),
            image_download_workers=image_workers,
            image_max_dimension=image_max_dimension,
            image_webp_quality=image_webp_quality,
            compress_images=os.getenv("COMPRESS_IMAGES", "1").strip().lower()
            in {"1", "true", "yes", "on"},
            request_timeout_seconds=timeout,
            request_interval_seconds=interval,
            max_safe_retries=retries,
            open_browser=os.getenv("OPEN_BROWSER", "0").strip().lower()
            in {"1", "true", "yes", "on"},
        )
