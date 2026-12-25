# 润乐多食品官方网站与商品同步

项目包括润乐多食品英语（主域名默认）、简体中文、日语、葡萄牙语、俄语、阿拉伯语、西班牙语、法语和德语官网，以及一套通过 Alibaba.com / ICBU 官方开放平台拉取商品、下载图片并生成官网目录的工具。商品资料由官方商品列表和详情 API 获取；不会抓取店铺网页。

## 环境

- macOS
- Python 3.10 或更新版本
- Node.js 18 或更新版本
- 已上线并获批商品 API 权限的 ICBU 自用型应用

## 首次配置

在项目根目录打开终端。只在第一次配置时创建 `.env`；如果 `.env` 已存在，不要再次复制模板，以免覆盖 token 和应用配置。

```sh
cp .env.example .env
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
```

用文本编辑器打开 `.env`，填写 `APP_KEY`、`APP_SECRET` 和开放平台登记的 `REDIRECT_URI`。其他同步参数已提供默认值。`.env` 已加入忽略清单，不要提交或分享它。

授权工具说明：[alibaba_sync/AUTH_README.md](alibaba_sync/AUTH_README.md)。本项目当前授权已完成；重新授权时运行：

```sh
./.venv/bin/python -m alibaba_sync.auth_tool authorize
```

token 状态及刷新命令见授权说明。不要把 App Secret、授权 code 或完整 token 发到聊天或日志中。

## 拉取并导出商品

全量拉取所有在售商品（首次使用）：

```sh
./.venv/bin/python -m alibaba_sync.product_sync --mode full
```

后续按保存的同步时间增量拉取：

```sh
./.venv/bin/python -m alibaba_sync.product_sync --mode incremental
```

也可指定开始时间：

```sh
./.venv/bin/python -m alibaba_sync.product_sync --mode incremental --since '2026-01-01 00:00:00'
```

拉取完成后清洗字段、下载商品图片并更新官网数据：

```sh
npm run export:products
npm run build
npm run serve
```

浏览器访问 `http://127.0.0.1:4173`。主域名根路径默认显示英语；中文、日语、葡萄牙语、俄语、阿拉伯语、西班牙语、法语和德语分别位于 `/zh/`、`/ja/`、`/pt/`、`/ru/`、`/ar/`、`/es/`、`/fr/` 和 `/de/`；旧 `/en/` 路径会跳转到英语对应页面。正式域名 `https://sushiingredients.com` 已配置在 `src/data/site.json`，构建会生成九种语言的静态页面、canonical、hreflang 和 sitemap。首页使用全屏 GPT Image 2 食品场景轮播。前台不展示商品价格；产品页自动生成 title 与 description，并提供 WhatsApp 和邮箱询盘入口。商品标题与原始规格按 API 提供的英文展示。临时预览或更换域名时，可通过环境变量覆盖：

```sh
SITE_URL=https://你的正式域名 npm run build
```

新站已配置 GA4 测量 ID `G-YLJGZT8TDR`。构建时只会在 `sushiingredients.com` 加载 GA4；其他域名、本地预览和旧网站不会发送数据。GTM 容器 `GTM-KC77N7GG` 可作为替代接入方式：需先在 GTM 中配置并发布关联此数据流的 GA4 Google 标签，再移除 GA4 测量 ID；构建逻辑会优先使用 GA4 直连，避免两种方式同时加载导致重复统计。

正式页埋点覆盖商品浏览、站内搜索、分类筛选、语言切换、联系方式点击和成功提交询盘（GA4 `generate_lead`）。`npm run build:static` 的静态预览不包含后台询盘表单；localhost 与其他预览域名不发送 GA 数据。站点事件不包含姓名、邮箱、电话或自由文本。若切换为 GTM 接入，再为商品查看、目录搜索、分类筛选、语言切换、联系方式点击和成功询盘配置 GTM 触发器及 GA4 事件标签。

更新商品时，按“增量拉取 → 商品导出 → 网站构建”顺序运行。API 详情请求遵守 `.env` 中每接口至少 1 秒间隔；数据量较大时请等待任务完成。

## 官网管理后台

正式站后台位于 `/admin/`，可维护商品、首页轮播 Banner、摄影作品、新闻和联系方式，并查看、标记询盘状态。内容写入 Cloudflare D1，图片写入 Workers KV；图片支持 PNG、JPG、WebP，单张最大 7 MB。新询盘先保存到 D1，再异步邮件通知 `sale1@runledo.com`。自动发布配置见下方 Cloudflare 部署说明。

本地 Cloudflare Worker 预览使用 `npm run dev`，包含本地模拟的 D1、KV 和 Worker API。旧的文件式 Node 管理服务 `npm run serve` 仅适用于本机维护；其本地修改不会同步到 Cloudflare D1。部署后请使用 Cloudflare 站点 `/admin/` 管理正式数据。

## Cloudflare 部署说明

新站使用 Cloudflare Worker + Workers Static Assets，后台 API 和前台询盘由 Worker 处理，CMS 与询盘保存在 D1，上传图片保存在 Workers KV。新询盘存入 D1 后通过 Cloudflare Email Service 发到 `sale1@runledo.com`；发件地址为 `leads@sushiingredients.com`。旧域名和旧站不在此项目的 Cloudflare 配置中，部署本项目不会修改旧站。

图片存储使用 Workers Free 计划的 KV 免费额度：账号总计 1 GB，每天最多 1,000 次写入和 100,000 次读取，单个文件最大 25 MiB。后台限制每张图片 7 MB。KV 跨地区同步不是即时的；新上传的图片在传播完成前，个别地区可能短暂返回未找到。超出免费计划额度时 KV 操作会失败，不会自动切换到付费计划。额度说明见 [Workers KV limits](https://developers.cloudflare.com/kv/platform/limits/) 和 [Workers KV pricing](https://developers.cloudflare.com/kv/platform/pricing/)。

邮件通知仅发送到已验证的 Cloudflare Email Service 目的地址。发件域需要先在 Cloudflare Email Sending 中启用并通过 DNS 验证；`sushiingredients.com` Zone 尚未激活时，邮件发送无法生效。询盘会先写入 D1，即使邮件发送失败，后台记录仍保留。

为了让 Google 持续抓取带完整内容的多语言、产品和新闻静态页面，后台保存时会先写入 D1，再调用 Workers Builds Deploy Hook 重建并发布静态页面。Cloudflare 必须连接一个 Git 仓库才能创建 Deploy Hook；没有连接仓库或未设置 Hook 时，内容仍会保存，但公开页面不会自动同步，后台会提示这一状态。

### 本地 Cloudflare 预览

1. 复制 `.dev.vars.example` 为 `.dev.vars`，设置本地后台密码，并为 `SESSION_SECRET`、`CMS_EXPORT_SECRET` 填入不同的随机长字符串。该文件已被 Git 忽略。
2. 运行 `npm run dev`，按终端显示的本地地址打开预览。

### 首次部署

1. 将 `.prod.secrets.example` 复制为 `.prod.secrets`，设置后台密码，并为 `SESSION_SECRET`、`CMS_EXPORT_SECRET` 填入不同的随机长字符串。该文件已被 Git 忽略。
2. 使用 Cloudflare 账号登录 `cf` CLI，然后从本项目目录运行 `npm run deploy:init`。该命令用 `.prod.secrets` 首次部署 Worker。D1 数据库 `runledo-content` 已创建并应用初始迁移，KV namespace `runledo-uploads` 已创建。首次构建会将本地 CMS 数据作为隐藏的初始化种子；Worker 首次读取后台数据时将其写入 D1。
3. 在 Worker 的 **Settings → Variables and Secrets** 设置运行时 Secret：

   首次部署已通过 `.prod.secrets` 上传 `ADMIN_PASSWORD`、`SESSION_SECRET` 和 `CMS_EXPORT_SECRET`；此处可检查设置是否存在。

   后台账号默认为 `admin`。D1 与 KV 绑定名由 `cloudflare.config.ts` 配置为 `CMS_DB` / `runledo-content` 和 `UPLOADS` / `runledo-uploads`。

4. 在 Workers Builds 的 **Settings → Build** 设置：

   - Build command：`npm run build:cloudflare`
   - Deploy command：`cf deploy --prebuilt`
   - Build variable：`CF_CMS_EXPORT_URL=https://sushiingredients.com`
   - Build Secret：`CF_CMS_EXPORT_TOKEN`，值与 Worker Secret `CMS_EXPORT_SECRET` 相同。

   严格构建会在导出失败时停止，避免发布旧内容或空内容。

5. 在 Worker 的 **Settings → Build → Deploy Hooks** 为生产分支创建 Hook；将生成的 URL 添加为 Worker Secret `PUBLISH_HOOK_URL`。Hook URL 是凭证，不要写入仓库。
6. 将 `sushiingredients.com` 绑定到新 Worker。若域名尚未加入 Cloudflare，先添加新域名 Zone，并只更新这个域名在注册商的 Nameserver；不要更改旧域名的 DNS。需要 `www` 域名时再添加对应 DNS / Worker 绑定。
7. 在 `sushiingredients.com` 的 DNS 中添加 Search Console TXT 记录：`google-site-verification=TLpeYH3CHJ4gm1msTrvXf51ovKZ2z6L3pEurtRFdYRs`。验证后在 Search Console 提交 `https://sushiingredients.com/sitemap.xml`。

Cloudflare 资源说明：[Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/)、[Deploy Hooks](https://developers.cloudflare.com/workers/ci-cd/builds/deploy-hooks/)、[D1](https://developers.cloudflare.com/d1/)、[Workers KV](https://developers.cloudflare.com/kv/) 和 [Workers Static Assets](https://developers.cloudflare.com/workers/static-assets/)。

## 输出文件

- `data/processed/products.json`：清洗后的完整官网商品数据。
- `data/processed/products.csv`：便于人工核对的商品核心字段。
- `data/processed/categories/<分类>/products.json`：每个分类独立的数据集合。
- `src/data/products.json`：官网构建直接使用的商品目录。
- `src/assets/products/<官网商品编号>/`：已下载并按规范英文文件名保存的本地图片。
- `src/assets/images/runledo-banner-*.webp`：首页全屏轮播图（GPT Image 2 生成并转换为 WebP）。
- `data/processed/last_export_at.txt`：最近一次商品导出时间。
- `logs/data_export_summary.json`：商品数、分类数、图片处理数和耗时。
- `logs/image_download_failures.json`：图片下载失败明细；无失败时为空数组。
- `data/raw/`：API 原始暂存数据，仅供同步工具内部使用，已从 Git 忽略；不要直接发布到网站。

导出过程会清理商品富文本中的平台导航、推荐区、链接、联系信息、内联样式和无关 HTML 属性；图片地址会替换为网站本地路径。官网编号由内部稳定散列生成，导出商品数据不包含原始平台编号或店铺详情链接。商品页面的标题和 meta description 根据商品名称、分类和资料自动生成。

图片默认转换为 WebP（质量、最大尺寸由 `.env` 的 `IMAGE_WEBP_QUALITY` 和 `IMAGE_MAX_DIMENSION` 控制），便于网站加载。需要保留原图时，在 `.env` 设置 `COMPRESS_IMAGES=0`。重新导出时会优先复用本地图片；启用压缩后也会把已下载的原图转换为 WebP。Pillow 已列在依赖中；单独补装命令为：

```sh
./.venv/bin/python -m pip install 'Pillow>=10,<12'
```

## 常见问题

- **`ModuleNotFoundError: No module named 'alibaba_sync'`**：先 `cd` 到本项目根目录，再运行 `./.venv/bin/python -m ...`。
- **token 过期或权限不足**：执行 `./.venv/bin/python -m alibaba_sync.auth_tool status`；过期时运行 `refresh`。仍报权限错误时，在开放平台核对应用上线状态和 ICBU 商品接口权限。
- **接口限流或暂时失败**：同步工具会按配置等待并重试。稍后使用增量模式重跑；查看 `logs/alibaba_api.log` 和 `logs/product_sync_failures.json`。不要频繁重复全量拉取。
- **图片下载失败**：查看 `logs/image_download_failures.json`。失败图片不会保留外链，重新运行 `npm run export:products` 会重试未下载文件。
- **终端提示找不到 `.venv/bin/python`**：在项目根目录运行 `python3 -m venv .venv`，再安装 `requirements.txt`。

## 官方 API 文档

- [商品列表查询 `alibaba.icbu.product.list`](https://open.alibaba.com/doc/api.htm#/api?cid=2&path=alibaba.icbu.product.list&methodType=GET/POST)
- [商品详情查询 `alibaba.icbu.product.get`](https://open.alibaba.com/doc/api.htm#/api?cid=2&path=alibaba.icbu.product.get&methodType=GET/POST)
- [授权、token 管理与接口签名](alibaba_sync/AUTH_README.md)
- [API 参数、分页与增量同步说明](alibaba_sync/API_README.md)
