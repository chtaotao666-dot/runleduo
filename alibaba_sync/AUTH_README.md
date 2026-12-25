# 阶段一：Alibaba.com / ICBU 授权工具

此工具只负责 OAuth 授权码、token 换取、token 刷新与有效期查看。它不访问店铺网页，也不抓取商品页面。

## 使用前准备

需要 Python 3.9 或更新版本，以及国际站自用型应用的 App Key、App Secret。回调地址必须公网可访问，并与开放平台应用中登记的 redirect URI 完全一致。官方授权指南的 URL 示例没有 `sp=icbu`，工具按文档参数生成授权链接。

首次在新副本中配置时，从项目根目录运行：

```sh
cp .env.example .env
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
```

如果 `.env` 已存在，跳过 `cp .env.example .env`，避免覆盖已经保存的授权 token 和配置。若只缺少虚拟环境，可单独运行 `python3 -m venv .venv` 和依赖安装命令。

编辑 `.env`，填写：

```dotenv
APP_KEY=你的App Key
APP_SECRET=你的App Secret
REDIRECT_URI=开放平台应用登记的公网可访问回调地址
```

其余端点已按阿里国际站官方卖家授权文档配置在 `.env.example` 中。凭证仅保存在本机 `.env`；该文件已加入 `.gitignore`。不要把 App Secret、授权 code 或完整 token 粘贴到聊天、工单或截图中。

## 取得 token

```sh
python -m alibaba_sync.auth_tool authorize
```

1. 工具生成带 `client_id`、`redirect_uri`、`response_type=code`、`force_auth=true` 和随机 `state` 的授权链接。官方指南示例使用 `https://open-api.alibaba.com/oauth/authorize`。
2. 在浏览器打开链接，用润乐多店铺账号登录并确认授权。
3. 浏览器跳转回已登记地址后，从地址栏复制带有 `code` 和 `state` 的完整回调 URL，粘贴回终端。回调地址必须公网可访问。
4. 工具校验回调的 `state`，然后向 `https://open-api.alibaba.com/rest/auth/token/create` 发送签名请求。
5. 成功后，`ACCESS_TOKEN`、`REFRESH_TOKEN`、过期时间和接口返回的账号元数据会写入 `.env`；终端只显示脱敏 token。

若只粘贴 `code` 而不粘贴完整 URL，工具会再询问回调 URL 中的 `state`。state 不匹配时必须重新运行 `authorize`。

## 刷新与有效期

查看 token 状态，不显示完整密钥：

```sh
python -m alibaba_sync.auth_tool status
```

使用 `.env` 中保存的 refresh token 调用官方 ICBU System API `/auth/token/refresh`：

```sh
python -m alibaba_sync.auth_tool refresh
```

开放平台响应中的 `expires_in` 和 `refresh_expires_in` 单位为秒。工具以两者计算并保存 UTC 的 `ACCESS_TOKEN_EXPIRES_AT` 与 `REFRESH_TOKEN_EXPIRES_AT`。refresh token 若已过期、被撤销或未返回，请重新运行 `authorize`。刷新成功时，如果平台轮换了 refresh token，`.env` 会一起更新。

## 官方接口与重试说明

官方卖家授权文档的 HTTP 示例使用 `https://open-api.alibaba.com/rest/auth/token/create`，并以 API 路径开头、再按 ASCII 顺序拼接请求参数名和值，以 App Secret 为密钥进行 HMAC-SHA256 签名。请求中的 `sign_method` 按官方示例填写 `sha256`。刷新接口沿用同一规则，路径为 `/auth/token/refresh`。

参考：[卖家授权介绍（官方文档）](https://open.alibaba.com/doc/doc.htm?docId=72&docType=1) · [配置卖家授权](https://open.alibaba.com/doc/doc.htm?docId=67&docType=1) · [API 权限申请](https://open.alibaba.com/doc/doc.htm?docId=44&docType=1) · [签名算法](https://open.alibaba.com/doc/doc.htm?docId=135&docType=1) · [HTTP 请求示例](https://open.alibaba.com/doc/doc.htm?docId=134&docType=1)

```text
授权页：https://open-api.alibaba.com/oauth/authorize
Token API base：https://open-api.alibaba.com/rest
授权换 token：/auth/token/create
刷新 token：/auth/token/refresh
sign_method：sha256（底层算法为 HMAC-SHA256）
```

单次请求间隔至少 1 秒。遇到明确的 HTTP 429 或连接建立超时，最多安全重试 3 次。授权 code 与可能轮换的 refresh token 具有一次性/轮换特性；读超时或不明确的 5xx 不会自动重放，避免再次提交同一个 code。遇到这类情况，重新授权生成新 code 后再试。

错误提示会区分权限、限流、参数、签名和 code 过期/复用。权限错误请先在开放平台控制台检查 ICBU 商品接口授权范围。

如果登录确认后反复回到授权页，先在应用控制台进入“应用管理 → 授权管理”查看授权策略：若策略为“允许绑定用户授权”，需要将润乐多店铺的卖家账号短码加入授权白名单；若为“允许登录用户授权”，无需配置白名单。并确认应用状态为“上线”。授权页若显示 `functions: -`，再到 API 权限申请/应用预览中确认产品 API 所需权限组已生效；商家类应用的官方权限说明列有“国际站基础权限包”。

回调地址也必须实际可访问。此前登记的 `https://runledoasianfood.com/alibaba` 返回 404。本机 `.env` 已改为可访问的 `https://runledoasianfood.com/`；下一次授权前，请先在应用控制台把回调 URL 改成完全相同的地址（包含末尾斜杠），再运行 `authorize`。官网首页会带着 `code`、`state` 参数打开，复制完整地址即可交给终端工具。

官网正式域名现改为 `https://sushiingredients.com`。如需在新域名下重新授权，先等 DNS 与首页路由上线，再把 `.env` 中的 `REDIRECT_URI` 和阿里巴巴开放平台登记的回调 URL 同时改成 `https://sushiingredients.com/`；两处必须完全一致。现有 token 可用期间无需为域名切换单独重新授权。

## 文件

- `alibaba_sync/config.py`：读取并校验项目根目录 `.env`。
- `alibaba_sync/auth_tool.py`：生成授权链接、验证 state、签名、换取与刷新 token。
- `.env.example`：本地配置模板；复制为 `.env` 后填写真实凭证。
- `requirements.txt`：Python 依赖。

商品 API 封装和商品列表/详情拉取见 [API_README.md](API_README.md)。商品数据清洗、图片下载和官网 JSON/CSV 导出使用 `./.venv/bin/python -m alibaba_sync.data_export`，完整流程见项目根目录 [README.md](../README.md)。
