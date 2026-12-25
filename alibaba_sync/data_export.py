"""Clean the official API snapshot, localize images, and export website data.

This module only consumes the JSON snapshot produced by product_sync.py. It
does not request or parse Alibaba web pages. Image URLs are taken from the
official API response and copied into the site's local asset tree.
"""

from __future__ import annotations

import csv
import hashlib
import html
import io
import json
import mimetypes
import re
import threading
import time
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass, field
from datetime import datetime, timezone
from html.parser import HTMLParser
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit, urlunsplit

import requests

from .config import PROJECT_ROOT, Settings


CATEGORY_ZH = {
    "Bamboo Raw Materials": "竹制原材料",
    "Noodles": "面条",
    "Other Food & Beverage": "其他食品与饮料",
    "Flour": "面粉",
    "Frozen Vegetables": "冷冻蔬菜",
    "Canned Vegetables": "罐装蔬菜",
    "Mushrooms": "食用菌",
    "Seaweed": "海苔与海藻",
    "Monosodium Glutamate": "味精",
    "Vinegar": "醋",
    "Chopsticks": "筷子",
    "fruit wine and rice wine": "果酒与米酒",
    "Preserved Vegetables": "腌制蔬菜",
    "Sushi Tools": "寿司工具",
    "Seafood Snacks": "海鲜零食",
    "Green Tea": "绿茶",
    "Coarse Cereal Products": "粗粮制品",
    "Breadcrumbs": "面包糠",
    "Soy Sauce": "酱油",
    "Meat Snacks": "肉类零食",
    "Octopus": "章鱼制品",
    "Bean Snacks": "豆类零食",
    "Seafood Condiment": "海鲜调味品",
    "Duck": "鸭肉制品",
    "Mixed Spices & Seasonings": "混合香辛料与调味品",
    "Dried Chili": "干辣椒",
    "Other Sauce": "其他酱料",
    "Mayonnaise": "蛋黄酱",
    "Chilli Sauce": "辣椒酱",
    "Bean Products": "豆制品",
    "Disposable Party Supplies Kits": "一次性派对用品",
    "Salad Sauce": "沙拉酱",
}

ALLOWED_TAGS = {
    "p", "br", "div", "span", "h1", "h2", "h3", "h4", "h5", "h6",
    "ul", "ol", "li", "strong", "b", "em", "i", "u", "blockquote",
    "table", "thead", "tbody", "tfoot", "tr", "th", "td", "hr", "img",
}
VOID_TAGS = {"br", "hr", "img"}
DROP_SUBTREES = {
    "script", "style", "iframe", "object", "embed", "form", "button", "input",
    "select", "textarea", "nav", "header", "footer", "svg", "canvas", "map",
    "noscript", "video", "audio",
}
DROP_MARKERS = (
    "recommend", "related-product", "similar-product", "store-nav", "shop-nav",
    "wangwang", "contact-supplier", "contact-us", "quick-buy", "add-to-cart",
    "product-recommend", "recommend-product", "advertisement", "platform-ad",
    "qr-code", "qrcode", "watermark", "ali-anchor", "back-to-top",
)
CONTACT_TEXT = re.compile(
    r"(?:\b(?:contact\s+us|contact\s+supplier|follow\s+us|whats?app|wechat|weixin|"
    r"skype|telegram|email\s+us|scan\s+(?:the\s+)?qr|visit\s+our\s+store)\b|"
    r"\b(?:e-?mail|phone|telephone|mobile|fax)\s*[:：]|"
    r"\b(?:recommended\s+products?|related\s+products?|you\s+may\s+also\s+like)\b)",
    re.I,
)
EMAIL = re.compile(r"\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b", re.I)
URL_TEXT = re.compile(r"\b(?:https?://|www\.)\S+", re.I)
PHONE = re.compile(r"(?<!\w)\+?\d[\d\s()./-]{7,}\d(?!\w)")
PLATFORM_TEXT = re.compile(r"\b(?:alibaba(?:\.com)?|aliexpress|1688\.com)\b", re.I)
SPACE = re.compile(r"\s+")


def text_value(value: Any) -> str:
    """Flatten common API scalar/list wrappers without preserving API shape."""
    if value is None:
        return ""
    if isinstance(value, (int, float)):
        return str(value)
    if isinstance(value, str):
        return value.strip()
    if isinstance(value, list):
        return ", ".join(filter(None, (text_value(item) for item in value)))
    if isinstance(value, dict):
        for key in ("string", "value", "content", "text", "name", "value_name"):
            if key in value:
                return text_value(value[key])
    return ""


def scrub_text(value: Any, *, remove_contact_sentence: bool = False) -> str:
    """Remove contact details, raw URLs, platform references and noise."""
    result = html.unescape(text_value(value))
    if remove_contact_sentence and CONTACT_TEXT.search(result):
        return ""
    result = EMAIL.sub("", result)
    result = URL_TEXT.sub("", result)
    result = PHONE.sub("", result)
    result = PLATFORM_TEXT.sub("", result)
    result = re.sub(r"\b(?:watermark|copyright\s+reserved)\b", "", result, flags=re.I)
    result = SPACE.sub(" ", result).strip(" \t\r\n|,;:-")
    return result


def normalized_image_url(value: Any) -> str:
    raw = text_value(value)
    if raw.startswith("//"):
        raw = "https:" + raw
    if raw.startswith("http://"):
        raw = "https://" + raw[7:]
    parts = urlsplit(raw)
    if parts.scheme != "https" or not parts.netloc:
        return ""
    # Keep query strings because some authorized CDN URLs rely on them.
    return urlunsplit((parts.scheme, parts.netloc, parts.path, parts.query, ""))


def slugify(value: str) -> str:
    slug = value.lower().replace("&", " and ")
    slug = re.sub(r"[^a-z0-9]+", "-", slug).strip("-")
    return slug or "uncategorized"


def own_id(source_id: str) -> str:
    """Create a stable site ID that cannot be reversed to the source ID."""
    return "product-" + hashlib.sha256(source_id.encode("utf-8")).hexdigest()[:14]


@dataclass
class Node:
    tag: str
    attrs: dict[str, str] = field(default_factory=dict)
    children: list["Node | str"] = field(default_factory=list)


class TreeParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.root = Node("root")
        self.stack = [self.root]

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        node = Node(tag.lower(), {key.lower(): value or "" for key, value in attrs})
        self.stack[-1].children.append(node)
        if tag.lower() not in VOID_TAGS:
            self.stack.append(node)

    def handle_startendtag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        self.handle_starttag(tag, attrs)
        if tag.lower() not in VOID_TAGS:
            self.handle_endtag(tag)

    def handle_endtag(self, tag: str) -> None:
        tag = tag.lower()
        for index in range(len(self.stack) - 1, 0, -1):
            if self.stack[index].tag == tag:
                del self.stack[index:]
                return

    def handle_data(self, data: str) -> None:
        self.stack[-1].children.append(data)


def plain_node_text(node: Node | str) -> str:
    if isinstance(node, str):
        return node
    return " ".join(plain_node_text(child) for child in node.children)


def should_drop_node(node: Node) -> bool:
    if node.tag in DROP_SUBTREES:
        return True
    metadata = " ".join(
        [node.attrs.get("id", ""), node.attrs.get("class", ""),
         node.attrs.get("data-section-title", ""), node.attrs.get("aria-label", "")]
    ).lower()
    if any(marker in metadata for marker in DROP_MARKERS):
        return True
    plain = plain_node_text(node).strip()
    if len(plain) <= 240 and CONTACT_TEXT.search(plain):
        return True
    text_sample = scrub_text(plain)
    return bool(text_sample == "" and plain)


def render_node(node: Node | str, image_paths: dict[str, str]) -> str:
    if isinstance(node, str):
        value = scrub_text(node, remove_contact_sentence=True)
        return html.escape(value, quote=False) if value else ""
    if should_drop_node(node):
        return ""
    content = "".join(render_node(child, image_paths) for child in node.children)
    if node.tag == "img":
        url = normalized_image_url(node.attrs.get("src", ""))
        local = image_paths.get(url, "")
        if not local:
            return ""
        alt = scrub_text(node.attrs.get("alt", ""), remove_contact_sentence=True)
        return f'<img src="{html.escape(local, quote=True)}" alt="{html.escape(alt, quote=True)}" loading="lazy">'
    if node.tag not in ALLOWED_TAGS or node.tag in {"root", "a"}:
        return content
    if node.tag in VOID_TAGS:
        return f"<{node.tag}>"
    return f"<{node.tag}>{content}</{node.tag}>"


def clean_rich_html(raw_html: Any, image_paths: dict[str, str]) -> str:
    raw = text_value(raw_html)
    if not raw:
        return ""
    parser = TreeParser()
    try:
        parser.feed(raw)
        parser.close()
    except Exception:
        # A malformed description should not prevent the catalogue export.
        return html.escape(scrub_text(re.sub(r"<[^>]*>", " ", raw)), quote=False)
    cleaned = "".join(render_node(child, image_paths) for child in parser.root.children)
    cleaned = re.sub(r"(?:\s|&nbsp;|&#160;)+", " ", cleaned, flags=re.I)
    cleaned = re.sub(r"(?:<p>\s*</p>|<div>\s*</div>)", "", cleaned, flags=re.I)
    return cleaned.strip()


def list_values(value: Any) -> list[str]:
    if value is None:
        return []
    if isinstance(value, dict):
        value = value.get("string", value.get("image_file", []))
    if not isinstance(value, list):
        value = [value]
    result = []
    for item in value:
        if isinstance(item, dict):
            item = item.get("image_url", item.get("url", item.get("src", "")))
        image_url = normalized_image_url(item)
        if image_url and image_url not in result:
            result.append(image_url)
    return result


def collect_html_images(raw_html: Any) -> list[str]:
    raw = text_value(raw_html)
    if not raw:
        return []
    parser = TreeParser()
    parser.feed(raw)
    result: list[str] = []

    def visit(node: Node | str) -> None:
        if isinstance(node, str):
            return
        if node.tag == "img":
            url = normalized_image_url(node.attrs.get("src", ""))
            if url and url not in result:
                result.append(url)
        for child in node.children:
            visit(child)

    visit(parser.root)
    return result


def get_category_name(detail: dict[str, Any], category_map: dict[str, Any]) -> tuple[str, str]:
    category_id = str(detail.get("category_id", ""))
    entry = category_map.get(category_id, {})
    name_en = scrub_text(entry.get("name", "")) or "Other Food & Beverage"
    return name_en, CATEGORY_ZH.get(name_en, name_en)


def get_attributes(detail: dict[str, Any]) -> list[tuple[str, str]]:
    container = detail.get("attributes") or {}
    values = container.get("product_attribute", []) if isinstance(container, dict) else []
    rows: list[tuple[str, str]] = []
    for item in values if isinstance(values, list) else []:
        if not isinstance(item, dict):
            continue
        label = scrub_text(item.get("attribute_name", ""))
        value = scrub_text(item.get("value_name", ""))
        if label and value:
            rows.append((label, value))
    return rows


def attr_by_label(attributes: list[tuple[str, str]], *labels: str) -> str:
    targets = {label.lower() for label in labels}
    values = [value for label, value in attributes if label.lower() in targets]
    return ", ".join(dict.fromkeys(values))


def normalize_trade(detail: dict[str, Any]) -> dict[str, Any]:
    source = detail.get("sourcing_trade") or detail.get("wholesale_trade") or {}
    if not isinstance(source, dict):
        return {}
    result: dict[str, Any] = {}
    currency = scrub_text(source.get("fob_currency", source.get("currency", "")))
    minimum = text_value(source.get("fob_min_price", source.get("min_price", "")))
    maximum = text_value(source.get("fob_max_price", source.get("max_price", "")))
    if minimum or maximum:
        result["priceRange"] = {
            "minimum": minimum or maximum,
            "maximum": maximum or minimum,
            "currency": currency,
        }
    moq = text_value(source.get("min_order_quantity", source.get("min_order_qty", "")))
    if moq:
        result["minimumOrderQuantity"] = moq.removesuffix(".0")
    unit = scrub_text(source.get("min_order_unit_type", source.get("fob_unit_type", "")))
    if unit:
        result["unit"] = unit
    delivery_root = source.get("deliver_periods") or {}
    periods = delivery_root.get("deliver_period", []) if isinstance(delivery_root, dict) else []
    days = [item.get("process_period") for item in periods if isinstance(item, dict) and item.get("process_period") not in (None, "")]
    if days:
        result["leadTimeDays"] = {"minimum": min(days), "maximum": max(days)}
    return result


@dataclass
class ProductWork:
    own_id: str
    category_slug: str
    main_urls: list[str]
    listed_detail_urls: list[str]
    html_urls: list[str]
    image_paths: dict[str, str] = field(default_factory=dict)


@dataclass
class DownloadJob:
    url: str
    path: Path


_thread_local = threading.local()


def download_job(job: DownloadJob, settings: Settings) -> tuple[bool, str]:
    job.path.parent.mkdir(parents=True, exist_ok=True)
    cached_extensions = (".webp",) if settings.compress_images else (".jpg", ".jpeg", ".png", ".webp", ".gif")
    for extension in cached_extensions:
        cached = job.path.with_suffix(extension)
        if cached.exists() and cached.stat().st_size > 0:
            return True, str(cached)
    if settings.compress_images:
        # Reuse a downloaded original and convert it instead of fetching again.
        for extension in (".jpg", ".jpeg", ".png", ".gif"):
            original = job.path.with_suffix(extension)
            if original.exists() and original.stat().st_size > 0:
                try:
                    from PIL import Image, ImageOps

                    image = ImageOps.exif_transpose(Image.open(original))
                    image.thumbnail((settings.image_max_dimension, settings.image_max_dimension))
                    if image.mode not in ("RGB", "RGBA"):
                        image = image.convert("RGB")
                    buffer = io.BytesIO()
                    image.save(buffer, format="WEBP", quality=settings.image_webp_quality, method=6)
                    compressed = job.path.with_suffix(".webp")
                    compressed.write_bytes(buffer.getvalue())
                    original.unlink()
                    return True, str(compressed)
                except ImportError as exc:
                    raise RuntimeError("COMPRESS_IMAGES=1 需要先安装 requirements.txt 中的 Pillow。") from exc
                except Exception as exc:
                    return False, f"{type(exc).__name__}: {exc}"
    session = getattr(_thread_local, "session", None)
    if session is None:
        session = requests.Session()
        session.headers.update({"User-Agent": "RunledoProductCatalogue/1.0"})
        _thread_local.session = session
    last_error = "unknown download error"
    attempts = settings.max_safe_retries + 1
    for attempt in range(attempts):
        try:
            response = session.get(job.url, timeout=settings.request_timeout_seconds)
            response.raise_for_status()
            content_type = response.headers.get("content-type", "").split(";", 1)[0].lower()
            if not content_type.startswith("image/"):
                raise ValueError(f"unexpected content type: {content_type or 'missing'}")
            payload = response.content
            if settings.compress_images:
                try:
                    from PIL import Image, ImageOps

                    image = ImageOps.exif_transpose(Image.open(io.BytesIO(payload)))
                    image.thumbnail((settings.image_max_dimension, settings.image_max_dimension))
                    if image.mode not in ("RGB", "RGBA"):
                        image = image.convert("RGB")
                    buffer = io.BytesIO()
                    image.save(buffer, format="WEBP", quality=settings.image_webp_quality, method=6)
                    payload = buffer.getvalue()
                except ImportError as exc:
                    raise RuntimeError("COMPRESS_IMAGES=1 需要先安装 requirements.txt 中的 Pillow。") from exc
                job.path = job.path.with_suffix(".webp")
            else:
                ext = mimetypes.guess_extension(content_type) or ".jpg"
                if ext == ".jpe":
                    ext = ".jpg"
                job.path = job.path.with_suffix(ext)
            job.path.write_bytes(payload)
            return True, str(job.path)
        except Exception as exc:  # network / image format errors are recorded per file
            last_error = f"{type(exc).__name__}: {exc}"
            if attempt + 1 < attempts:
                time.sleep(min(2 ** attempt, 8))
    return False, last_error


def build_product_work(records: list[dict[str, Any]], category_map: dict[str, Any], settings: Settings) -> list[ProductWork]:
    works: list[ProductWork] = []
    seen_ids: set[str] = set()
    used_slugs: set[str] = set()
    for record in records:
        if not isinstance(record, dict):
            continue
        detail = record.get("detail") or {}
        if not isinstance(detail, dict):
            continue
        source_id = text_value(detail.get("product_id") or record.get("product_id") or detail.get("id"))
        title = scrub_text(detail.get("subject", ""))
        if not source_id or not title:
            continue
        current_id = own_id(source_id)
        if current_id in seen_ids:
            continue
        seen_ids.add(current_id)
        category_en, _ = get_category_name(detail, category_map)
        category_slug = slugify(category_en)
        main_urls = list_values((detail.get("main_image") or {}).get("images", {}))
        detail_container = ((detail.get("struct_detail") or {}).get("detail_image") or {}).get("images", {})
        listed_detail_urls = list_values(detail_container)
        html_urls = collect_html_images(detail.get("description", ""))
        works.append(ProductWork(current_id, category_slug, main_urls, listed_detail_urls, html_urls))
    return works


def assign_paths(works: list[ProductWork], settings: Settings) -> list[DownloadJob]:
    jobs: list[DownloadJob] = []
    for work in works:
        folder = settings.product_image_dir / work.own_id
        used: set[str] = set()
        for index, url in enumerate(work.main_urls, 1):
            filename = f"main-{index:03d}"
            used.add(url)
            work.image_paths[url] = str(Path("/assets/products") / work.own_id / f"{filename}.jpg")
            jobs.append(DownloadJob(url, folder / f"{filename}.jpg"))
        detail_index = 0
        for url in work.listed_detail_urls + work.html_urls:
            if url in used:
                continue
            used.add(url)
            detail_index += 1
            filename = f"detail-{detail_index:03d}"
            work.image_paths[url] = str(Path("/assets/products") / work.own_id / f"{filename}.jpg")
            jobs.append(DownloadJob(url, folder / f"{filename}.jpg"))
    return jobs


def translated_slug_title(value: str, suffix: str = "") -> str:
    base = slugify(value)[:88].strip("-") or "product"
    return f"{base}-{suffix}" if suffix else base


def make_product(record: dict[str, Any], work: ProductWork, category_map: dict[str, Any]) -> dict[str, Any]:
    detail = record.get("detail") or {}
    title = scrub_text(detail.get("subject", "")) or "Product"
    name_slug = translated_slug_title(title)
    category_en, category_zh = get_category_name(detail, category_map)
    attributes = get_attributes(detail)
    keywords_wrapper = detail.get("keywords") or {}
    keywords = keywords_wrapper.get("string", []) if isinstance(keywords_wrapper, dict) else keywords_wrapper
    if not isinstance(keywords, list):
        keywords = [keywords]
    keywords = list(dict.fromkeys(filter(None, (scrub_text(item) for item in keywords))))
    trade = normalize_trade(detail)

    local_main = [work.image_paths[url] for url in work.main_urls if url in work.image_paths]
    local_main = [path for path in local_main if path]
    local_detail = [work.image_paths[url] for url in work.listed_detail_urls if work.image_paths.get(url)]
    html_images = [work.image_paths[url] for url in work.html_urls if work.image_paths.get(url)]
    local_detail = list(dict.fromkeys(local_detail + html_images))
    rich_html = clean_rich_html(detail.get("description", ""), work.image_paths)
    supplemental_images = [path for path in local_detail if path not in rich_html]
    if supplemental_images:
        image_html = "".join(
            f'<p><img src="{html.escape(path, quote=True)}" alt="{html.escape(title, quote=True)}" loading="lazy"></p>'
            for path in supplemental_images
        )
        rich_html = f"{rich_html}{image_html}"
    text_from_html = re.sub(r"<img\b[^>]*>", " ", rich_html, flags=re.I)
    short = scrub_text(re.sub(r"<[^>]*>", " ", text_from_html))
    short = re.sub(r"\s+", " ", short).strip()
    if not short or short.casefold() == title.casefold():
        short_en = f"{category_en} product listing from Runledo Foods. Explore product images and available specifications."
    else:
        short_en = short
    short_en = short_en[:240]
    short_zh = f"润乐多{category_zh}产品。浏览商品图片、商品描述与可用规格。"
    slug = name_slug
    # The own ID suffix keeps pages unique while hiding the source listing ID.
    slug = f"{slug}-{work.own_id[-6:]}"
    seo_description_en = scrub_text(short_en)[:155] or f"Product details for {title} from Runledo Foods."
    seo_description_zh = f"了解润乐多{category_zh}产品「{title[:54]}」的图片、商品描述与可用规格。"
    specifications = [{"label": label, "value": value} for label, value in attributes]
    return {
        "id": work.own_id,
        "slug": slug,
        "nameZh": title,
        "nameEn": title,
        "categoryZh": category_zh,
        "categoryEn": category_en,
        "categorySlug": work.category_slug,
        "keywords": keywords,
        "shortZh": short_zh,
        "shortEn": short_en,
        "descriptionZh": short_zh,
        "descriptionEn": short_en,
        "detailHtmlZh": rich_html,
        "detailHtmlEn": rich_html,
        "image": local_main[0] if local_main else "/assets/images/catalog-preview-01.svg",
        "images": local_main,
        "detailImages": local_detail,
        "imageAltZh": title,
        "imageAltEn": title,
        "trade": trade,
        "foodInfo": {
            "netWeight": attr_by_label(attributes, "Net Weight", "Net weight"),
            "grossWeight": attr_by_label(attributes, "Gross Weight", "Gross weight"),
            "weight": attr_by_label(attributes, "Weight", "Weight (kg)"),
            "packaging": attr_by_label(attributes, "Packaging", "Package", "Packaging Type", "packaging"),
            "shelfLife": attr_by_label(attributes, "Shelf Life", "Shelf life"),
            "storage": attr_by_label(attributes, "Storage Type", "Storage", "Storage Condition"),
            "origin": attr_by_label(attributes, "Place of Origin", "Origin"),
            "ingredients": attr_by_label(attributes, "Ingredients", "Ingredient"),
            "certifications": attr_by_label(attributes, "Certification", "Certifications", "Certificate"),
        },
        "specifications": specifications,
        "seoTitleZh": f"{title}｜润乐多食品",
        "seoTitleEn": f"{title} | Runledo Foods",
        "metaDescriptionZh": seo_description_zh,
        "metaDescriptionEn": seo_description_en,
    }


def csv_row(product: dict[str, Any]) -> dict[str, str]:
    trade = product.get("trade") or {}
    price = trade.get("priceRange") or {}
    lead = trade.get("leadTimeDays") or {}
    info = product.get("foodInfo") or {}
    return {
        "id": product["id"],
        "title": product["nameEn"],
        "category": product["categoryEn"],
        "keywords": ", ".join(product.get("keywords", [])),
        "price_min": str(price.get("minimum", "")),
        "price_max": str(price.get("maximum", "")),
        "currency": str(price.get("currency", "")),
        "moq": str(trade.get("minimumOrderQuantity", "")),
        "unit": str(trade.get("unit", "")),
        "lead_time_days_min": str(lead.get("minimum", "")),
        "lead_time_days_max": str(lead.get("maximum", "")),
        "weight": str(info.get("weight", "")),
        "shelf_life": str(info.get("shelfLife", "")),
        "storage": str(info.get("storage", "")),
        "origin": str(info.get("origin", "")),
        "ingredients": str(info.get("ingredients", "")),
        "image": product.get("image", ""),
        "detail_images": "; ".join(product.get("detailImages", [])),
    }


def write_json(path: Path, value: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def main() -> int:
    started = time.monotonic()
    settings = Settings.load()
    if not settings.raw_products_file.exists():
        raise FileNotFoundError(f"找不到商品同步快照：{settings.raw_products_file}")
    payload = json.loads(settings.raw_products_file.read_text(encoding="utf-8"))
    records = payload.get("products", []) if isinstance(payload, dict) else []
    category_payload = {}
    if settings.category_map_file.exists():
        category_payload = json.loads(settings.category_map_file.read_text(encoding="utf-8"))
    category_map = category_payload.get("categories", {})

    works = build_product_work(records, category_map, settings)
    jobs = assign_paths(works, settings)
    failures: list[dict[str, str]] = []
    succeeded = 0
    total = len(jobs)
    if total:
        with ThreadPoolExecutor(max_workers=settings.image_download_workers) as pool:
            futures = {pool.submit(download_job, job, settings): job for job in jobs}
            for number, future in enumerate(as_completed(futures), 1):
                job = futures[future]
                try:
                    ok, result = future.result()
                except Exception as exc:  # keep a single file from aborting all remaining downloads
                    ok, result = False, f"{type(exc).__name__}: {exc}"
                if ok:
                    succeeded += 1
                    if result != "cached":
                        # Ensure product data points at the actual extension after compression.
                        original = job.path.with_suffix(".jpg")
                        actual = Path(result)
                        for work in works:
                            prefix = str(Path("/assets/products") / work.own_id)
                            for url, local_path in list(work.image_paths.items()):
                                if local_path == str(original).replace(str(settings.product_image_dir), "/assets/products"):
                                    work.image_paths[url] = str(Path(prefix) / actual.name)
                else:
                    failures.append({"url": job.url, "path": str(job.path), "reason": result})
                if number % 100 == 0 or number == total:
                    print(f"图片处理进度：{number}/{total}，成功 {succeeded}，失败 {len(failures)}", flush=True)

    # Failed images are omitted from all public-facing fields and HTML.
    failed_urls = {item["url"] for item in failures}
    products: list[dict[str, Any]] = []
    by_source_id = {text_value((record.get("detail") or {}).get("product_id") or record.get("product_id")): record for record in records if isinstance(record, dict)}
    for work in works:
        for url in list(work.image_paths):
            if url in failed_urls:
                del work.image_paths[url]
        # Work IDs are stable hashes; locate their corresponding source row only in memory.
        record = next((item for item in records if isinstance(item, dict) and own_id(text_value((item.get("detail") or {}).get("product_id") or item.get("product_id"))) == work.own_id), None)
        if not record:
            continue
        products.append(make_product(record, work, category_map))

    products.sort(key=lambda item: (item["categoryEn"].casefold(), item["nameEn"].casefold(), item["id"]))
    category_groups: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for product in products:
        category_groups[product["categorySlug"]].append(product)

    write_json(settings.clean_products_file, products)
    write_json(settings.website_products_file, products)
    settings.products_csv_file.parent.mkdir(parents=True, exist_ok=True)
    rows = [csv_row(product) for product in products]
    with settings.products_csv_file.open("w", newline="", encoding="utf-8-sig") as handle:
        writer = csv.DictWriter(handle, fieldnames=list(rows[0]) if rows else list(csv_row({}).keys()))
        writer.writeheader()
        writer.writerows(rows)
    # Every category gets an independent JSON collection for static category pages.
    for category, entries in category_groups.items():
        write_json(settings.category_products_dir / category / "products.json", entries)

    failed_log = PROJECT_ROOT / "logs" / "image_download_failures.json"
    write_json(failed_log, failures)
    exported_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
    marker = settings.clean_products_file.parent / "last_export_at.txt"
    marker.parent.mkdir(parents=True, exist_ok=True)
    marker.write_text(exported_at + "\n", encoding="utf-8")
    summary = {
        "exportedAtUtc": exported_at,
        "products": len(products),
        "categories": len(category_groups),
        "imagesRequested": total,
        "imagesSucceeded": succeeded,
        "imagesFailed": len(failures),
        "elapsedSeconds": round(time.monotonic() - started, 2),
        "outputs": {
            "json": str(settings.clean_products_file.relative_to(PROJECT_ROOT)),
            "csv": str(settings.products_csv_file.relative_to(PROJECT_ROOT)),
            "website": str(settings.website_products_file.relative_to(PROJECT_ROOT)),
            "categoryCollections": str(settings.category_products_dir.relative_to(PROJECT_ROOT)),
            "imageFailures": str(failed_log.relative_to(PROJECT_ROOT)),
        },
    }
    write_json(PROJECT_ROOT / "logs" / "data_export_summary.json", summary)
    print(f"已导出 {len(products)} 款商品、{len(category_groups)} 个分类。")
    print(f"图片：请求 {total}，成功 {succeeded}，失败 {len(failures)}。")
    print(f"JSON：{settings.clean_products_file.relative_to(PROJECT_ROOT)}")
    print(f"CSV：{settings.products_csv_file.relative_to(PROJECT_ROOT)}")
    print(f"官网数据：{settings.website_products_file.relative_to(PROJECT_ROOT)}")
    if failures:
        print(f"图片失败清单：{failed_log.relative_to(PROJECT_ROOT)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
