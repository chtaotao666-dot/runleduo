const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const state = { csrf: '', site: {}, banners: [], photography: [], news: [], inquiries: [], products: [], productOffset: 0, productTotal: 0, productQuery: '', selectedProduct: '', selectedNews: '' };

function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

function setGlobalStatus(message, isError = false) {
  const node = $('[data-global-status]');
  node.textContent = message || '';
  node.classList.toggle('is-error', isError);
}

let toastTimer;
function toast(message) {
  const node = $('[data-toast]');
  node.textContent = message;
  node.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.remove('is-visible'), 2800);
}

function savedContentMessage(result, subject = '内容') {
  if (result?.publishScheduled) {
    return `${subject}已保存到 Cloudflare，网站页面正在重建，完成后自动发布。`;
  }
  return `${subject}已保存到 Cloudflare 后台；自动发布尚未配置，公开页面暂不会同步。`;
}

function setLoginView(message = '') {
  $('[data-app-view]').hidden = true;
  $('[data-login-view]').hidden = false;
  $('[data-login-error]').textContent = message;
}

function setAppView() {
  $('[data-login-view]').hidden = true;
  $('[data-app-view]').hidden = false;
}

async function request(url, options = {}) {
  const method = options.method || 'GET';
  const headers = new Headers(options.headers || {});
  let body = options.body;
  if (body !== undefined && !(body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
    body = JSON.stringify(body);
  }
  if (state.csrf && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) headers.set('X-CSRF-Token', state.csrf);
  const response = await fetch(url, { ...options, method, headers, body, credentials: 'same-origin' });
  let result = {};
  try { result = await response.json(); } catch { result = {}; }
  if (response.status === 401 && !url.endsWith('/session') && !url.endsWith('/login')) {
    state.csrf = '';
    setLoginView('登录状态已失效，请重新登录。');
  }
  if (!response.ok) throw new Error(result.error || `请求失败 (${response.status})`);
  return result;
}

async function refreshSession() {
  const session = await request('/api/admin/session');
  if (!session.configured) {
    setLoginView();
    $('[data-setup-notice]').hidden = false;
    return;
  }
  $('[data-setup-notice]').hidden = true;
  if (!session.authenticated) return setLoginView();
  state.csrf = session.csrfToken;
  setAppView();
  await loadDashboard();
}

async function loadDashboard() {
  try {
    setGlobalStatus('正在载入后台数据…');
    const data = await request('/api/admin/data');
    state.site = data.site || {};
    state.banners = data.banners || [];
    state.photography = data.photography || [];
    state.news = data.news || [];
    await Promise.all([loadProducts(true), loadInquiries()]);
    fillContactForm();
    renderBanners();
    renderPhotography();
    renderNewsList();
    renderNewsForm();
    setGlobalStatus('后台已就绪。内容保存到 Cloudflare；发布状态会在每次保存后显示。');
  } catch (error) { setGlobalStatus(error.message, true); }
}

function selectTab(name) {
  for (const button of $$('[data-tab]')) button.classList.toggle('is-active', button.dataset.tab === name);
  for (const panel of $$('[data-panel]')) panel.classList.toggle('is-visible', panel.dataset.panel === name);
  if (name === 'inquiries') loadInquiries().catch((error) => setGlobalStatus(error.message, true));
  if (name === 'products' && !state.products.length) loadProducts(true).catch((error) => setGlobalStatus(error.message, true));
}

function listText(value) { return Array.isArray(value) ? value.join('\n') : ''; }
function specText(value) { return Array.isArray(value) ? value.map((item) => `${item.label}\t${item.value}`).join('\n') : ''; }
function lines(value) { return String(value || '').split(/\r?\n/).map((item) => item.trim()).filter(Boolean); }

async function loadProducts(reset = false) {
  if (reset) state.productOffset = 0;
  state.productQuery = $('[data-product-search]').value.trim();
  const query = new URLSearchParams({ q: state.productQuery, offset: state.productOffset, limit: 20 });
  const data = await request(`/api/admin/products?${query}`);
  state.products = data.items || [];
  state.productTotal = data.total || 0;
  renderProductList();
  const page = Math.floor(state.productOffset / 20) + 1;
  $('[data-product-page]').textContent = `${page} / ${Math.max(1, Math.ceil(state.productTotal / 20))}`;
}

function renderProductList() {
  const list = $('[data-product-list]');
  list.replaceChildren();
  for (const product of state.products) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `product-row${product.id === state.selectedProduct ? ' is-selected' : ''}`;
    const image = document.createElement('img');
    image.src = product.image || '/assets/images/catalog-preview-01.svg';
    image.alt = '';
    image.loading = 'lazy';
    const copy = document.createElement('span');
    const title = document.createElement('strong');
    title.textContent = product.nameEn || product.nameZh || product.id;
    const meta = document.createElement('small');
    meta.textContent = `${product.categoryEn || ''} · ${product.active ? '已发布' : '已下架'}`;
    copy.append(title, meta);
    button.append(image, copy);
    button.addEventListener('click', () => openProduct(product));
    list.append(button);
  }
  if (!state.products.length) {
    const empty = document.createElement('p');
    empty.className = 'muted';
    empty.textContent = '没有找到产品。';
    list.append(empty);
  }
  $('[data-product-prev]').disabled = state.productOffset <= 0;
  $('[data-product-next]').disabled = state.productOffset + 20 >= state.productTotal;
}

function openProduct(product) {
  state.selectedProduct = product?.id || '';
  const form = $('[data-product-form]');
  form.reset();
  if (!product) {
    $('[data-product-form-title]').textContent = '新增产品';
    $('[data-product-status]').textContent = '新建商品';
    form.elements.id.value = '';
    form.elements.active.value = 'true';
    renderProductList();
    return;
  }
  $('[data-product-form-title]').textContent = product.nameEn || '编辑产品';
  const status = $('[data-product-status]');
  status.textContent = product.active ? '已发布' : '已下架';
  status.classList.toggle('is-published', product.active);
  const fields = ['id', 'nameEn', 'nameZh', 'categoryEn', 'categoryZh', 'shortEn', 'shortZh', 'descriptionEn', 'descriptionZh', 'image', 'minimumOrderQuantity', 'unit', 'netWeight', 'grossWeight', 'packaging', 'shelfLife', 'storage', 'origin', 'ingredients', 'certifications', 'seoTitleEn', 'seoTitleZh', 'metaDescriptionEn', 'metaDescriptionZh'];
  for (const name of fields) form.elements[name].value = name === 'id' ? product.id : (product[name] ?? '');
  form.elements.images.value = listText(product.images || []);
  form.elements.detailImages.value = listText(product.detailImages || []);
  form.elements.specifications.value = specText(product.specifications || []);
  form.elements.keywords.value = Array.isArray(product.keywords) ? product.keywords.join(', ') : '';
  form.elements.active.value = product.active ? 'true' : 'false';
  $('[data-product-save-status]').textContent = '';
  renderProductList();
}

function serializeProduct(form) {
  const data = Object.fromEntries(new FormData(form).entries());
  data.active = data.active === 'true';
  data.images = lines(data.images);
  data.detailImages = lines(data.detailImages);
  data.keywords = String(data.keywords || '').split(',').map((item) => item.trim()).filter(Boolean);
  data.specifications = String(data.specifications || '').split(/\r?\n/).map((line) => {
    const [label, ...rest] = line.split('\t');
    return { label: label.trim(), value: rest.join('\t').trim() };
  }).filter((item) => item.label && item.value);
  return data;
}

function base64FromBytes(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunk) binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk));
  return btoa(binary);
}

async function uploadFile(file, purpose) {
  if (!file) return '';
  if (file.size > 7 * 1024 * 1024) throw new Error('图片不能超过 7 MB。');
  const data = base64FromBytes(new Uint8Array(await file.arrayBuffer()));
  const result = await request('/api/admin/upload', { method: 'POST', body: { name: file.name, type: file.type, purpose, data } });
  return result.image;
}

function appendPaths(textarea, newPaths) {
  const current = lines(textarea.value);
  textarea.value = [...new Set([...current, ...newPaths])].join('\n');
}

async function handleFileInput(input) {
  const files = [...(input.files || [])];
  if (!files.length) return;
  try {
    input.disabled = true;
    const purpose = input.dataset.uploadOne || input.dataset.uploadMany || input.dataset.uploadCard || 'products';
    const uploaded = [];
    for (const file of files) uploaded.push(await uploadFile(file, purpose));
    const targetName = input.dataset.fill || 'image';
    const index = input.dataset.contentIndex;
    if (index !== undefined) {
      const card = input.closest('.content-card');
      const field = $(`[data-field="${targetName}"]`, card);
      if (field) field.value = targetName === 'image' ? uploaded[0] : [...lines(field.value), ...uploaded].join('\n');
      const preview = $('.content-preview', card);
      if (preview && targetName === 'image') preview.src = uploaded[0];
    } else if (input.form) {
      const field = input.form.elements[targetName];
      if (field) {
        if (input.dataset.uploadMany) appendPaths(field, uploaded);
        else field.value = uploaded[0];
      }
    }
    toast(`已上传 ${uploaded.length} 张图片`);
  } catch (error) { toast(error.message); }
  finally { input.disabled = false; input.value = ''; }
}

function contentCard({ section, item, index, image, fields }) {
  const labels = fields.map(({ key, label, wide = false }) => `<label class="${wide ? 'wide' : ''}">${label}<input data-field="${key}" value="${escapeHtml(item[key] || '')}" maxlength="300"></label>`).join('');
  return `<article class="content-card" data-content-index="${index}"><img class="content-preview" src="${escapeHtml(image || '')}" alt=""><div><div class="content-fields"><label class="wide">图片路径<input data-field="image" value="${escapeHtml(item.image || '')}" required></label><label class="wide">上传图片<input type="file" accept="image/png,image/jpeg,image/webp" data-upload-card="${section}" data-content-index="${index}" data-fill="image"></label>${labels}</div><div class="content-card-actions"><button class="button button-quiet" type="button" data-move="up" data-index="${index}">上移</button><button class="button button-quiet" type="button" data-move="down" data-index="${index}">下移</button><button class="button button-danger" type="button" data-remove="${section}" data-index="${index}">移除</button></div></div></article>`;
}

function renderBanners() {
  const list = $('[data-banner-list]');
  const fields = [{ key: 'labelEn', label: '英文图片名称' }, { key: 'labelZh', label: '中文图片名称' }, { key: 'altEn', label: '英文图片说明' }, { key: 'altZh', label: '中文图片说明' }];
  list.innerHTML = state.banners.map((item, index) => contentCard({ section: 'banners', item, index, image: item.image, fields })).join('') || '<p class="muted">至少保留一张首页 Banner。</p>';
}

function renderPhotography() {
  const list = $('[data-photo-list]');
  const fields = [{ key: 'titleEn', label: '英文图片标题' }, { key: 'titleZh', label: '中文图片标题' }, { key: 'altEn', label: '英文图片说明' }, { key: 'altZh', label: '中文图片说明' }];
  list.innerHTML = state.photography.map((item, index) => contentCard({ section: 'photography', item, index, image: item.image, fields })).join('') || '<p class="muted">还没有摄影作品，使用“添加照片”开始维护首页摄影区。</p>';
}

function readContentCards(selector, collection) {
  for (const card of $$('.content-card', $(selector))) {
    const index = Number(card.dataset.contentIndex);
    const item = collection[index];
    if (!item) continue;
    for (const field of $$('[data-field]', card)) item[field.dataset.field] = field.value.trim();
  }
  return collection;
}

function formObject(form) { return Object.fromEntries(new FormData(form).entries()); }

async function saveCollection(url, payload, button, subject) {
  const original = button.textContent;
  try {
    button.disabled = true;
    button.textContent = '正在保存并更新网站…';
    const result = await request(url, { method: 'PUT', body: payload });
    const message = savedContentMessage(result, subject);
    setGlobalStatus(message);
    toast(result.publishScheduled ? `${subject}已保存，正在发布。` : `${subject}已保存，待配置自动发布。`);
    return result;
  } catch (error) { setGlobalStatus(error.message, true); toast(error.message); }
  finally { button.disabled = false; button.textContent = original; }
}

function fillContactForm() {
  const form = $('[data-contact-form]');
  for (const [key, value] of Object.entries(state.site)) if (form.elements[key]) form.elements[key].value = value ?? '';
}

function renderNewsList() {
  const list = $('[data-news-list]');
  list.innerHTML = state.news.map((item) => `<button type="button" class="news-row${item.id === state.selectedNews ? ' is-selected' : ''}" data-news-id="${escapeHtml(item.id)}"><strong>${escapeHtml(item.titleEn || '未命名新闻')}</strong><small>${escapeHtml(item.publishedAt || '')} · ${item.published ? '已发布' : '草稿'}</small></button>`).join('') || '<p class="muted">还没有新闻。</p>';
}

function renderNewsForm(article = null) {
  const form = $('[data-news-form]');
  form.reset();
  const deleteButton = $('[data-news-delete]');
  deleteButton.hidden = !article;
  $('[data-news-form-title]').textContent = article ? '编辑新闻' : '新建新闻';
  if (!article) return;
  for (const name of ['id', 'titleEn', 'titleZh', 'summaryEn', 'summaryZh', 'bodyEn', 'bodyZh', 'publishedAt', 'image']) form.elements[name].value = article[name] || '';
  form.elements.published.value = article.published ? 'true' : 'false';
}

function createNewsDraft() {
  const now = new Date();
  state.selectedNews = crypto.randomUUID();
  const article = { id: state.selectedNews, slug: '', titleEn: '', titleZh: '', summaryEn: '', summaryZh: '', bodyEn: '', bodyZh: '', image: '', publishedAt: now.toISOString().slice(0, 10), published: false };
  state.news.unshift(article);
  renderNewsList();
  renderNewsForm(article);
  $('[data-news-form] [name="titleEn"]').focus();
}

function renderInquiries() {
  const table = $('[data-inquiry-list]');
  const items = state.inquiries.slice(0, 200);
  $('[data-inquiry-count]').textContent = String(state.inquiries.filter((item) => item.status === 'new').length);
  const statusLabels = { new: '新询盘', read: '已查看', replied: '已回复' };
  table.innerHTML = items.map((item) => `<tr><td>${escapeHtml(new Date(item.createdAt).toLocaleString())}</td><td>${escapeHtml(item.name || item.company || '—')}</td><td>${escapeHtml(item.product || '—')}</td><td>${escapeHtml(item.contact || '—')}</td><td>${escapeHtml(item.locale || '—')}</td><td><select class="inquiry-status" data-inquiry-status="${escapeHtml(item.id)}"><option value="new"${item.status === 'new' ? ' selected' : ''}>${statusLabels.new}</option><option value="read"${item.status === 'read' ? ' selected' : ''}>${statusLabels.read}</option><option value="replied"${item.status === 'replied' ? ' selected' : ''}>${statusLabels.replied}</option></select></td><td><button type="button" data-inquiry-open="${escapeHtml(item.id)}">查看详情</button></td></tr>`).join('');
  if (!items.length) table.innerHTML = '<tr><td colspan="7" class="muted">还没有收到表单询盘。</td></tr>';
  if (state.inquiries.length > 200) setGlobalStatus(`当前显示最新 200 条，共 ${state.inquiries.length} 条询盘。`);
}

async function loadInquiries() {
  const result = await request('/api/admin/inquiries');
  state.inquiries = result.items || [];
  renderInquiries();
}

function showInquiry(item) {
  const panel = $('[data-inquiry-detail]');
  panel.hidden = false;
  panel.replaceChildren();
  const title = document.createElement('h2');
  title.textContent = `${item.product || '产品询盘'} · ${item.name || item.company || '未填写姓名'}`;
  panel.append(title);
  const fields = [
    ['提交时间', new Date(item.createdAt).toLocaleString()], ['姓名', item.name], ['公司', item.company], ['联系方式', item.contact],
    ['产品', item.product], ['预计采购量', item.quantity], ['目标市场', item.market], ['回复方式', item.channel], ['页面语言', item.locale], ['来源页面', item.page], ['补充说明', item.message]
  ];
  for (const [label, value] of fields) {
    const row = document.createElement('p');
    row.textContent = `${label}：${value || '—'}`;
    panel.append(row);
  }
}

$('[data-login-form]').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = form.querySelector('[type="submit"]');
  $('[data-login-error]').textContent = '';
  submit.disabled = true;
  try {
    const result = await request('/api/admin/login', { method: 'POST', body: formObject(form) });
    state.csrf = result.csrfToken;
    setAppView();
    await loadDashboard();
  } catch (error) { $('[data-login-error]').textContent = error.message; }
  finally { submit.disabled = false; }
});

for (const button of $$('[data-tab]')) button.addEventListener('click', () => selectTab(button.dataset.tab));
$('[data-logout]').addEventListener('click', async () => {
  try { await request('/api/admin/logout', { method: 'POST', body: {} }); }
  catch { /* A stale session is removed locally either way. */ }
  state.csrf = '';
  setLoginView();
});

$('[data-product-search]').addEventListener('input', () => {
  clearTimeout(window.productSearchTimer);
  window.productSearchTimer = setTimeout(() => loadProducts(true).catch((error) => setGlobalStatus(error.message, true)), 220);
});
$('[data-product-prev]').addEventListener('click', () => { state.productOffset = Math.max(0, state.productOffset - 20); loadProducts().catch((error) => setGlobalStatus(error.message, true)); });
$('[data-product-next]').addEventListener('click', () => { state.productOffset += 20; loadProducts().catch((error) => setGlobalStatus(error.message, true)); });
$('[data-product-new]').addEventListener('click', () => openProduct(null));
$('[data-product-form]').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('[type="submit"]');
  const status = $('[data-product-save-status]');
  const product = serializeProduct(form);
  const id = product.id;
  const original = button.textContent;
  try {
    button.disabled = true;
    button.textContent = '正在保存并更新网站…';
    status.textContent = '';
    const result = id
      ? await request(`/api/admin/products/${encodeURIComponent(id)}`, { method: 'PUT', body: product })
      : await request('/api/admin/products', { method: 'POST', body: product });
    const message = savedContentMessage(result, '产品信息');
    setGlobalStatus(message);
    toast(result.publishScheduled ? '产品已保存，正在发布。' : '产品已保存，待配置自动发布。');
    await loadProducts(true);
    const saved = state.products.find((item) => item.id === (result.product?.id || id));
    if (saved) openProduct(saved);
    else openProduct(null);
  } catch (error) { status.textContent = error.message; setGlobalStatus(error.message, true); }
  finally { button.disabled = false; button.textContent = original; }
});

$('[data-banner-add]').addEventListener('click', () => {
  if (state.banners.length >= 8) return toast('首页最多添加 8 张 Banner');
  state.banners.push({ id: crypto.randomUUID(), image: '', labelEn: '', labelZh: '', altEn: '', altZh: '' });
  renderBanners();
});
$('[data-banner-save]').addEventListener('click', (event) => {
  readContentCards('[data-banner-list]', state.banners);
  saveCollection('/api/admin/banners', { banners: state.banners }, event.currentTarget, '首页 Banner');
});
$('[data-photo-add]').addEventListener('click', () => {
  if (state.photography.length >= 40) return toast('摄影作品最多添加 40 张');
  state.photography.push({ id: crypto.randomUUID(), image: '', titleEn: '', titleZh: '', altEn: '', altZh: '' });
  renderPhotography();
});
$('[data-photo-save]').addEventListener('click', (event) => {
  readContentCards('[data-photo-list]', state.photography);
  saveCollection('/api/admin/photography', { photography: state.photography }, event.currentTarget, '摄影作品');
});

for (const list of ['[data-banner-list]', '[data-photo-list]']) $(list).addEventListener('click', (event) => {
  const remove = event.target.closest('[data-remove]');
  const move = event.target.closest('[data-move]');
  if (!remove && !move) return;
  const isBanner = list === '[data-banner-list]';
  const collection = isBanner ? state.banners : state.photography;
  readContentCards(list, collection);
  const index = Number((remove || move).dataset.index);
  if (remove) collection.splice(index, 1);
  else {
    const next = index + (move.dataset.move === 'up' ? -1 : 1);
    if (next < 0 || next >= collection.length) return;
    [collection[index], collection[next]] = [collection[next], collection[index]];
  }
  if (isBanner) renderBanners(); else renderPhotography();
});

$('[data-news-add]').addEventListener('click', createNewsDraft);
$('[data-news-list]').addEventListener('click', (event) => {
  const button = event.target.closest('[data-news-id]');
  if (!button) return;
  state.selectedNews = button.dataset.newsId;
  renderNewsList();
  renderNewsForm(state.news.find((item) => item.id === state.selectedNews));
});
$('[data-news-form]').addEventListener('submit', async (event) => {
  event.preventDefault();
  const data = formObject(event.currentTarget);
  const articleId = data.id || crypto.randomUUID();
  data.id = articleId;
  state.selectedNews = articleId;
  const previous = state.news.find((item) => item.id === articleId) || {};
  const article = { ...previous, ...data, published: data.published === 'true' };
  const index = state.news.findIndex((item) => item.id === article.id);
  if (index >= 0) state.news[index] = article; else state.news.unshift(article);
  const button = event.currentTarget.querySelector('[type="submit"]');
  const result = await saveCollection('/api/admin/news', { news: state.news }, button, '新闻');
  if (result?.news) state.news = result.news;
  renderNewsList();
  renderNewsForm(state.news.find((item) => item.id === state.selectedNews));
});
$('[data-news-delete]').addEventListener('click', async () => {
  if (!state.selectedNews || !window.confirm('删除这篇新闻？')) return;
  state.news = state.news.filter((item) => item.id !== state.selectedNews);
  state.selectedNews = '';
  const result = await saveCollection('/api/admin/news', { news: state.news }, $('[data-news-delete]'), '新闻');
  if (result?.news) state.news = result.news;
  renderNewsList();
  renderNewsForm();
});

$('[data-contact-form]').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.currentTarget.querySelector('[type="submit"]');
  const original = button.textContent;
  const values = formObject(event.currentTarget);
  try {
    button.disabled = true;
    button.textContent = '正在保存并更新网站…';
    const result = await request('/api/admin/site', { method: 'PUT', body: values });
    state.site = { ...state.site, ...values };
    const message = savedContentMessage(result, '联系方式');
    toast(result.publishScheduled ? '联系方式已保存，正在发布。' : '联系方式已保存，待配置自动发布。');
    setGlobalStatus(message);
  } catch (error) { setGlobalStatus(error.message, true); toast(error.message); }
  finally { button.disabled = false; button.textContent = original; }
});

$('[data-inquiry-refresh]').addEventListener('click', () => loadInquiries().then(() => toast('询盘列表已刷新')).catch((error) => setGlobalStatus(error.message, true)));
$('[data-inquiry-list]').addEventListener('change', async (event) => {
  const select = event.target.closest('[data-inquiry-status]');
  if (!select) return;
  try {
    await request(`/api/admin/inquiries/${encodeURIComponent(select.dataset.inquiryStatus)}`, { method: 'PATCH', body: { status: select.value } });
    const item = state.inquiries.find((inquiry) => inquiry.id === select.dataset.inquiryStatus);
    if (item) item.status = select.value;
    renderInquiries();
    toast('询盘状态已更新');
  } catch (error) { setGlobalStatus(error.message, true); }
});
$('[data-inquiry-list]').addEventListener('click', (event) => {
  const button = event.target.closest('[data-inquiry-open]');
  if (button) {
    const item = state.inquiries.find((inquiry) => inquiry.id === button.dataset.inquiryOpen);
    if (item) showInquiry(item);
  }
});

document.addEventListener('change', (event) => {
  const input = event.target;
  if (input.matches('[data-upload-one], [data-upload-many], [data-upload-card]')) handleFileInput(input);
});

refreshSession().catch((error) => setLoginView(error.message));
