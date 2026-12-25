import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash, randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { execFile as execFileCallback } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { mergeProductCatalog, readCms, writeCms } from './cms-store.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const uploadRoot = path.join(root, 'src/assets/uploads');
const execFile = promisify(execFileCallback);
const scrypt = promisify(scryptCallback);
const sessions = new Map();
const loginAttempts = new Map();
const inquiryAttempts = new Map();
const MAX_BODY_BYTES = 12 * 1024 * 1024;
const SESSION_MS = 8 * 60 * 60 * 1000;

function loadDotEnv() {
  try {
    const contents = readFileSync(path.join(root, '.env'), 'utf8');
    for (const line of contents.split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (!match || Object.hasOwn(process.env, match[1])) continue;
      const raw = match[2].trim();
      process.env[match[1]] = raw.replace(/^(?:"([\s\S]*)"|'([\s\S]*)')$/, (_, doubleQuoted, singleQuoted) => doubleQuoted ?? singleQuoted ?? raw);
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}
loadDotEnv();

const adminUsername = process.env.ADMIN_USERNAME || 'admin';
const adminPassword = process.env.ADMIN_PASSWORD || '';
const passwordSalt = randomBytes(16);
const passwordDigest = adminPassword ? await scrypt(adminPassword, passwordSalt, 64) : null;

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const json = (response, status, value, extraHeaders = {}) => {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    ...extraHeaders
  });
  response.end(JSON.stringify(value));
};

function readJson(request, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const declared = Number(request.headers['content-length'] || 0);
    if (declared > maxBytes) return reject(new HttpError(413, '提交内容过大。'));
    const chunks = [];
    let size = 0;
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new HttpError(413, '提交内容过大。'));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
      catch { reject(new HttpError(400, '请求数据格式错误。')); }
    });
    request.on('error', reject);
  });
}

function getCookies(request) {
  return Object.fromEntries(String(request.headers.cookie || '').split(';').map((item) => {
    const index = item.indexOf('=');
    return index < 0 ? ['', ''] : [item.slice(0, index).trim(), decodeURIComponent(item.slice(index + 1).trim())];
  }).filter(([key]) => key));
}

const cookieName = 'runledo_admin_session';
const cookieOptions = `Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_MS / 1000}${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`;
const newSession = () => ({ id: randomBytes(32).toString('base64url'), csrf: randomBytes(24).toString('base64url'), expiresAt: Date.now() + SESSION_MS });

function activeSession(request) {
  const id = getCookies(request)[cookieName];
  if (!id) return null;
  const session = sessions.get(id);
  if (!session || session.expiresAt < Date.now()) {
    sessions.delete(id);
    return null;
  }
  session.expiresAt = Date.now() + SESSION_MS;
  return session;
}

function requireSession(request) {
  const session = activeSession(request);
  if (!session) throw new HttpError(401, '登录状态已失效，请重新登录。');
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method) && request.headers['x-csrf-token'] !== session.csrf) {
    throw new HttpError(403, '页面已过期，请刷新后重试。');
  }
  return session;
}

function rateLimit(map, key, limit, intervalMs) {
  const now = Date.now();
  const current = map.get(key) || { count: 0, until: now + intervalMs };
  if (current.until <= now) { current.count = 0; current.until = now + intervalMs; }
  current.count += 1;
  map.set(key, current);
  for (const [entry, value] of map) if (value.until < now) map.delete(entry);
  return current.count <= limit;
}

async function verifyPassword(candidate) {
  if (!passwordDigest || typeof candidate !== 'string') return false;
  const inputDigest = await scrypt(candidate, passwordSalt, 64);
  return timingSafeEqual(passwordDigest, inputDigest);
}

function sameOrigin(request) {
  const origin = request.headers.origin;
  if (!origin) return true;
  try { return new URL(origin).host === request.headers.host; }
  catch { return false; }
}

let mutationQueue = Promise.resolve();
function serializeMutation(operation) {
  const result = mutationQueue.then(operation);
  mutationQueue = result.catch(() => undefined);
  return result;
}

async function rebuildSite() {
  await execFile(process.execPath, [path.join(root, 'scripts/build.mjs')], { cwd: root, env: process.env, maxBuffer: 5 * 1024 * 1024 });
}

async function saveAndBuild(change) {
  return serializeMutation(async () => {
    const before = await readCms();
    const after = structuredClone(before);
    const result = change(after);
    await writeCms(after);
    try { await rebuildSite(); }
    catch (error) {
      await writeCms(before);
      await rebuildSite().catch(() => undefined);
      throw new HttpError(500, `内容没有发布成功，请检查字段后重试。${error.message.slice(0, 260)}`);
    }
    return result;
  });
}

const cleanText = (value, maximum = 500) => String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, maximum);
const slugify = (value) => cleanText(value, 180).normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 96) || 'item';
const uniqueStrings = (value, maximum = 16, itemMaximum = 240) => [...new Set((Array.isArray(value) ? value : []).map((item) => cleanText(item, itemMaximum)).filter(Boolean))].slice(0, maximum);
const isAssetPath = (value) => typeof value === 'string' && /^\/assets\/(?:uploads|products|images)\/[A-Za-z0-9_./-]+$/.test(value) && !value.includes('..');
const mustAssetPath = (value, fallback = '') => {
  const candidate = cleanText(value, 500);
  if (isAssetPath(candidate)) return candidate;
  if (fallback && isAssetPath(fallback)) return fallback;
  throw new HttpError(400, '请先上传图片，或选择网站已有图片。');
};
const escapeHtml = (value = '') => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const escapeRegex = (value = '') => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function normalizeSpecifications(value) {
  if (Array.isArray(value)) return value.slice(0, 80).map((item) => ({ label: cleanText(item.label, 100), value: cleanText(item.value, 500) })).filter((item) => item.label && item.value);
  return String(value || '').split(/\r?\n/).map((line) => {
    const [label, ...rest] = line.split('\t');
    return { label: cleanText(label, 100), value: cleanText(rest.join('\t'), 500) };
  }).filter((item) => item.label && item.value).slice(0, 80);
}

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
  const metaDescriptionEn = cleanText(input.metaDescriptionEn ?? existing.metaDescriptionEn, 300) || cleanText(`${descriptionEn || shortEn || `${categoryEn} product from Runledo Foods.`} Contact us for product details and wholesale enquiries.`, 158);
  const metaDescriptionZh = cleanText(input.metaDescriptionZh ?? existing.metaDescriptionZh, 300) || cleanText(`${descriptionZh || shortZh || `润乐多${categoryZh}产品。`} 查看商品图片与规格，联系润乐多咨询合作。`, 158);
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

function productForAdmin(product) {
  return {
    id: String(product.id), slug: product.slug, active: product.published !== false,
    ...product,
    detailImages: Array.isArray(product.detailImages) ? product.detailImages : [...String(product.detailHtmlEn || '').matchAll(/<img[^>]+src="(\/assets\/[^\"]+)"/g)].map((match) => match[1]),
    specifications: product.specifications || [],
    images: product.images || [product.image]
  };
}

async function allProducts({ includeHidden = true } = {}) {
  const sourceProducts = JSON.parse(await readFile(path.join(root, 'src/data/products.json'), 'utf8'));
  return mergeProductCatalog(sourceProducts, await readCms(), { includeHidden }).map(productForAdmin);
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
    const id = cleanText(item.id, 60) || randomUUID();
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

function mimeFromImage(buffer) {
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return ['image/png', 'png'];
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return ['image/jpeg', 'jpg'];
  if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return ['image/webp', 'webp'];
  return null;
}

async function handleUpload(request, response) {
  const payload = await readJson(request, 12 * 1024 * 1024);
  const base64 = String(payload.data || '').replace(/^data:image\/(?:png|jpeg|webp);base64,/i, '');
  if (!base64 || base64.length > 10 * 1024 * 1024) throw new HttpError(413, '图片不能超过 7 MB。');
  const buffer = Buffer.from(base64, 'base64');
  if (buffer.length > 7 * 1024 * 1024) throw new HttpError(413, '图片不能超过 7 MB。');
  const detected = mimeFromImage(buffer);
  if (!detected) throw new HttpError(415, '仅支持 PNG、JPG 和 WebP 图片。');
  const purpose = ['products', 'banners', 'photography', 'news'].includes(payload.purpose) ? payload.purpose : 'products';
  const filename = `${randomUUID()}.${detected[1]}`;
  const directory = path.join(uploadRoot, purpose);
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, filename), buffer, { flag: 'wx', mode: 0o644 });
  json(response, 201, { image: `/assets/uploads/${purpose}/${filename}`, mimeType: detected[0] });
}

function safeInquiry(payload, request) {
  const channel = payload.channel === 'email' ? 'email' : 'whatsapp';
  return {
    id: randomUUID(), createdAt: new Date().toISOString(), status: 'new',
    locale: cleanText(payload.locale, 12),
    page: cleanText(payload.page, 500),
    name: cleanText(payload.name, 100), company: cleanText(payload.company, 140),
    contact: cleanText(payload.contact, 180), product: cleanText(payload.product, 180),
    quantity: cleanText(payload.quantity, 100), market: cleanText(payload.market, 120),
    message: cleanText(payload.message, 1200), channel
  };
}

async function handleApi(request, response, url) {
  const pathname = url.pathname;
  if (pathname === '/api/admin/session' && request.method === 'GET') {
    const session = activeSession(request);
    return json(response, 200, { configured: Boolean(passwordDigest), authenticated: Boolean(session), csrfToken: session?.csrf || '' });
  }
  if (pathname === '/api/admin/login' && request.method === 'POST') {
    if (!sameOrigin(request)) throw new HttpError(403, '登录请求来源无效。');
    if (!passwordDigest) throw new HttpError(503, '请先在 .env 中设置 ADMIN_PASSWORD，再启动后台。');
    const key = createHash('sha256').update(request.socket.remoteAddress || 'unknown').digest('hex');
    if (!rateLimit(loginAttempts, key, 8, 15 * 60 * 1000)) throw new HttpError(429, '尝试次数过多，请稍后再试。');
    const body = await readJson(request, 16 * 1024);
    const usernameOk = typeof body.username === 'string' && body.username === adminUsername;
    const passwordOk = await verifyPassword(body.password);
    if (!usernameOk || !passwordOk) throw new HttpError(401, '账号或密码不正确。');
    const session = newSession();
    sessions.set(session.id, session);
    loginAttempts.delete(key);
    return json(response, 200, { ok: true, csrfToken: session.csrf }, { 'Set-Cookie': `${cookieName}=${encodeURIComponent(session.id)}; ${cookieOptions}` });
  }
  if (pathname === '/api/admin/logout' && request.method === 'POST') {
    const session = requireSession(request);
    sessions.delete(session.id);
    return json(response, 200, { ok: true }, { 'Set-Cookie': `${cookieName}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${process.env.NODE_ENV === 'production' ? '; Secure' : ''}` });
  }
  if (pathname === '/api/inquiries' && request.method === 'POST') {
    if (!sameOrigin(request)) throw new HttpError(403, '请求来源无效。');
    const ip = createHash('sha256').update(request.socket.remoteAddress || 'unknown').digest('hex');
    if (!rateLimit(inquiryAttempts, ip, 5, 15 * 60 * 1000)) throw new HttpError(429, '提交次数过多，请稍后再试。');
    const body = await readJson(request, 32 * 1024);
    if (cleanText(body.website, 300)) return json(response, 202, { ok: true });
    const inquiry = safeInquiry(body, request);
    if (!inquiry.contact || !inquiry.product) throw new HttpError(400, '请填写联系方式和关注的产品。');
    const validEmail = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(inquiry.contact);
    const validPhone = /^\+?[0-9][0-9(). -]{5,}[0-9]$/.test(inquiry.contact);
    if (!validEmail && !validPhone) {
      const messages = {
        'zh-CN': '请输入有效的工作邮箱或 WhatsApp 号码。',
        en: 'Enter a valid work email or WhatsApp number.',
        ru: 'Укажите действующий рабочий адрес электронной почты или номер WhatsApp.',
        ar: 'أدخل بريداً إلكترونياً للعمل أو رقم WhatsApp صالحاً.',
        es: 'Introduzca un correo de trabajo o número de WhatsApp válido.',
        fr: 'Saisissez une adresse e-mail professionnelle ou un numéro WhatsApp valide.',
        de: 'Geben Sie eine gültige geschäftliche E-Mail-Adresse oder WhatsApp-Nummer ein.'
      };
      throw new HttpError(400, messages[inquiry.locale] || messages.en);
    }
    await serializeMutation(async () => {
      const cms = await readCms();
      cms.inquiries.unshift(inquiry);
      cms.inquiries = cms.inquiries.slice(0, 3000);
      await writeCms(cms);
    });
    return json(response, 201, { ok: true, id: inquiry.id });
  }

  requireSession(request);

  if (pathname === '/api/admin/data' && request.method === 'GET') {
    const cms = await readCms();
    const site = JSON.parse(await readFile(path.join(root, 'src/data/site.json'), 'utf8'));
    return json(response, 200, {
      site: { ...site, ...cms.site }, banners: cms.banners, photography: cms.photography, news: cms.news,
      counts: { products: (await allProducts()).length, news: cms.news.filter((item) => item.published).length, inquiries: cms.inquiries.length }
    });
  }

  if (pathname === '/api/admin/products' && request.method === 'GET') {
    const all = await allProducts();
    const query = cleanText(url.searchParams.get('q'), 160).toLocaleLowerCase();
    const filtered = query ? all.filter((item) => `${item.id} ${item.nameEn} ${item.nameZh} ${item.categoryEn} ${item.categoryZh}`.toLocaleLowerCase().includes(query)) : all;
    const offset = Math.max(0, Number(url.searchParams.get('offset')) || 0);
    const limit = Math.min(50, Math.max(1, Number(url.searchParams.get('limit')) || 20));
    return json(response, 200, { total: filtered.length, offset, limit, items: filtered.slice(offset, offset + limit) });
  }

  if (pathname === '/api/admin/products' && request.method === 'POST') {
    const body = await readJson(request);
    const product = normalizeProductFields(body);
    const id = `manual-${randomBytes(8).toString('hex')}`;
    const base = slugify(product.nameEn);
    const created = { id, slug: `${base}-${id.slice(-6)}`, source: 'manual', indexable: true, ...product };
    await saveAndBuild((cms) => { cms.manualProducts.push(created); return created; });
    return json(response, 201, { ok: true, product: productForAdmin({ ...created, published: true }) });
  }

  const productMatch = pathname.match(/^\/api\/admin\/products\/([^/]+)$/);
  if (productMatch && request.method === 'PUT') {
    const id = decodeURIComponent(productMatch[1]);
    const body = await readJson(request);
    const existingList = await allProducts();
    const existing = existingList.find((item) => item.id === id);
    if (!existing) throw new HttpError(404, '找不到这款产品。');
    const updated = normalizeProductFields(body, existing);
    const active = body.active !== false;
    await saveAndBuild((cms) => {
      const manualIndex = cms.manualProducts.findIndex((item) => String(item.id) === id);
      if (manualIndex >= 0) cms.manualProducts[manualIndex] = { ...cms.manualProducts[manualIndex], ...updated };
      else cms.productOverrides[id] = { ...(cms.productOverrides[id] || {}), ...updated };
      cms.hiddenProductIds = active ? cms.hiddenProductIds.filter((hidden) => String(hidden) !== id) : [...new Set([...cms.hiddenProductIds, id])];
      return { id, active };
    });
    return json(response, 200, { ok: true, id, active });
  }
  if (productMatch && request.method === 'DELETE') {
    const id = decodeURIComponent(productMatch[1]);
    await saveAndBuild((cms) => {
      cms.hiddenProductIds = [...new Set([...cms.hiddenProductIds, id])];
      return { id, active: false };
    });
    return json(response, 200, { ok: true, active: false });
  }

  if (pathname === '/api/admin/site' && request.method === 'PUT') {
    const body = await readJson(request, 64 * 1024);
    const fields = ['brandEn', 'brandZh', 'companyNameEn', 'companyNameZh', 'taglineEn', 'taglineZh', 'email', 'whatsappNumber', 'whatsappDisplay'];
    const updates = Object.fromEntries(fields.filter((field) => body[field] !== undefined).map((field) => [field, cleanText(body[field], field.toLowerCase().includes('tagline') ? 180 : 220)]));
    if (updates.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(updates.email)) throw new HttpError(400, '邮箱格式不正确。');
    if (updates.whatsappNumber && !/^\+?[0-9 ()-]{7,30}$/.test(updates.whatsappNumber)) throw new HttpError(400, 'WhatsApp 号码格式不正确。');
    await saveAndBuild((cms) => { cms.site = { ...cms.site, ...updates }; return true; });
    return json(response, 200, { ok: true });
  }

  if (pathname === '/api/admin/banners' && request.method === 'PUT') {
    const body = await readJson(request, 256 * 1024);
    const banners = normalizeBanners(body.banners);
    await saveAndBuild((cms) => { cms.banners = banners; return true; });
    return json(response, 200, { ok: true, banners });
  }

  if (pathname === '/api/admin/photography' && request.method === 'PUT') {
    const body = await readJson(request, 512 * 1024);
    const photography = normalizePhotography(body.photography);
    await saveAndBuild((cms) => { cms.photography = photography; return true; });
    return json(response, 200, { ok: true, photography });
  }

  if (pathname === '/api/admin/news' && request.method === 'PUT') {
    const body = await readJson(request, 1024 * 1024);
    const news = normalizeNews(body.news);
    await saveAndBuild((cms) => { cms.news = news; return true; });
    return json(response, 200, { ok: true, news });
  }

  if (pathname === '/api/admin/inquiries' && request.method === 'GET') {
    const cms = await readCms();
    const items = [...cms.inquiries].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    return json(response, 200, { total: items.length, items });
  }
  const inquiryMatch = pathname.match(/^\/api\/admin\/inquiries\/([^/]+)$/);
  if (inquiryMatch && request.method === 'PATCH') {
    const id = decodeURIComponent(inquiryMatch[1]);
    const body = await readJson(request, 16 * 1024);
    const status = ['new', 'read', 'replied'].includes(body.status) ? body.status : '';
    if (!status) throw new HttpError(400, '询盘状态无效。');
    await serializeMutation(async () => {
      const cms = await readCms();
      const inquiry = cms.inquiries.find((item) => item.id === id);
      if (!inquiry) throw new HttpError(404, '找不到这条询盘。');
      inquiry.status = status;
      await writeCms(cms);
    });
    return json(response, 200, { ok: true, status });
  }

  if (pathname === '/api/admin/upload' && request.method === 'POST') return handleUpload(request, response);
  throw new HttpError(404, '没有找到对应的后台接口。');
}

const staticTypes = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.json': 'application/json; charset=utf-8', '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg'
};

try { await access(path.join(dist, 'index.html')); }
catch { await rebuildSite(); }

const port = Number(process.env.PORT || 4173);
const host = process.env.HOST || '127.0.0.1';

createServer(async (request, response) => {
  try {
    let url;
    try { url = new URL(request.url || '/', `http://${request.headers.host || `localhost:${port}`}`); }
    catch { throw new HttpError(400, '请求地址无效。'); }
    if (url.pathname.startsWith('/api/')) return await handleApi(request, response, url);

    let pathname;
    try { pathname = decodeURIComponent(url.pathname); }
    catch { throw new HttpError(400, '请求路径无效。'); }
    if (pathname === '/admin') pathname = '/admin/';
    if (pathname.endsWith('/')) pathname += 'index.html';
    const target = path.resolve(dist, `.${pathname}`);
    if (!target.startsWith(`${dist}${path.sep}`)) throw new HttpError(403, 'Forbidden');
    const data = await readFile(target);
    response.writeHead(200, {
      'Content-Type': staticTypes[path.extname(target)] || 'application/octet-stream',
      'Cache-Control': pathname.startsWith('/admin/') ? 'no-store' : 'no-cache',
      'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'strict-origin-when-cross-origin', 'Permissions-Policy': 'camera=(), microphone=(), geolocation=()'
    });
    response.end(data);
  } catch (error) {
    if (response.headersSent || response.destroyed) return;
    json(response, error instanceof HttpError ? error.status : 500, { error: error.message || '服务器暂时无法处理请求。' });
  }
}).listen(port, host, () => {
  console.log(`Runledo website and admin available at http://${host}:${port}`);
  if (!passwordDigest) console.log('Admin login is disabled until ADMIN_PASSWORD is set in .env.');
});
