const menuButton = document.querySelector('[data-menu-toggle]');
const nav = document.querySelector('[data-main-nav]');
const analyticsPageType = document.querySelector('.detail-layout') ? 'product'
  : document.querySelector('.article-page') ? 'article'
    : document.querySelector('[data-product-grid]') ? 'catalog'
      : document.querySelector('.hero-carousel') ? 'home' : 'page';

function trackAnalyticsEvent(name, params = {}) {
  const eventParams = {
    language: document.documentElement.lang,
    page_type: analyticsPageType,
    ...params
  };
  if (window.__runledoGtm && Array.isArray(window.dataLayer)) {
    window.dataLayer.push({ event: name, ...eventParams });
  } else if (typeof window.gtag === 'function') {
    window.gtag('event', name, eventParams);
  }
}

const productHeading = document.querySelector('.detail-copy h1');
if (productHeading) {
  trackAnalyticsEvent('view_product', {
    item_name: productHeading.textContent.trim(),
    item_category: document.querySelector('.detail-copy .eyebrow')?.textContent.trim() || ''
  });
}

document.addEventListener('click', (event) => {
  const link = event.target.closest('a[href]');
  if (!link) return;
  let method = '';
  if (link.href.startsWith('mailto:')) method = 'email';
  else {
    try {
      const hostname = new URL(link.href).hostname.toLowerCase();
      if (hostname === 'wa.me' || hostname.endsWith('.whatsapp.com') || hostname === 'whatsapp.com') method = 'whatsapp';
      else if (hostname === 'alibaba.com' || hostname.endsWith('.alibaba.com')) method = 'alibaba';
    } catch {}
  }
  if (method) trackAnalyticsEvent('contact_click', { contact_method: method });
});

if (menuButton && nav) {
  menuButton.addEventListener('click', () => {
    const open = menuButton.getAttribute('aria-expanded') !== 'true';
    menuButton.setAttribute('aria-expanded', String(open));
    nav.classList.toggle('is-open', open);
  });

  nav.addEventListener('click', (event) => {
    if (event.target.closest('a')) {
      nav.classList.remove('is-open');
      menuButton.setAttribute('aria-expanded', 'false');
    }
  });
}

for (const languagePicker of document.querySelectorAll('[data-language-select]')) {
  languagePicker.addEventListener('change', () => {
    if (languagePicker.value) {
      trackAnalyticsEvent('select_language', { target_language: languagePicker.value });
      window.location.assign(languagePicker.value);
    }
  });
}

const grid = document.querySelector('[data-product-grid]');
const searchInput = document.querySelector('[data-catalog-search]');
const filters = [...document.querySelectorAll('[data-category-filter]')];
const emptyState = document.querySelector('[data-empty-state]');
let selectedCategory = '*';

function updateProducts() {
  if (!grid) return;
  const query = (searchInput?.value || '').trim().toLocaleLowerCase();
  let visible = 0;

  for (const card of grid.querySelectorAll('[data-product-card]')) {
    const matchesText = !query || card.dataset.search.toLocaleLowerCase().includes(query);
    const matchesCategory = selectedCategory === '*' || card.dataset.category === selectedCategory;
    const show = matchesText && matchesCategory;
    card.hidden = !show;
    if (show) visible += 1;
  }

  if (emptyState) emptyState.classList.toggle('is-visible', visible === 0);
}

searchInput?.addEventListener('input', updateProducts);
searchInput?.addEventListener('change', () => {
  const queryLength = searchInput.value.trim().length;
  if (!queryLength) return;
  trackAnalyticsEvent('catalog_search', {
    query_length: queryLength,
    results_count: grid?.querySelectorAll('[data-product-card]:not([hidden])').length || 0
  });
});
for (const filter of filters) {
  filter.addEventListener('click', () => {
    selectedCategory = filter.dataset.categoryFilter;
    for (const item of filters) item.setAttribute('aria-pressed', String(item === filter));
    updateProducts();
    trackAnalyticsEvent('select_product_category', {
      category: selectedCategory === '*' ? 'all' : selectedCategory,
      results_count: grid?.querySelectorAll('[data-product-card]:not([hidden])').length || 0
    });
  });
}

const requestedCategory = new URLSearchParams(window.location.search).get('category');
const requestedFilter = filters.find((filter) => filter.dataset.categoryFilter === requestedCategory);
if (requestedFilter) requestedFilter.click();

const galleryMain = document.querySelector('[data-gallery-main]');
for (const thumbnail of document.querySelectorAll('[data-gallery-thumb]')) {
  thumbnail.addEventListener('click', () => {
    if (!galleryMain) return;
    galleryMain.src = thumbnail.dataset.src;
    galleryMain.alt = thumbnail.dataset.alt || galleryMain.alt;
    for (const item of document.querySelectorAll('[data-gallery-thumb]')) {
      item.setAttribute('aria-pressed', String(item === thumbnail));
    }
  });
}

for (const year of document.querySelectorAll('[data-current-year]')) {
  year.textContent = String(new Date().getFullYear());
}

const inquiryDialog = document.querySelector('[data-inquiry-dialog]');
const inquiryForm = inquiryDialog?.querySelector('[data-inquiry-form]');
for (const opener of document.querySelectorAll('[data-inquiry-open]')) {
  opener.addEventListener('click', () => {
    if (typeof inquiryDialog?.showModal === 'function') inquiryDialog.showModal();
    else if (opener.dataset.fallbackHref) window.location.assign(opener.dataset.fallbackHref);
  });
}
for (const closer of document.querySelectorAll('[data-inquiry-close]')) {
  closer.addEventListener('click', () => inquiryDialog?.close());
}
inquiryDialog?.addEventListener('click', (event) => {
  if (event.target === inquiryDialog) inquiryDialog.close();
});
inquiryForm?.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!inquiryForm.reportValidity()) return;

  const values = new FormData(inquiryForm);
  const payload = Object.fromEntries(values.entries());
  payload.locale = document.documentElement.lang;
  payload.page = inquiryForm.dataset.pageUrl || window.location.href;
  const status = inquiryForm.querySelector('[data-inquiry-status]');
  const submit = inquiryForm.querySelector('[type="submit"]');
  const previousLabel = submit?.textContent || '';
  const messages = {
    'zh-CN': { success: '询盘已提交，润乐多团队会按你选择的方式回复。', failed: '提交失败，请稍后重试或直接通过 WhatsApp、邮箱联系。' },
    ru: { success: 'Запрос отправлен. Runledo ответит выбранным способом.', failed: 'Не удалось отправить запрос. Попробуйте позже или свяжитесь с Runledo напрямую.' },
    ar: { success: 'تم إرسال استفسارك. سترد Runledo بالطريقة التي اخترتها.', failed: 'تعذر إرسال الاستفسار. حاول لاحقاً أو تواصل مع Runledo مباشرة.' },
    es: { success: 'Consulta enviada. Runledo responderá por el canal elegido.', failed: 'No se pudo enviar la consulta. Inténtelo más tarde o contacte directamente con Runledo.' },
    fr: { success: 'Demande envoyée. Runledo répondra par le canal choisi.', failed: 'Envoi impossible. Réessayez plus tard ou contactez Runledo directement.' },
    de: { success: 'Anfrage gesendet. Runledo antwortet über den gewählten Kanal.', failed: 'Die Anfrage konnte nicht gesendet werden. Versuchen Sie es später erneut oder kontaktieren Sie Runledo direkt.' },
    ja: { success: 'お問い合わせを送信しました。ご希望の方法でRunledoから返信します。', failed: '送信できませんでした。時間をおいて再試行するか、WhatsAppまたはメールでお問い合わせください。' },
    pt: { success: 'Consulta enviada. A Runledo responderá pelo canal escolhido.', failed: 'Não foi possível enviar a consulta. Tente novamente mais tarde ou contacte a Runledo diretamente.' },
    en: { success: 'Enquiry sent. Runledo will reply through your selected channel.', failed: 'The enquiry could not be sent. Try again later or contact Runledo directly.' }
  }[document.documentElement.lang] || { success: 'Enquiry sent.', failed: 'The enquiry could not be sent. Try again later.' };

  if (submit) { submit.disabled = true; submit.textContent = '…'; }
  if (status) {
    status.textContent = '';
    status.classList.remove('is-error');
  }
  try {
    const response = await fetch('/api/inquiries', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || messages.failed);
    if (status) status.textContent = messages.success;
    trackAnalyticsEvent('generate_lead', { contact_method: payload.channel || 'website_form' });
    inquiryForm.reset();
    const product = inquiryForm.querySelector('[name="product"]');
    if (product && inquiryForm.dataset.productTitle) product.value = inquiryForm.dataset.productTitle;
  } catch (error) {
    if (status) status.textContent = error.message || messages.failed;
    status?.classList.add('is-error');
  } finally {
    if (submit) { submit.disabled = false; submit.textContent = previousLabel; }
  }
});

const shareStatus = document.querySelector('[data-share-status]');
const showShareStatus = (message) => {
  if (shareStatus) shareStatus.textContent = message;
};
const copyText = async (value) => {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value);
    return;
  }
  const temporary = document.createElement('textarea');
  temporary.value = value;
  temporary.setAttribute('readonly', '');
  temporary.style.position = 'fixed';
  temporary.style.opacity = '0';
  document.body.append(temporary);
  temporary.select();
  const copied = document.execCommand('copy');
  temporary.remove();
  if (!copied) throw new Error('Clipboard copy was rejected');
};
for (const button of document.querySelectorAll('[data-share-copy]')) {
  button.addEventListener('click', async () => {
    try {
      await copyText(new URL(button.dataset.shareUrl || window.location.href, window.location.href).href);
      showShareStatus(button.dataset.copiedLabel || 'Link copied');
    } catch {
      showShareStatus(button.dataset.copyFailedLabel || 'Copy failed');
    }
  });
}
const nativeShare = document.querySelector('[data-native-share]');
if (nativeShare && navigator.share) {
  nativeShare.hidden = false;
  nativeShare.addEventListener('click', async () => {
    try {
      await navigator.share({ title: document.title, url: window.location.href });
    } catch (error) {
      if (error?.name !== 'AbortError') showShareStatus(document.documentElement.lang === 'zh-CN' ? '无法打开分享面板' : 'Sharing is unavailable');
    }
  });
}

const bannerCarousel = document.querySelector('[data-banner-carousel]');
if (bannerCarousel) {
  const bannerSlides = [...bannerCarousel.querySelectorAll('[data-banner-slide]')];
  const bannerDots = [...bannerCarousel.querySelectorAll('[data-banner-to]')];
  const previousBanner = bannerCarousel.querySelector('[data-banner-prev]');
  const nextBanner = bannerCarousel.querySelector('[data-banner-next]');
  const toggleBanner = bannerCarousel.querySelector('[data-banner-toggle]');
  const bannerCounter = bannerCarousel.querySelector('[data-banner-counter]');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let activeBanner = 0;
  let autoplayTimer;
  let autoplayEnabled = bannerSlides.length > 1 && !reduceMotion.matches;

  const showBanner = (index) => {
    activeBanner = (index + bannerSlides.length) % bannerSlides.length;
    bannerSlides.forEach((slide, slideIndex) => {
      const active = slideIndex === activeBanner;
      slide.classList.toggle('is-active', active);
      slide.setAttribute('aria-hidden', String(!active));
    });
    bannerDots.forEach((dot, dotIndex) => {
      const active = dotIndex === activeBanner;
      dot.classList.toggle('is-active', active);
      dot.setAttribute('aria-current', String(active));
    });
    if (bannerCounter) bannerCounter.textContent = `${String(activeBanner + 1).padStart(2, '0')} / ${String(bannerSlides.length).padStart(2, '0')}`;
  };
  const stopAutoplay = () => {
    window.clearInterval(autoplayTimer);
    autoplayTimer = undefined;
  };
  const startAutoplay = () => {
    stopAutoplay();
    if (autoplayEnabled && !document.hidden && !reduceMotion.matches) {
      autoplayTimer = window.setInterval(() => showBanner(activeBanner + 1), 6500);
    }
  };
  const updateAutoplayControl = () => {
    if (!toggleBanner) return;
    toggleBanner.setAttribute('aria-pressed', String(!autoplayEnabled));
    toggleBanner.setAttribute('aria-label', autoplayEnabled ? bannerCarousel.dataset.bannerPauseLabel : bannerCarousel.dataset.bannerPlayLabel);
    toggleBanner.querySelector('[aria-hidden="true"]').textContent = autoplayEnabled ? 'Ⅱ' : '▶';
  };

  previousBanner?.addEventListener('click', () => { showBanner(activeBanner - 1); startAutoplay(); });
  nextBanner?.addEventListener('click', () => { showBanner(activeBanner + 1); startAutoplay(); });
  for (const dot of bannerDots) dot.addEventListener('click', () => { showBanner(Number(dot.dataset.bannerTo)); startAutoplay(); });
  toggleBanner?.addEventListener('click', () => {
    autoplayEnabled = !autoplayEnabled;
    updateAutoplayControl();
    startAutoplay();
  });
  document.addEventListener('visibilitychange', startAutoplay);
  reduceMotion.addEventListener?.('change', () => {
    if (reduceMotion.matches) autoplayEnabled = false;
    updateAutoplayControl();
    startAutoplay();
  });
  showBanner(0);
  updateAutoplayControl();
  startAutoplay();
}
