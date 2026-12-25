# 阶段二：官方 ICBU 商品 API 拉取

本阶段只调用 Alibaba.com 国际站开放平台 API，不访问或抓取店铺网页。商品列表和详情使用官方 API；原始响应暂存为 JSON，后续阶段再清洗为官网数据结构。

## 官方接口和参数

- 列表：`alibaba.icbu.product.list`
- 详情：`alibaba.icbu.product.get`
- API 入口：`https://open-api.alibaba.com/sync`
- 列表每页最多 30 条；全量同步只请求审核通过且上架的商品（`status=approved`、`display=Y`）。
- 列表必填语种为 `ENGLISH`。增量过滤使用 `gmt_modified_from` / `gmt_modified_to`，格式为 `yyyy-MM-dd HH:mm:ss`。
- 列表返回 `product_id`（详情接口需要的加密 ID）和 `id`（商品明文 ID）。详情接口必须传加密的 `product_id`，不能拿明文 `id` 代替。
- 官方接口单个时间范围最多翻到第 5000 条。若超过，脚本会递归拆分修改时间范围后再拉取，并按商品明文 ID 去重。
- 请求按 ASCII 顺序拼接所有非空参数，包含 `method` 参数，不额外在签名字符串前拼 API 名称；用 App Secret 执行 HMAC-SHA256，`sign_method=sha256`。这与 `/rest/auth/token/*` 的签名形式不同。

## 配置

阶段一授权成功后，`.env` 中已有 `ACCESS_TOKEN`。确认以下配置存在（模板已列出）：

```dotenv
PRODUCT_API_ENDPOINT=https://open-api.alibaba.com/sync
PRODUCT_LANGUAGE=ENGLISH
PRODUCT_PAGE_SIZE=30
FULL_SYNC_START=2000-01-01 00:00:00
RAW_PRODUCTS_FILE=data/raw/alibaba-products.json
SYNC_MARKER_FILE=data/raw/last_sync_at.txt
API_LOG_FILE=logs/alibaba_api.log
```

Access token 只从本机 `.env` 读取，不会写入请求日志。请求日志会记录接口名、非敏感参数、HTTP 状态和耗时。

## 运行

在项目根目录执行全量同步：

```sh
./.venv/bin/python -m alibaba_sync.product_sync --mode full
```

首次全量完成后，脚本保存 `data/raw/last_sync_at.txt`。按此标记继续增量同步：

```sh
./.venv/bin/python -m alibaba_sync.product_sync --mode incremental
```

也可以明确指定 UTC 开始时间：

```sh
./.venv/bin/python -m alibaba_sync.product_sync --mode incremental --since '2026-01-01 00:00:00'
```

## 输出

- `data/raw/alibaba-products.json`：列表和详情 API 原始数据，尚未去除平台字段。
- `data/raw/last_sync_at.txt`：成功完成详情拉取后的增量时间标记；有详情失败时不会推进。
- `logs/alibaba_api.log`：接口、脱敏参数、状态和耗时。
- `logs/product_sync_failures.json`：本次列表数、详情成功/失败数与失败原因。

增量同步会按明文商品 ID 合并原始文件；全量同步会重建原始文件。详情调用遵循 `.env` 中至少 1 秒的接口请求间隔，商品较多时需要等待。

## 官方文档

- [商品查询 `alibaba.icbu.product.list`](https://open.alibaba.com/doc/api.htm#/api?cid=2&path=alibaba.icbu.product.list&methodType=GET/POST)
- [获得单个商品详情 `alibaba.icbu.product.get`](https://open.alibaba.com/doc/api.htm#/api?cid=2&path=alibaba.icbu.product.get&methodType=GET/POST)
- [HTTP 请求示例和签名规则](https://open.alibaba.com/doc/doc.htm?docId=134&docType=1)
- [API 权限申请](https://open.alibaba.com/doc/doc.htm?docId=44&docType=1)
