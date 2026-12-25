import siteDefaults from '../data/site.json';
import { emptyCms, normalizeCms } from '../data/cms-defaults.js';

const COOKIE_NAME = 'runledo_admin_session';
const SESSION_MS = 8 * 60 * 60 * 1000;
const MAX_UPLOAD_BYTES = 7 * 1024 * 1024;
const MAX_UPLOAD_REQUEST_BYTES = 12 * 1024 * 1024;
const schemaPromises = new WeakMap();
let catalogPromise;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const json = (status, value, extraHeaders = {}) => new Response(JSON.stringify(value), {
  status,
  headers: {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    ...extraHeaders
  }
});

const cleanText = (value, maximum = 500) => String(value ?? '')
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
  .trim()
  .slice(0, maximum);
const slugify = (value) => cleanText(value, 180).normalize('NFKD').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 96) || 'item';
const uniqueStrings = (value, maximum = 16, itemMaximum = 240) => [...new Set(
  (Array.isArray(value) ? value : []).map((item) => cleanText(item, itemMaximum)).filter(Boolean)
)].slice(0, maximum);
const isAssetPath = (value) => typeof value === 'string'
  && /^\/assets\/(?:uploads|products|images)\/[A-Za-z0-9_./-]+$/.test(value)
  && !value.includes('..');

function mustAssetPath(value, fallback = '') {
  const candidate = cleanText(value, 500);
  if (isAssetPath(candidate)) return candidate;
  if (fallback && isAssetPath(fallback)) return fallback;
  throw new HttpError(400, '请先上传图片，或选择网站已有图片。');
}

async function ensureSchema(db) {
  let pending = schemaPromises.get(db);
  if (!pending) {
    pending = db.batch([
      db.prepare(`CREATE TABLE IF NOT EXISTS cms_state (
        id TEXT PRIMARY KEY CHECK (id = 'main'),
        payload TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`),
      db.prepare(`CREATE TABLE IF NOT EXISTS inquiries (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('new', 'read', 'replied')),
        payload TEXT NOT NULL
      )`),
      db.prepare('CREATE INDEX IF NOT EXISTS inquiries_created_at_idx ON inquiries(created_at)'),
      db.prepare(`CREATE TABLE IF NOT EXISTS rate_limits (
        id TEXT PRIMARY KEY,
        window_start INTEGER NOT NULL,
        attempts INTEGER NOT NULL
      )`)
    ]).catch((error) => {
      schemaPromises.delete(db);
      throw error;
    });
    schemaPromises.set(db, pending);
  }
  await pending;
}

async function loadCms(env) {
  await ensureSchema(env.CMS_DB);
  const row = await env.CMS_DB.prepare("SELECT payload FROM cms_state WHERE id = 'main'").first();
  if (row?.payload) return normalizeCms(JSON.parse(row.payload));
  let cms = emptyCms();
  try {
    const seedUrl = new URL('/_internal/cms-seed.json', 'https://internal-assets.invalid');
    const response = await env.ASSETS.fetch(new Request(seedUrl));
    if (response.ok) cms = normalizeCms(await response.json());
  } catch (error) {
    console.warn('Cloudflare CMS seed asset unavailable; using defaults.', { message: error?.message || 'unknown error' });
  }
  await saveCms(env, cms);
  return cms;
}

async function saveCms(env, value) {
  await ensureSchema(env.CMS_DB);
  const cms = normalizeCms(value);
  const payload = JSON.stringify({ ...cms, inquiries: [] });
  await env.CMS_DB.prepare(`INSERT INTO cms_state(id, payload, updated_at)
    VALUES('main', ?, ?)
    ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at`)
    .bind(payload, new Date().toISOString()).run();
  return cms;
}

async function loadCatalog(request, env) {
  if (!catalogPromise) {
    const assetUrl = new URL('/_internal/catalog.json', request.url);
    catalogPromise = env.ASSETS.fetch(new Request(assetUrl, { method: 'GET' })).then(async (response) => {
      if (!response.ok) throw new Error(`catalog asset returned ${response.status}`);
      return response.json();
    }).catch((error) => {
      catalogPromise = undefined;
      throw error;
    });
  }
  return catalogPromise;
}

function mergeProductCatalog(sourceProducts, cms, includeHidden = false) {
  const hidden = new Set(cms.hiddenProductIds.map(String));
  const source = sourceProducts.map((product) => {
    const override = cms.productOverrides[String(product.id)] || {};
    return {
      ...product,
      ...override,
      trade: { ...(product.trade || {}), ...(override.trade || {}) },
      foodInfo: { ...(product.foodInfo || {}), ...(override.foodInfo || {}) },
      specifications: override.specifications || product.specifications || [],
      published: !hidden.has(String(product.id))
    };
  });
  const manual = cms.manualProducts.map((product) => ({ ...product, published: !hidden.has(String(product.id)) }));
  return [...source, ...manual].filter((product) => includeHidden || product.published);
}

function productForAdmin(product) {
  return {
    id: String(product.id), slug: product.slug, active: product.published !== false,
    ...product,
    detailImages: Array.isArray(product.detailImages) ? product.detailImages
      : [...String(product.detailHtmlEn || '').matchAll(/<img[^>]+src="(\/assets\/[^\"]+)"/g)].map((match) => match[1]),
    specifications: product.specifications || [],
    images: product.images || [product.image]
  };
}

async function allProducts(request, env, { includeHidden = true } = {}) {
  const [sourceProducts, cms] = await Promise.all([loadCatalog(request, env), loadCms(env)]);
  return mergeProductCatalog(sourceProducts, cms, includeHidden).map(productForAdmin);
}

async function readJson(request, maxBytes = 2 * 1024 * 1024) {
  const declared = Number(request.headers.get('content-length') || 0);
  if (declared > maxBytes) throw new HttpError(413, '提交内容过大。');
  const buffer = await request.arrayBuffer();
  if (buffer.byteLength > maxBytes) throw new HttpError(413, '提交内容过大。');
  try { return JSON.parse(new TextDecoder().decode(buffer) || '{}'); }
  catch { throw new HttpError(400, '请求数据格式错误。'); }
}

function parseCookies(header = '') {
  const cookies = {};
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const name = part.slice(0, index).trim();
    try { cookies[name] = decodeURIComponent(part.slice(index + 1).trim()); }
    catch { cookies[name] = ''; }
  }
  return cookies;
}

function base64UrlEncode(bytes) {
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlDecode(value) {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=');
  const binary = atob(base64);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

async function hmacKey(secret) {
  return crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

async function createSession(secret, username) {
  const payload = {
    username,
    csrf: base64UrlEncode(crypto.getRandomValues(new Uint8Array(24))),
    expiresAt: Date.now() + SESSION_MS
  };
  const encoded = base64UrlEncode(new TextEncoder().encode(JSON.stringify(payload)));
  const signature = await crypto.subtle.sign('HMAC', await hmacKey(secret), new TextEncoder().encode(encoded));
  return { token: `${encoded}.${base64UrlEncode(new Uint8Array(signature))}`, csrf: payload.csrf };
}

async function activeSession(request, env) {
  if (!env.SESSION_SECRET) return null;
  const token = parseCookies(request.headers.get('cookie') || '')[COOKIE_NAME];
  if (!token) return null;
  const [encoded, signature, ...extra] = token.split('.');
  if (!encoded || !signature || extra.length) return null;
  try {
    const valid = await crypto.subtle.verify('HMAC', await hmacKey(env.SESSION_SECRET), base64UrlDecode(signature), new TextEncoder().encode(encoded));
    if (!valid) return null;
    const payload = JSON.parse(new TextDecoder().decode(base64UrlDecode(encoded)));
    if (typeof payload.expiresAt !== 'number' || payload.expiresAt <= Date.now()) return null;
    payload.expiresAt = Date.now() + SESSION_MS;
    return payload;
  } catch { return null; }
}

function cookieHeader(token, request, maxAge = SESSION_MS / 1000) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`;
}

async function constantTimeEqual(left, right) {
  const encoder = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(String(left))),
    crypto.subtle.digest('SHA-256', encoder.encode(String(right)))
  ]);
  const aa = new Uint8Array(a);
  const bb = new Uint8Array(b);
  let difference = 0;
  for (let index = 0; index < aa.length; index += 1) difference |= aa[index] ^ bb[index];
  return difference === 0;
}

function sameOrigin(request) {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try { return new URL(origin).origin === new URL(request.url).origin; }
  catch { return false; }
}

async function requireSession(request, env) {
  const session = await activeSession(request, env);
  if (!session) throw new HttpError(401, '登录状态已失效，请重新登录。');
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method)
    && request.headers.get('x-csrf-token') !== session.csrf) {
    throw new HttpError(403, '页面已过期，请刷新后重试。');
  }
  return session;
}

async function digestHex(value) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(value))));
  return [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function takeRateLimit(env, key, limit, intervalMs) {
  const windowStart = Math.floor(Date.now() / intervalMs);
  const row = await env.CMS_DB.prepare(`INSERT INTO rate_limits(id, window_start, attempts) VALUES(?, ?, 1)
    ON CONFLICT(id) DO UPDATE SET
      attempts = CASE WHEN rate_limits.window_start = excluded.window_start THEN rate_limits.attempts + 1 ELSE 1 END,
      window_start = excluded.window_start
    RETURNING attempts`).bind(key, windowStart).first();
  return Number(row?.attempts || 0) <= limit;
}

async function requestRateKey(request, kind) {
  const address = request.headers.get('CF-Connecting-IP') || 'unknown';
  return `${kind}:${await digestHex(address)}`;
}

async function triggerPublish(env) {
  if (!env.PUBLISH_HOOK_URL) return false;
  try {
    const response = await fetch(env.PUBLISH_HOOK_URL, { method: 'POST' });
    return response.ok;
  } catch { return false; }
}

async function saveAndPublish(env, change) {
  const cms = await loadCms(env);
  const after = structuredClone(cms);
  const result = change(after);
  await saveCms(env, after);
  const publishScheduled = await triggerPublish(env);
  return { result, publishScheduled };
}

function normalizeSpecifications(value) {
  if (Array.isArray(value)) {
    return value.slice(0, 80).map((item) => ({ label: cleanText(item.label, 100), value: cleanText(item.value, 500) }))
      .filter((item) => item.label && item.value);
  }
  return String(value || '').split(/\r?\n/).map((line) => {
    const [label, ...rest] = line.split('\t');
    return { label: cleanText(label, 100), value: cleanText(rest.join('\t'), 500) };
  }).filter((item) => item.label && item.value).slice(0, 80);
}

const escapeHtml = (value = '') => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const escapeRegex = (value = '') => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function normalizeProductFields(input, existing = {}) {
  const nameEn = cleanText(input.nameEn ?? existing.nameEn, 180);
  const nameZh = cleanText(input.nameZh ?? existing.nameZh ?? nameEn, 180);
  const categoryEn = cleanText(input.categoryEn ?? existing.categoryEn ?? 'Food products', 100);
  const categoryZh = cleanText(input.categoryZh ?? existing.categoryZh ?? categoryEn, 100);
  const image = mustAssetPath(input.image ?? existing.image);
  const images = uniqueStrings([image, ...(input.images ?? existing.images ?? [])], 16, 500).map((item) => mustAssetPath(item));
  const detailImages = uniqueStrings(input.detailImages ?? existing.detailImages ?? [], 30, 500).map((item) => mustAssetPath(item));
  if (!nameEn || !categoryEn) throw new HttpError(400, '英文产品名称和英文分类为必填项。');
  const descriptionEn = cleanText(input.descriptionEn ?? existing.descriptionEn, 5000);
  const descriptionZh = cleanText(input.descriptionZh ?? existing.descriptionZh ?? descriptionEn, 5000);
  const shortEn = cleanText(input.shortEn ?? existing.shortEn ?? descriptionEn, 500);
  const shortZh = cleanText(input.shortZh ?? existing.shortZh ?? descriptionZh, 500);
  const specifications = normalizeSpecifications(input.specifications ?? existing.specifications ?? []);
  const trade = {
    ...(existing.trade || {}),
    minimumOrderQuantity: cleanText(input.minimumOrderQuantity ?? existing.trade?.minimumOrderQuantity, 80),
    unit: cleanText(input.unit ?? existing.trade?.unit, 60)
  };
  const foodInfo = { ...(existing.foodInfo || {}) };
  for (const field of ['netWeight', 'grossWeight', 'packaging', 'shelfLife', 'storage', 'origin', 'ingredients', 'certifications']) {
    foodInfo[field] = cleanText(input[field] ?? existing.foodInfo?.[field], 500);
  }
  const seoTitleEn = cleanText(input.seoTitleEn ?? existing.seoTitleEn, 70) || `${nameEn} | Runledo Foods`;
  const seoTitleZh = cleanText(input.seoTitleZh ?? existing.seoTitleZh, 70) || `${nameZh}｜润乐多食品`;
  const metaDescriptionEn = cleanText(input.metaDescriptionEn ?? existing.metaDescriptionEn, 300)
    || cleanText(`${descriptionEn || shortEn || `${categoryEn} product from Runledo Foods.`} Contact us for product details and wholesale enquiries.`, 158);
  const metaDescriptionZh = cleanText(input.metaDescriptionZh ?? existing.metaDescriptionZh, 300)
    || cleanText(`${descriptionZh || shortZh || `润乐多${categoryZh}产品。`} 查看商品图片与规格，联系润乐多咨询合作。`, 158);
  const oldDetailImages = Array.isArray(existing.detailImages) ? existing.detailImages : [];
  const detailHtml = (field, alt) => {
    const current = String(existing[field] || '');
    if (!current) return detailImages.map((src) => `<p><img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" loading="lazy"></p>`).join('');
    let html = current;
    for (const removed of oldDetailImages.filter((src) => !detailImages.includes(src))) {
      const src = escapeRegex(escapeHtml(removed));
      html = html.replace(new RegExp(`<p>\\s*<img\\b(?=[^>]*src="${src}")[^>]*>\\s*<\\/p>`, 'gi'), '');
      html = html.replace(new RegExp(`<img\\b(?=[^>]*src="${src}")[^>]*>`, 'gi'), '');
    }
    const added = detailImages.filter((src) => !oldDetailImages.includes(src));
    return html + added.map((src) => `<p><img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" loading="lazy"></p>`).join('');
  };
  return {
    nameEn, nameZh, categoryEn, categoryZh, categorySlug: slugify(categoryEn), shortEn, shortZh,
    descriptionEn, descriptionZh, seoTitleEn, seoTitleZh, metaDescriptionEn, metaDescriptionZh,
    image, images, imageAltEn: nameEn, imageAltZh: nameZh, detailImages,
    detailHtmlEn: detailHtml('detailHtmlEn', nameEn), detailHtmlZh: detailHtml('detailHtmlZh', nameZh),
    keywords: uniqueStrings(Array.isArray(input.keywords) ? input.keywords : String(input.keywords || '').split(','), 30, 100),
    specifications, trade, foodInfo
  };
}

function normalizeBanners(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 8) throw new HttpError(400, '首页至少保留 1 张横幅，最多 8 张。');
  return value.map((item, index) => ({
    id: cleanText(item.id, 60) || `banner-${index + 1}`,
    image: mustAssetPath(item.image),
    labelEn: cleanText(item.labelEn, 120) || `Featured banner ${index + 1}`,
    labelZh: cleanText(item.labelZh, 120) || `首页横幅 ${index + 1}`,
    altEn: cleanText(item.altEn, 240) || cleanText(item.labelEn, 120),
    altZh: cleanText(item.altZh, 240) || cleanText(item.labelZh, 120)
  }));
}

function normalizePhotography(value) {
  if (!Array.isArray(value) || value.length > 40) throw new HttpError(400, '摄影图片最多可保存 40 张。');
  return value.map((item, index) => ({
    id: cleanText(item.id, 60) || `photo-${index + 1}`,
    image: mustAssetPath(item.image),
    titleEn: cleanText(item.titleEn, 140), titleZh: cleanText(item.titleZh, 140),
    altEn: cleanText(item.altEn, 240), altZh: cleanText(item.altZh, 240)
  }));
}

function normalizeNews(value) {
  if (!Array.isArray(value) || value.length > 120) throw new HttpError(400, '新闻最多可保存 120 篇。');
  const seen = new Set();
  return value.map((item) => {
    const id = cleanText(item.id, 60) || crypto.randomUUID();
    const titleEn = cleanText(item.titleEn, 180);
    const titleZh = cleanText(item.titleZh, 180);
    if (!titleEn) throw new HttpError(400, '每篇新闻都需要填写英文标题。');
    let slug = slugify(item.slug || titleEn);
    if (seen.has(slug)) slug = `${slug}-${id.slice(-6)}`;
    seen.add(slug);
    return {
      id, slug, titleEn, titleZh,
      summaryEn: cleanText(item.summaryEn, 500), summaryZh: cleanText(item.summaryZh, 500),
      bodyEn: cleanText(item.bodyEn, 12000), bodyZh: cleanText(item.bodyZh, 12000),
      image: item.image ? mustAssetPath(item.image) : '',
      publishedAt: cleanText(item.publishedAt, 30) || new Date().toISOString().slice(0, 10),
      published: item.published !== false
    };
  });
}

function imageMime(bytes) {
  if (bytes.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => bytes[index] === byte)) return ['image/png', 'png'];
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return ['image/jpeg', 'jpg'];
  if (bytes.length >= 12 && String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF'
    && String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP') return ['image/webp', 'webp'];
  return null;
}

function decodeBase64(value) {
  const binary = atob(value.replace(/\s/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

async function handleUpload(request, env) {
  const payload = await readJson(request, MAX_UPLOAD_REQUEST_BYTES);
  const base64 = String(payload.data || '').replace(/^data:image\/(?:png|jpeg|webp);base64,/i, '');
  if (!base64 || base64.length > Math.ceil(MAX_UPLOAD_BYTES / 3) * 4 + 16) throw new HttpError(413, '图片不能超过 7 MB。');
  let bytes;
  try { bytes = decodeBase64(base64); }
  catch { throw new HttpError(400, '图片数据格式无效。'); }
  if (bytes.byteLength > MAX_UPLOAD_BYTES) throw new HttpError(413, '图片不能超过 7 MB。');
  const detected = imageMime(bytes);
  if (!detected) throw new HttpError(415, '仅支持 PNG、JPG 和 WebP 图片。');
  const purpose = ['products', 'banners', 'photography', 'news'].includes(payload.purpose) ? payload.purpose : 'products';
  const filename = `${crypto.randomUUID()}.${detected[1]}`;
  const key = `uploads/${purpose}/${filename}`;
  const storedBytes = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  await env.UPLOADS.put(key, storedBytes);
  return json(201, { image: `/assets/${key}`, mimeType: detected[0] });
}

async function serveUpload(request, env, pathname) {
  if (!['GET', 'HEAD'].includes(request.method)) return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
  const match = pathname.match(/^\/assets\/uploads\/(products|banners|photography|news)\/([A-Za-z0-9_-]+\.(?:png|jpg|webp))$/i);
  if (!match) return new Response('Not Found', { status: 404 });
  const bytes = await env.UPLOADS.get(`uploads/${match[1]}/${match[2]}`, { type: 'arrayBuffer', cacheTtl: 30 });
  if (!bytes) return new Response('Not Found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  const extension = match[2].slice(match[2].lastIndexOf('.') + 1).toLowerCase();
  const contentType = extension === 'png' ? 'image/png' : extension === 'jpg' ? 'image/jpeg' : 'image/webp';
  const etag = `"${match[2]}"`;
  const headers = new Headers({
    'Content-Type': contentType,
    'Cache-Control': 'public, max-age=31536000, immutable',
    'X-Content-Type-Options': 'nosniff',
    'Content-Length': String(bytes.byteLength),
    'ETag': etag
  });
  if (request.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers });
  return new Response(request.method === 'HEAD' ? null : bytes, { status: 200, headers });
}

function safeInquiry(payload) {
  const channel = payload.channel === 'email' ? 'email' : 'whatsapp';
  return {
    id: crypto.randomUUID(), createdAt: new Date().toISOString(), status: 'new',
    locale: cleanText(payload.locale, 12), page: cleanText(payload.page, 500),
    name: cleanText(payload.name, 100), company: cleanText(payload.company, 140),
    contact: cleanText(payload.contact, 180), product: cleanText(payload.product, 180),
    quantity: cleanText(payload.quantity, 100), market: cleanText(payload.market, 120),
    message: cleanText(payload.message, 1200), channel
  };
}

async function sendInquiryNotification(env, inquiry) {
  const labels = [
    ['姓名', inquiry.name],
    ['公司', inquiry.company],
    ['联系方式', inquiry.contact],
    ['产品', inquiry.product],
    ['数量', inquiry.quantity],
    ['目标市场', inquiry.market],
    ['联系渠道', inquiry.channel],
    ['提交时间', inquiry.createdAt],
    ['页面', inquiry.page]
  ].filter(([, value]) => value);
  const subjectProduct = inquiry.product.replace(/[\r\n\t]+/g, ' ').slice(0, 100);
  const subject = `网站新询盘：${subjectProduct}`;
  const text = [
    '网站收到一条新询盘：',
    ...labels.map(([label, value]) => `${label}：${value}`),
    `留言：${inquiry.message || '（未填写）'}`,
    `询盘编号：${inquiry.id}`
  ].join('\n');
  const rows = labels.map(([label, value]) => `<tr><th align="left" style="padding:6px 12px 6px 0">${escapeHtml(label)}</th><td style="padding:6px 0">${escapeHtml(value)}</td></tr>`).join('');
  const messageHtml = escapeHtml(inquiry.message || '（未填写）').replace(/\r?\n/g, '<br>');
  const html = `<div style="font-family:Arial,sans-serif;color:#202124"><h2>网站收到一条新询盘</h2><table>${rows}</table><h3>留言</h3><p>${messageHtml}</p><p style="color:#666">询盘编号：${escapeHtml(inquiry.id)}</p></div>`;
  const replyTo = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(inquiry.contact)
    ? inquiry.contact : undefined;

  try {
    const result = await env.EMAIL.send({
      to: 'sale1@runledo.com',
      from: { email: 'leads@sushiingredients.com', name: '润乐多食品网站' },
      ...(replyTo ? { replyTo } : {}),
      subject,
      text,
      html
    });
    console.log(JSON.stringify({ event: 'inquiry_notification_sent', inquiryId: inquiry.id, messageId: result.messageId }));
  } catch (error) {
    console.error(JSON.stringify({
      event: 'inquiry_notification_failed',
      inquiryId: inquiry.id,
      code: error?.code || 'unknown'
    }));
  }
}

async function handleInquiry(request, env, ctx) {
  if (!sameOrigin(request)) throw new HttpError(403, '请求来源无效。');
  const key = await requestRateKey(request, 'inquiry');
  if (!await takeRateLimit(env, key, 5, 15 * 60 * 1000)) throw new HttpError(429, '提交次数过多，请稍后再试。');
  const body = await readJson(request, 32 * 1024);
  if (cleanText(body.website, 300)) return json(202, { ok: true });
  const inquiry = safeInquiry(body);
  if (!inquiry.contact || !inquiry.product) throw new HttpError(400, '请填写联系方式和关注的产品。');
  const validEmail = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(inquiry.contact);
  const validPhone = /^\+?[0-9][0-9(). -]{5,}[0-9]$/.test(inquiry.contact);
  if (!validEmail && !validPhone) {
    const messages = {
      'zh-CN': '请输入有效的工作邮箱或 WhatsApp 号码。',
      en: 'Enter a valid work email or WhatsApp number.',
      ru: 'Укажите действующий рабочий адрес электронной почты или номер WhatsApp.',
      ar: 'أدخل بريداً إلكترونياً للعمل أو رقم WhatsApp صالحاً.',
      es: 'Introduzca un correo de trabajo o número WhatsApp válido.',
      fr: 'Saisissez une adresse e-mail professionnelle ou un numéro WhatsApp valide.',
      de: 'Geben Sie eine gültige geschäftliche E-Mail-Adresse oder WhatsApp-Nummer ein.'
    };
    throw new HttpError(400, messages[inquiry.locale] || messages.en);
  }
  await ensureSchema(env.CMS_DB);
  await env.CMS_DB.prepare('INSERT INTO inquiries(id, created_at, status, payload) VALUES(?, ?, ?, ?)')
    .bind(inquiry.id, inquiry.createdAt, inquiry.status, JSON.stringify(inquiry)).run();
  await env.CMS_DB.prepare(`DELETE FROM inquiries WHERE id NOT IN
    (SELECT id FROM inquiries ORDER BY created_at DESC LIMIT 3000)`).run();
  ctx.waitUntil(sendInquiryNotification(env, inquiry));
  return json(201, { ok: true, id: inquiry.id });
}

async function handleAdminApi(request, env, url, ctx) {
  const pathname = url.pathname;
  if (pathname === '/api/internal/build-cms' && request.method === 'GET') {
    const supplied = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') || '';
    if (!env.CMS_EXPORT_SECRET || !await constantTimeEqual(supplied, env.CMS_EXPORT_SECRET)) throw new HttpError(403, 'Forbidden');
    const cms = await loadCms(env);
    return json(200, { cms: { ...cms, inquiries: [] } });
  }

  if (pathname === '/api/admin/session' && request.method === 'GET') {
    const session = await activeSession(request, env);
    return json(200, {
      configured: Boolean(env.ADMIN_PASSWORD && env.SESSION_SECRET),
      authenticated: Boolean(session),
      csrfToken: session?.csrf || ''
    });
  }

  if (pathname === '/api/admin/login' && request.method === 'POST') {
    if (!sameOrigin(request)) throw new HttpError(403, '登录请求来源无效。');
    if (!env.ADMIN_PASSWORD || !env.SESSION_SECRET) throw new HttpError(503, '请先在 Cloudflare Worker Secrets 中设置 ADMIN_PASSWORD 和 SESSION_SECRET。');
    const key = await requestRateKey(request, 'login');
    if (!await takeRateLimit(env, key, 8, 15 * 60 * 1000)) throw new HttpError(429, '尝试次数过多，请稍后再试。');
    const body = await readJson(request, 16 * 1024);
    const expectedUsername = env.ADMIN_USERNAME || 'admin';
    const usernameOk = await constantTimeEqual(body.username || '', expectedUsername);
    const passwordOk = await constantTimeEqual(body.password || '', env.ADMIN_PASSWORD);
    if (!usernameOk || !passwordOk) throw new HttpError(401, '账号或密码不正确。');
    const session = await createSession(env.SESSION_SECRET, expectedUsername);
    return json(200, { ok: true, csrfToken: session.csrf }, {
      'Set-Cookie': cookieHeader(session.token, request)
    });
  }

  if (pathname === '/api/admin/logout' && request.method === 'POST') {
    await requireSession(request, env);
    return json(200, { ok: true }, { 'Set-Cookie': cookieHeader('', request, 0) });
  }

  if (pathname === '/api/inquiries' && request.method === 'POST') return handleInquiry(request, env, ctx);

  await requireSession(request, env);

  if (pathname === '/api/admin/data' && request.method === 'GET') {
    const cms = await loadCms(env);
    const [products, inquiryCount] = await Promise.all([
      allProducts(request, env),
      env.CMS_DB.prepare('SELECT COUNT(*) AS total FROM inquiries').first()
    ]);
    return json(200, {
      site: { ...siteDefaults, ...cms.site }, banners: cms.banners,
      photography: cms.photography, news: cms.news,
      counts: { products: products.length, news: cms.news.filter((item) => item.published).length, inquiries: Number(inquiryCount?.total || 0) }
    });
  }

  if (pathname === '/api/admin/products' && request.method === 'GET') {
    const all = await allProducts(request, env);
    const query = cleanText(url.searchParams.get('q'), 160).toLocaleLowerCase();
    const filtered = query ? all.filter((item) => `${item.id} ${item.nameEn} ${item.nameZh} ${item.categoryEn} ${item.categoryZh}`.toLocaleLowerCase().includes(query)) : all;
    const offset = Math.max(0, Number(url.searchParams.get('offset')) || 0);
    const limit = Math.min(50, Math.max(1, Number(url.searchParams.get('limit')) || 20));
    return json(200, { total: filtered.length, offset, limit, items: filtered.slice(offset, offset + limit) });
  }

  if (pathname === '/api/admin/products' && request.method === 'POST') {
    const body = await readJson(request);
    const product = normalizeProductFields(body);
    const id = `manual-${crypto.randomUUID().replaceAll('-', '').slice(0, 16)}`;
    const created = { id, slug: `${slugify(product.nameEn)}-${id.slice(-6)}`, source: 'manual', indexable: true, ...product };
    const saved = await saveAndPublish(env, (cms) => { cms.manualProducts.push(created); return created; });
    return json(201, {
      ok: true, product: productForAdmin({ ...created, published: true }),
      publishScheduled: saved.publishScheduled
    });
  }

  const productMatch = pathname.match(/^\/api\/admin\/products\/([^/]+)$/);
  if (productMatch && request.method === 'PUT') {
    const id = decodeURIComponent(productMatch[1]);
    const body = await readJson(request);
    const existing = (await allProducts(request, env)).find((item) => item.id === id);
    if (!existing) throw new HttpError(404, '找不到这款产品。');
    const updated = normalizeProductFields(body, existing);
    const active = body.active !== false;
    const saved = await saveAndPublish(env, (cms) => {
      const manualIndex = cms.manualProducts.findIndex((item) => String(item.id) === id);
      if (manualIndex >= 0) cms.manualProducts[manualIndex] = { ...cms.manualProducts[manualIndex], ...updated };
      else cms.productOverrides[id] = { ...(cms.productOverrides[id] || {}), ...updated };
      cms.hiddenProductIds = active ? cms.hiddenProductIds.filter((hidden) => String(hidden) !== id)
        : [...new Set([...cms.hiddenProductIds, id])];
      return true;
    });
    return json(200, { ok: true, id, active, publishScheduled: saved.publishScheduled });
  }

  if (productMatch && request.method === 'DELETE') {
    const id = decodeURIComponent(productMatch[1]);
    const saved = await saveAndPublish(env, (cms) => {
      cms.hiddenProductIds = [...new Set([...cms.hiddenProductIds, id])];
      return true;
    });
    return json(200, { ok: true, active: false, publishScheduled: saved.publishScheduled });
  }

  if (pathname === '/api/admin/site' && request.method === 'PUT') {
    const body = await readJson(request, 64 * 1024);
    const fields = ['brandEn', 'brandZh', 'companyNameEn', 'companyNameZh', 'taglineEn', 'taglineZh', 'email', 'whatsappNumber', 'whatsappDisplay'];
    const updates = Object.fromEntries(fields.filter((field) => body[field] !== undefined)
      .map((field) => [field, cleanText(body[field], field.toLowerCase().includes('tagline') ? 180 : 220)]));
    if (updates.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(updates.email)) throw new HttpError(400, '邮箱格式不正确。');
    if (updates.whatsappNumber && !/^\+?[0-9 ()-]{7,30}$/.test(updates.whatsappNumber)) throw new HttpError(400, 'WhatsApp 号码格式不正确。');
    const saved = await saveAndPublish(env, (cms) => { cms.site = { ...cms.site, ...updates }; return true; });
    return json(200, { ok: true, publishScheduled: saved.publishScheduled });
  }

  if (pathname === '/api/admin/banners' && request.method === 'PUT') {
    const body = await readJson(request, 256 * 1024);
    const banners = normalizeBanners(body.banners);
    const saved = await saveAndPublish(env, (cms) => { cms.banners = banners; return true; });
    return json(200, { ok: true, banners, publishScheduled: saved.publishScheduled });
  }

  if (pathname === '/api/admin/photography' && request.method === 'PUT') {
    const body = await readJson(request, 512 * 1024);
    const photography = normalizePhotography(body.photography);
    const saved = await saveAndPublish(env, (cms) => { cms.photography = photography; return true; });
    return json(200, { ok: true, photography, publishScheduled: saved.publishScheduled });
  }

  if (pathname === '/api/admin/news' && request.method === 'PUT') {
    const body = await readJson(request, 1024 * 1024);
    const news = normalizeNews(body.news);
    const saved = await saveAndPublish(env, (cms) => { cms.news = news; return true; });
    return json(200, { ok: true, news, publishScheduled: saved.publishScheduled });
  }

  if (pathname === '/api/admin/inquiries' && request.method === 'GET') {
    await ensureSchema(env.CMS_DB);
    const rows = await env.CMS_DB.prepare('SELECT payload FROM inquiries ORDER BY created_at DESC LIMIT 3000').all();
    const count = await env.CMS_DB.prepare('SELECT COUNT(*) AS total FROM inquiries').first();
    return json(200, { total: Number(count?.total || 0), items: (rows.results || []).map((row) => JSON.parse(row.payload)) });
  }

  const inquiryMatch = pathname.match(/^\/api\/admin\/inquiries\/([^/]+)$/);
  if (inquiryMatch && request.method === 'PATCH') {
    const id = decodeURIComponent(inquiryMatch[1]);
    const body = await readJson(request, 16 * 1024);
    const status = ['new', 'read', 'replied'].includes(body.status) ? body.status : '';
    if (!status) throw new HttpError(400, '询盘状态无效。');
    const result = await env.CMS_DB.prepare("UPDATE inquiries SET status = ?, payload = json_set(payload, '$.status', ?) WHERE id = ?")
      .bind(status, status, id).run();
    if (!result.meta?.changes) throw new HttpError(404, '找不到这条询盘。');
    return json(200, { ok: true, status });
  }

  if (pathname === '/api/admin/upload' && request.method === 'POST') return handleUpload(request, env);
  throw new HttpError(404, '没有找到对应的后台接口。');
}

async function handleApi(request, env, url, ctx) {
  try {
    if (url.pathname.startsWith('/api/admin/') || url.pathname === '/api/inquiries' || url.pathname === '/api/internal/build-cms') {
      await ensureSchema(env.CMS_DB);
      return await handleAdminApi(request, env, url, ctx);
    }
    return json(404, { error: '没有找到对应的后台接口。' });
  } catch (error) {
    if (error instanceof HttpError) return json(error.status, { error: error.message });
    console.error('Cloudflare backend request failed', { path: url.pathname, message: error?.message || 'unknown error' });
    return json(500, { error: '服务器暂时无法处理请求，请稍后重试。' });
  }
}

async function serve(request, env, ctx) {
  const url = new URL(request.url);
  if (url.hostname.toLowerCase() === 'www.sushiingredients.com') {
    url.hostname = 'sushiingredients.com';
    return Response.redirect(url, 301);
  }
  if (url.pathname.startsWith('/api/')) return handleApi(request, env, url, ctx);
  if (url.pathname.startsWith('/assets/uploads/')) {
    try { return await serveUpload(request, env, url.pathname); }
    catch (error) {
      console.error('Cloudflare media request failed', { message: error?.message || 'unknown error' });
      return new Response('Service Unavailable', { status: 503, headers: { 'Cache-Control': 'no-store' } });
    }
  }
  if (url.pathname.startsWith('/_internal/')) return new Response('Not Found', { status: 404 });
  return env.ASSETS.fetch(request);
}

export default { fetch: serve };
