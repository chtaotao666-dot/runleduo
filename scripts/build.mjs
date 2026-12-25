import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mergeProductCatalog, readCms } from './cms-store.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const dist = path.join(root, 'dist');
const staticOnly = process.env.STATIC_ONLY === '1';
const baseSite = JSON.parse(await readFile(path.join(root, 'src/data/site.json'), 'utf8'));
const cms = await readCms();
const site = { ...baseSite, ...cms.site };
const sourceProducts = JSON.parse(await readFile(path.join(root, 'src/data/products.json'), 'utf8'));
const localeOverrides = JSON.parse(await readFile(path.join(root, 'src/data/locale-copy.json'), 'utf8'));
const bannerCopy = JSON.parse(await readFile(path.join(root, 'src/data/banner-copy.json'), 'utf8'));
const productGroupData = JSON.parse(await readFile(path.join(root, 'src/data/product-groups.json'), 'utf8'));
const localeAdditions = JSON.parse(await readFile(path.join(root, 'src/data/locale-copy-ja-pt.json'), 'utf8'));
const productGroups = productGroupData.groups;

const cliSiteUrl = process.argv.find((arg) => arg.startsWith('--site-url='))?.slice('--site-url='.length);
const siteUrl = (cliSiteUrl || process.env.SITE_URL || site.siteUrl || '').replace(/\/$/, '');
const configuredGtmId = process.env.GTM_CONTAINER_ID ?? site.gtmContainerId ?? '';
const gtmContainerId = /^GTM-[A-Z0-9]+$/i.test(String(configuredGtmId).trim())
  ? String(configuredGtmId).trim().toUpperCase()
  : '';
const configuredAnalyticsId = process.env.GA4_MEASUREMENT_ID ?? site.ga4MeasurementId ?? '';
const ga4MeasurementId = /^G-[A-Z0-9]+$/i.test(String(configuredAnalyticsId).trim())
  ? String(configuredAnalyticsId).trim().toUpperCase()
  : '';
const zh = {
  brand: site.brandZh,
  tagline: site.taglineZh,
  navProducts: '产品目录',
  navAbout: '关于润乐多',
  navContact: '联系合作',
  contactButton: '前往询盘',
  homeEyebrow: '润乐多食品 · 官方产品目录',
  homeTitle: '<span class="line">把好产品，</span><span class="line">送到更多</span><span class="line">日常餐桌。</span>',
  homeDeck: '浏览润乐多食品与餐饮配套产品，查看商品资料，并联系润乐多咨询合作。',
  catalogNotice: '浏览润乐多食品与餐饮配套产品目录。',
  browseProducts: '浏览产品目录',
  visitStore: '访问阿里巴巴店铺',
  heroStamp: '食品与餐饮',
  heroStampSub: '润乐多产品目录',
  homeProductsTitle: '食品与餐饮配套产品',
  homeProductsText: '从一款产品开始，查看目录信息或前往阿里巴巴店铺沟通。',
  viewAll: '查看全部产品',
  previewTag: '样例页面',
  details: '查看产品详情',
  fromAlibaba: '润乐多商品资料',
  approachEyebrow: '目录 · 商品 · 沟通',
  approachTitle: '产品信息，清晰呈现。',
  approachBodyPreview: '润乐多食品正在搭建自己的官方产品目录。商品图片与详情将从阿里巴巴店铺同步，方便采购方浏览产品后直接发起询盘。当前页面只展示目录结构，不代替实际商品资料。',
  approachBodyLive: '润乐多食品官方目录集中展示食品与餐饮配套产品信息。采购方可以浏览商品图片与详情，再联系润乐多咨询。',
  principle1Title: '按产品浏览',
  principle1Text: '通过商品目录查看每款产品的图文信息。',
  principle2Title: '详情逐项呈现',
  principle2Text: '真实描述与规格会随商品数据一并更新。',
  principle3Title: '联系官方店铺',
  principle3Text: '从商品页即可前往阿里巴巴店铺询盘。',
  ctaEyebrow: '找到合适的产品了吗？',
  ctaTitle: '从一场产品沟通开始。',
  ctaBody: '访问润乐多阿里巴巴店铺，了解最新商品信息并发送询盘。',
  ctaButton: '打开阿里巴巴店铺',
  productsTitle: '产品目录',
  productsIntro: '按名称搜索或选择产品分类，浏览润乐多食品与餐饮配套产品。',
  searchPlaceholder: '搜索产品名称',
  searchLabel: '搜索产品目录',
  allCategories: '全部产品',
  productsCount: (count) => `${count} 款产品`,
  noResults: '没有找到匹配的产品，请尝试其他关键词。',
  detailBreadcrumb: '产品详情',
  sampleEyebrow: '目录示例 · 等待商品数据同步',
  detailCategory: '产品分类',
  detailId: '产品编号',
  detailDataPending: '详细规格将在接入真实商品资料后显示。',
  detailNoSpecs: '当前商品资料未提供详细规格。',
  inquiry: '在阿里巴巴店铺询盘',
  backToProducts: '返回产品目录',
  sourceNotice: '商品图片与资料根据润乐多店铺商品信息整理。',
  aboutTitle: '让产品资料有一个清晰的入口。',
  aboutIntroPreview: '润乐多食品是一家位于青岛的食品供应链公司，拥有 15 年行业经验，并与合作工厂协作。产品范围包括寿司原材料、调味料与酱汁、冷冻食品，以及餐具和非食品用品。',
  aboutIntroLive: '润乐多食品是一家位于青岛的食品供应链公司，拥有 15 年行业经验，并与合作工厂协作。产品范围包括寿司原材料、调味料与酱汁、冷冻食品，以及餐具和非食品用品。',
  aboutTextPreview: '官网目录用于集中展示润乐多食品的商品信息，方便海外采购商查看图片与详情。各商品的规格、文件、起订量和交期需按具体商品及目的市场确认。',
  aboutTextLive: '润乐多食品与合作工厂协作，为海外采购商提供食品及餐饮配套商品的供应链沟通。具体规格、文件、起订量和交期需按商品及目的市场确认；OEM 或 ODM 可针对适用商品沟通。',
  aboutGalleryTitle: '产品目录一览',
  aboutGalleryIntro: '查看寿司原材料、调味料、冷冻食品及餐饮配套用品的商品图片。',
  aboutCard1Title: '产品范围',
  aboutCard1Text: '寿司原材料、调味料与酱汁、冷冻食品、餐具及非食品用品。',
  aboutCard2Title: '信息来源',
  aboutCard2Text: '润乐多阿里巴巴店铺的商品资料。',
  aboutCard3Title: '当前阶段',
  aboutCard3TextPreview: '商品图片与详情可在产品目录中查看。',
  aboutCard3TextLive: '请联系润乐多确认目标商品的当前规格与合作条件。',
  contactTitle: '通过官方店铺了解商品并发起询盘。',
  contactIntro: '阿里巴巴店铺承接产品咨询。打开店铺后，可以查看最新商品详情并向润乐多发送询盘。',
  contactStoreLabel: '产品目录与询盘',
  contactStoreName: '润乐多阿里巴巴店铺',
  contactStoreLink: '打开官方店铺',
  footerAbout: '浏览润乐多食品与餐饮配套产品目录及商品信息。',
  footerExplore: '浏览',
  footerConnect: '联系',
  footerCatalog: '产品目录',
  footerAlibaba: '阿里巴巴店铺',
  footerCopyright: '润乐多食品。保留所有权利。',
  homeMetaTitle: '润乐多食品｜食品与餐饮配套产品目录',
  homeMetaDescription: '浏览润乐多食品与餐饮配套产品目录，搜索商品并查看商品资料。',
  productsMetaTitle: '产品目录｜润乐多食品',
  productsMetaDescription: '浏览润乐多食品与餐饮配套产品，按名称搜索商品或筛选产品分类。',
  aboutMetaTitle: '关于润乐多食品｜产品目录',
  aboutMetaDescription: '了解润乐多食品官方网站的产品目录、商品信息来源与合作沟通方式。',
  contactMetaTitle: '联系润乐多食品｜官方阿里巴巴店铺',
  contactMetaDescription: '通过润乐多食品阿里巴巴官方店铺了解产品详情并发起商品询盘。'
};

const en = {
  brand: site.brandEn,
  tagline: site.taglineEn,
  navProducts: 'Products',
  navAbout: 'About Runledo',
  navContact: 'Contact',
  contactButton: 'Make an enquiry',
  homeEyebrow: 'Runledo Foods · Product Catalogue',
  homeTitle: '<span class="line">Good food,</span><span class="line">ready for</span><span class="line">everyday tables.</span>',
  homeDeck: 'Browse Runledo food and dining products, review catalogue details, and contact us about your requirements.',
  catalogNotice: 'Browse food and dining products from Runledo Foods.',
  browseProducts: 'Browse products',
  visitStore: 'Visit Alibaba shop',
  heroStamp: 'Food & dining',
  heroStampSub: 'Runledo catalogue',
  homeProductsTitle: 'Food & dining products',
  homeProductsText: 'Start with a product, review its catalogue details or ask through the Alibaba shop.',
  viewAll: 'View all products',
  previewTag: 'Catalogue sample',
  details: 'View product details',
  fromAlibaba: 'Runledo product listing',
  approachEyebrow: 'Catalogue · Products · Enquiries',
  approachTitle: 'Product information, clearly presented.',
  approachBodyPreview: 'Runledo Foods is building an official product catalogue. Product images and details will sync from the Alibaba shop, giving buyers a clear path from browsing to enquiry. This preview shows the site structure and does not replace verified product information.',
  approachBodyLive: 'The Runledo Foods catalogue presents food and dining products in one place. Buyers can browse product images and details, then contact Runledo to discuss their needs.',
  principle1Title: 'Browse by product',
  principle1Text: 'Explore product images and descriptions in one catalogue.',
  principle2Title: 'Details travel with each item',
  principle2Text: 'Verified descriptions and specifications will appear with the product data.',
  principle3Title: 'Contact the official shop',
  principle3Text: 'Each product page links directly to the Alibaba shop.',
  ctaEyebrow: 'Found the right product?',
  ctaTitle: 'Start with a product conversation.',
  ctaBody: 'Visit the Runledo Alibaba shop for current product details and enquiries.',
  ctaButton: 'Open Alibaba shop',
  productsTitle: 'Product catalogue',
  productsIntro: 'Search by name or choose a category to browse Runledo food and dining products.',
  searchPlaceholder: 'Search products',
  searchLabel: 'Search product catalogue',
  allCategories: 'All products',
  productsCount: (count) => `${count} products`,
  noResults: 'No products match that search. Try another term.',
  detailBreadcrumb: 'Product details',
  sampleEyebrow: 'Catalogue preview · Awaiting live product data',
  detailCategory: 'Category',
  detailId: 'Product number',
  detailDataPending: 'Product specifications will appear after the live product data is connected.',
  detailNoSpecs: 'Detailed specifications are not provided for this listing.',
  inquiry: 'Enquire through Alibaba',
  backToProducts: 'Back to catalogue',
  sourceNotice: 'Product images and details are organized from Runledo shop product information.',
  aboutTitle: 'A clear home for product information.',
  aboutIntroPreview: 'Runledo Foods is a Qingdao-based food supply chain company with 15 years of experience, working with partner factories. Its product range includes sushi raw materials, seasonings and sauces, frozen products, and tableware and non-food items.',
  aboutIntroLive: 'Runledo Foods is a Qingdao-based food supply chain company with 15 years of experience, working with partner factories. Its product range includes sushi raw materials, seasonings and sauces, frozen products, and tableware and non-food items.',
  aboutTextPreview: 'The website catalogue brings Runledo Foods product information together for international buyers. Specifications, documents, MOQ and lead time must be confirmed for each product and destination market.',
  aboutTextLive: 'Runledo Foods works with partner factories as a food supply chain company serving international buyers. Product specifications, documents, MOQ and lead time are confirmed for each item and destination; OEM or ODM can be discussed for applicable products.',
  aboutGalleryTitle: 'Explore the product range',
  aboutGalleryIntro: 'Browse catalogue images across sushi ingredients, seasonings, frozen foods and foodservice supplies.',
  aboutCard1Title: 'Product range',
  aboutCard1Text: 'Sushi raw materials, seasonings and sauces, frozen products, and tableware and non-food items.',
  aboutCard2Title: 'Information source',
  aboutCard2Text: 'Product listings from the Runledo Alibaba shop.',
  aboutCard3Title: 'Current stage',
  aboutCard3TextPreview: 'Browse product images and details in the online catalogue.',
  aboutCard3TextLive: 'Contact Runledo to confirm current product specifications and trade terms.',
  contactTitle: 'Ask about products through the official shop.',
  contactIntro: 'The Alibaba shop handles product enquiries. Open the shop to review current listings and send an enquiry to Runledo.',
  contactStoreLabel: 'Product catalogue & enquiries',
  contactStoreName: 'Runledo Alibaba shop',
  contactStoreLink: 'Open official shop',
  footerAbout: 'Browse food and dining products from Runledo Foods.',
  footerExplore: 'Explore',
  footerConnect: 'Connect',
  footerCatalog: 'Product catalogue',
  footerAlibaba: 'Alibaba shop',
  footerCopyright: 'Runledo Foods. All rights reserved.',
  homeMetaTitle: 'Runledo Foods | Food & Dining Product Catalogue',
  homeMetaDescription: 'Browse food and dining products from Runledo Foods, search listings and review product details.',
  productsMetaTitle: 'Product Catalogue | Runledo Foods',
  productsMetaDescription: 'Browse Runledo Foods products, search by name and filter by category.',
  aboutMetaTitle: 'About Runledo Foods | Product Catalogue',
  aboutMetaDescription: 'Learn about the Runledo Foods product catalogue, its information source and how to contact the official shop.',
  contactMetaTitle: 'Contact Runledo Foods | Official Alibaba Shop',
  contactMetaDescription: 'Review Runledo Foods product listings and send an enquiry through the official Alibaba shop.'
};

const locales = ['en', 'zh', 'ja', 'pt', 'ru', 'ar', 'es', 'fr', 'de'];
const localeNames = { zh: '中文', en: 'English', ja: '日本語', pt: 'Português', ru: 'Русский', ar: 'العربية', es: 'Español', fr: 'Français', de: 'Deutsch' };
const localePrefixes = { zh: '/zh', en: '', ja: '/ja', pt: '/pt', ru: '/ru', ar: '/ar', es: '/es', fr: '/fr', de: '/de' };
const localeCodes = { zh: 'zh-CN', en: 'en', ja: 'ja', pt: 'pt', ru: 'ru', ar: 'ar', es: 'es', fr: 'fr', de: 'de' };
const localeOgCodes = { zh: 'zh_CN', en: 'en_US', ja: 'ja_JP', pt: 'pt', ru: 'ru_RU', ar: 'ar_SA', es: 'es_ES', fr: 'fr_FR', de: 'de_DE' };
const editorialCopy = {
  en: { navNews: 'News', navPhotography: 'Photography', newsHeading: 'Industry Guides & News', newsIntro: 'Practical buyer guides to sushi ingredients, seasonings, frozen foods and foodservice supplies from Runledo Foods.', newsEmpty: 'News updates will appear here.', readStory: 'Read story', photoHeading: 'Product photography', photoIntro: 'A closer look at Runledo products and food applications.', photoEmpty: 'New product and food photography will appear here.' },
  zh: { navNews: '新闻动态', navPhotography: '产品摄影', newsHeading: '采购指南与新闻动态', newsIntro: '查看寿司原材料、调味料、冷冻食品及餐饮用品采购指南与润乐多动态。', newsEmpty: '新闻发布后会显示在这里。', readStory: '阅读新闻', photoHeading: '产品摄影', photoIntro: '查看润乐多产品与餐饮应用图片。', photoEmpty: '产品与餐饮摄影作品发布后会显示在这里。' },
  ru: { navNews: 'Новости', navPhotography: 'Фотографии', newsHeading: 'Новости и события', newsIntro: 'Новости Runledo Foods.', newsEmpty: 'Здесь будут опубликованы новости.', readStory: 'Читать', photoHeading: 'Фотографии продукции', photoIntro: 'Продукция Runledo и варианты её использования.', photoEmpty: 'Здесь появятся новые фотографии продукции и блюд.' },
  ar: { navNews: 'الأخبار', navPhotography: 'الصور', newsHeading: 'الأخبار والتحديثات', newsIntro: 'آخر أخبار Runledo Foods.', newsEmpty: 'ستظهر الأخبار هنا عند نشرها.', readStory: 'اقرأ الخبر', photoHeading: 'صور المنتجات', photoIntro: 'منتجات Runledo واستخداماتها في الطعام.', photoEmpty: 'ستظهر هنا صور المنتجات والأطباق الجديدة.' },
  es: { navNews: 'Noticias', navPhotography: 'Fotografía', newsHeading: 'Noticias y novedades', newsIntro: 'Novedades de Runledo Foods.', newsEmpty: 'Las noticias aparecerán aquí.', readStory: 'Leer noticia', photoHeading: 'Fotografía de productos', photoIntro: 'Productos Runledo y sugerencias de uso en cocina.', photoEmpty: 'Aquí aparecerán nuevas fotografías de productos y platos.' },
  fr: { navNews: 'Actualités', navPhotography: 'Photos', newsHeading: 'Actualités et nouvelles', newsIntro: 'Les nouvelles de Runledo Foods.', newsEmpty: 'Les actualités apparaîtront ici.', readStory: 'Lire l’article', photoHeading: 'Photos des produits', photoIntro: 'Les produits Runledo et leurs usages culinaires.', photoEmpty: 'De nouvelles photos de produits et de plats apparaîtront ici.' },
  de: { navNews: 'Aktuelles', navPhotography: 'Fotos', newsHeading: 'Aktuelles und Neuigkeiten', newsIntro: 'Neuigkeiten von Runledo Foods.', newsEmpty: 'Hier erscheinen veröffentlichte Nachrichten.', readStory: 'Beitrag lesen', photoHeading: 'Produktfotografie', photoIntro: 'Runledo Produkte und ihre Verwendung in der Küche.', photoEmpty: 'Hier erscheinen neue Produkt- und Foodfotos.' }
};
const utilityCopy = {
  zh: { catalogCountLabel: '款产品', searchPlaceholder: '搜索产品名称或关键词', searchLabel: '搜索产品目录', footerCatalog: '产品目录', backToProducts: '返回产品目录', backToTop: '返回顶部 ↑', detailSpecsLabel: '产品规格', productDetailsHeading: '产品详情', productSummaryFallback: (category) => `浏览${category}商品图片与已提供规格，联系润乐多询价。`, netWeightLabel: '净重', grossWeightLabel: '毛重', languageSelectLabel: '选择语言', mainNavigationLabel: '主导航', menuOpenLabel: '打开菜单', categoryFilterLabel: '筛选产品分类', chooseProductImage: '选择产品图片', viewProductImage: (index) => `查看第 ${index} 张图片`, quickContact: '快速联系', inquiryOpen: '填写询盘', shareTitle: '分享本页', shareLabel: '社交媒体分享', shareFacebook: '分享到 Facebook', shareLinkedin: '分享到 LinkedIn', shareX: '分享到 X', shareWhatsapp: '分享到 WhatsApp', shareNative: '更多分享方式', shareCopy: '复制链接', shareCopied: '链接已复制', shareCopyFailed: '复制失败，请手动复制地址栏链接。', formTitle: '发送采购询盘', formIntro: '提交后会保存到润乐多后台，我们会通过你选择的方式回复。', formName: '姓名', formCompany: '公司', formContact: '工作邮箱或 WhatsApp', formProduct: '关注的产品', formQuantity: '预计采购数量', formMarket: '目的市场 / 国家', formMessage: '补充说明', formChannel: '希望的回复方式', formChannelWhatsapp: 'WhatsApp', formChannelEmail: '邮箱', formSubmit: '提交询盘', formClose: '关闭', formMessageIntro: '润乐多官网采购询盘', formPageLabel: '页面' },
  en: { catalogCountLabel: 'products', searchPlaceholder: 'Search products or keywords', searchLabel: 'Search product catalogue', footerCatalog: 'Product catalogue', backToProducts: 'Back to products', backToTop: 'Back to top ↑', detailSpecsLabel: 'Specifications', productDetailsHeading: 'Product details', productSummaryFallback: () => 'Review the available product images and specifications. Contact Runledo for current wholesale terms.', netWeightLabel: 'Net weight', grossWeightLabel: 'Gross weight', languageSelectLabel: 'Select language', mainNavigationLabel: 'Main navigation', menuOpenLabel: 'Open menu', categoryFilterLabel: 'Filter product categories', chooseProductImage: 'Choose product image', viewProductImage: (index) => `View image ${index}`, quickContact: 'Quick contact', inquiryOpen: 'Send an enquiry', shareTitle: 'Share this page', shareLabel: 'Share on social media', shareFacebook: 'Share on Facebook', shareLinkedin: 'Share on LinkedIn', shareX: 'Share on X', shareWhatsapp: 'Share on WhatsApp', shareNative: 'More sharing options', shareCopy: 'Copy link', shareCopied: 'Link copied', shareCopyFailed: 'Could not copy. Copy the page address from your browser.', formTitle: 'Send a product enquiry', formIntro: 'Your enquiry is saved in our private inbox. We will use your selected channel to reply.', formName: 'Name', formCompany: 'Company', formContact: 'Work email or WhatsApp', formProduct: 'Product of interest', formQuantity: 'Estimated quantity', formMarket: 'Destination market / country', formMessage: 'Additional details', formChannel: 'Preferred reply channel', formChannelWhatsapp: 'WhatsApp', formChannelEmail: 'Email', formSubmit: 'Send enquiry', formClose: 'Close', formMessageIntro: 'Runledo website product enquiry', formPageLabel: 'Page' },
  ru: { catalogCountLabel: 'товаров', searchPlaceholder: 'Поиск товаров и ключевых слов', searchLabel: 'Поиск по каталогу', footerCatalog: 'Каталог продукции', backToProducts: 'Назад к каталогу', backToTop: 'Наверх ↑', detailSpecsLabel: 'Характеристики', productDetailsHeading: 'Описание товара', productSummaryFallback: (category) => `${category}: фотографии и доступные характеристики. Уточните оптовые условия у Runledo.`, netWeightLabel: 'Вес нетто', grossWeightLabel: 'Вес брутто', languageSelectLabel: 'Выбрать язык', mainNavigationLabel: 'Основная навигация', menuOpenLabel: 'Открыть меню', categoryFilterLabel: 'Фильтр категорий товаров', chooseProductImage: 'Выбрать изображение товара', viewProductImage: (index) => `Посмотреть изображение ${index}`, quickContact: 'Быстрая связь', inquiryOpen: 'Отправить запрос', shareTitle: 'Поделиться страницей', shareLabel: 'Поделиться в соцсетях', shareFacebook: 'Поделиться в Facebook', shareLinkedin: 'Поделиться в LinkedIn', shareX: 'Поделиться в X', shareWhatsapp: 'Поделиться в WhatsApp', shareNative: 'Другие способы', shareCopy: 'Скопировать ссылку', shareCopied: 'Ссылка скопирована', shareCopyFailed: 'Не удалось скопировать. Скопируйте адрес страницы в браузере.', formTitle: 'Запрос по продукции', formIntro: 'Запрос сохранится в панели Runledo. Мы ответим выбранным способом.', formName: 'Имя', formCompany: 'Компания', formContact: 'Рабочая почта или WhatsApp', formProduct: 'Интересующий товар', formQuantity: 'Ориентировочное количество', formMarket: 'Страна / рынок назначения', formMessage: 'Дополнительная информация', formChannel: 'Предпочтительный способ ответа', formChannelWhatsapp: 'WhatsApp', formChannelEmail: 'Электронную почту', formSubmit: 'Отправить запрос', formClose: 'Закрыть', formMessageIntro: 'Запрос с сайта Runledo', formPageLabel: 'Страница' },
  ar: { catalogCountLabel: 'منتج', searchPlaceholder: 'ابحث عن المنتجات أو الكلمات', searchLabel: 'البحث في الكتالوج', footerCatalog: 'كتالوج المنتجات', backToProducts: 'العودة إلى المنتجات', backToTop: 'العودة إلى الأعلى ↑', detailSpecsLabel: 'المواصفات', productDetailsHeading: 'تفاصيل المنتج', productSummaryFallback: (category) => `تصفح صور ${category} والمواصفات المتاحة. تواصل مع Runledo لمعرفة شروط الجملة.`, netWeightLabel: 'الوزن الصافي', grossWeightLabel: 'الوزن الإجمالي', languageSelectLabel: 'اختر اللغة', mainNavigationLabel: 'التنقل الرئيسي', menuOpenLabel: 'فتح القائمة', categoryFilterLabel: 'تصفية فئات المنتجات', chooseProductImage: 'اختر صورة المنتج', viewProductImage: (index) => `عرض الصورة ${index}`, quickContact: 'تواصل سريع', inquiryOpen: 'أرسل استفساراً', shareTitle: 'شارك هذه الصفحة', shareLabel: 'المشاركة على وسائل التواصل', shareFacebook: 'شارك على Facebook', shareLinkedin: 'شارك على LinkedIn', shareX: 'شارك على X', shareWhatsapp: 'شارك عبر WhatsApp', shareNative: 'خيارات مشاركة أخرى', shareCopy: 'نسخ الرابط', shareCopied: 'تم نسخ الرابط', shareCopyFailed: 'تعذر النسخ. انسخ عنوان الصفحة من المتصفح.', formTitle: 'استفسار عن المنتجات', formIntro: 'سيُحفظ استفسارك في لوحة Runledo وسنرد بالطريقة التي اخترتها.', formName: 'الاسم', formCompany: 'الشركة', formContact: 'البريد الإلكتروني للعمل أو WhatsApp', formProduct: 'المنتج المطلوب', formQuantity: 'الكمية التقديرية', formMarket: 'السوق / بلد الوجهة', formMessage: 'تفاصيل إضافية', formChannel: 'طريقة الرد المفضلة', formChannelWhatsapp: 'WhatsApp', formChannelEmail: 'البريد الإلكتروني', formSubmit: 'إرسال الاستفسار', formClose: 'إغلاق', formMessageIntro: 'استفسار من موقع Runledo', formPageLabel: 'الصفحة' },
  es: { catalogCountLabel: 'productos', searchPlaceholder: 'Buscar productos o palabras clave', searchLabel: 'Buscar en el catálogo', footerCatalog: 'Catálogo de productos', backToProducts: 'Volver al catálogo', backToTop: 'Volver arriba ↑', detailSpecsLabel: 'Especificaciones', productDetailsHeading: 'Detalles del producto', productSummaryFallback: (category) => `Explore imágenes y especificaciones disponibles de ${category.toLowerCase()}. Consulte a Runledo las condiciones mayoristas.`, netWeightLabel: 'Peso neto', grossWeightLabel: 'Peso bruto', languageSelectLabel: 'Seleccionar idioma', mainNavigationLabel: 'Navegación principal', menuOpenLabel: 'Abrir menú', categoryFilterLabel: 'Filtrar categorías de productos', chooseProductImage: 'Elegir imagen del producto', viewProductImage: (index) => `Ver imagen ${index}`, quickContact: 'Contacto rápido', inquiryOpen: 'Enviar consulta', shareTitle: 'Compartir esta página', shareLabel: 'Compartir en redes sociales', shareFacebook: 'Compartir en Facebook', shareLinkedin: 'Compartir en LinkedIn', shareX: 'Compartir en X', shareWhatsapp: 'Compartir por WhatsApp', shareNative: 'Más opciones para compartir', shareCopy: 'Copiar enlace', shareCopied: 'Enlace copiado', shareCopyFailed: 'No se pudo copiar. Copie la dirección desde el navegador.', formTitle: 'Consulta de productos', formIntro: 'La consulta se guardará en el panel de Runledo. Responderemos por el canal elegido.', formName: 'Nombre', formCompany: 'Empresa', formContact: 'Correo de trabajo o WhatsApp', formProduct: 'Producto de interés', formQuantity: 'Cantidad estimada', formMarket: 'Mercado / país de destino', formMessage: 'Detalles adicionales', formChannel: 'Canal de respuesta preferido', formChannelWhatsapp: 'WhatsApp', formChannelEmail: 'Correo electrónico', formSubmit: 'Enviar consulta', formClose: 'Cerrar', formMessageIntro: 'Consulta desde el sitio de Runledo', formPageLabel: 'Página' },
  fr: { catalogCountLabel: 'produits', searchPlaceholder: 'Rechercher des produits ou mots-clés', searchLabel: 'Rechercher dans le catalogue', footerCatalog: 'Catalogue produits', backToProducts: 'Retour au catalogue', backToTop: 'Haut de page ↑', detailSpecsLabel: 'Caractéristiques', productDetailsHeading: 'Détails du produit', productSummaryFallback: (category) => `Consultez les images et caractéristiques disponibles pour ${category.toLowerCase()}. Contactez Runledo pour les conditions de gros.`, netWeightLabel: 'Poids net', grossWeightLabel: 'Poids brut', languageSelectLabel: 'Choisir la langue', mainNavigationLabel: 'Navigation principale', menuOpenLabel: 'Ouvrir le menu', categoryFilterLabel: 'Filtrer les catégories', chooseProductImage: 'Choisir une image du produit', viewProductImage: (index) => `Voir l’image ${index}`, quickContact: 'Contact rapide', inquiryOpen: 'Envoyer une demande', shareTitle: 'Partager cette page', shareLabel: 'Partager sur les réseaux sociaux', shareFacebook: 'Partager sur Facebook', shareLinkedin: 'Partager sur LinkedIn', shareX: 'Partager sur X', shareWhatsapp: 'Partager sur WhatsApp', shareNative: 'Autres options de partage', shareCopy: 'Copier le lien', shareCopied: 'Lien copié', shareCopyFailed: 'Copie impossible. Copiez l’adresse depuis le navigateur.', formTitle: 'Demande de renseignements', formIntro: 'Votre demande sera enregistrée dans le panneau Runledo. Nous répondrons par le canal choisi.', formName: 'Nom', formCompany: 'Société', formContact: 'E-mail professionnel ou WhatsApp', formProduct: 'Produit recherché', formQuantity: 'Quantité estimée', formMarket: 'Marché / pays de destination', formMessage: 'Informations complémentaires', formChannel: 'Canal de réponse préféré', formChannelWhatsapp: 'WhatsApp', formChannelEmail: 'E-mail', formSubmit: 'Envoyer la demande', formClose: 'Fermer', formMessageIntro: 'Demande depuis le site Runledo', formPageLabel: 'Page' },
  de: { catalogCountLabel: 'Produkte', searchPlaceholder: 'Produkte oder Stichwörter suchen', searchLabel: 'Produktkatalog durchsuchen', footerCatalog: 'Produktkatalog', backToProducts: 'Zurück zum Katalog', backToTop: 'Nach oben ↑', detailSpecsLabel: 'Spezifikationen', productDetailsHeading: 'Produktdetails', productSummaryFallback: (category) => `Sehen Sie verfügbare Bilder und Angaben zu ${category.toLowerCase()}. Fragen Sie Runledo nach Großhandelsbedingungen.`, netWeightLabel: 'Nettogewicht', grossWeightLabel: 'Bruttogewicht', languageSelectLabel: 'Sprache wählen', mainNavigationLabel: 'Hauptnavigation', menuOpenLabel: 'Menü öffnen', categoryFilterLabel: 'Produktkategorien filtern', chooseProductImage: 'Produktbild auswählen', viewProductImage: (index) => `Bild ${index} ansehen`, quickContact: 'Schnellkontakt', inquiryOpen: 'Anfrage senden', shareTitle: 'Diese Seite teilen', shareLabel: 'In sozialen Medien teilen', shareFacebook: 'Auf Facebook teilen', shareLinkedin: 'Auf LinkedIn teilen', shareX: 'Auf X teilen', shareWhatsapp: 'Über WhatsApp teilen', shareNative: 'Weitere Freigabeoptionen', shareCopy: 'Link kopieren', shareCopied: 'Link kopiert', shareCopyFailed: 'Kopieren nicht möglich. Kopieren Sie die Adresse aus dem Browser.', formTitle: 'Produktanfrage senden', formIntro: 'Ihre Anfrage wird im Runledo-Backend gespeichert. Wir antworten über den gewählten Kanal.', formName: 'Name', formCompany: 'Unternehmen', formContact: 'Geschäftliche E-Mail oder WhatsApp', formProduct: 'Interessantes Produkt', formQuantity: 'Geschätzte Menge', formMarket: 'Zielmarkt / Zielland', formMessage: 'Weitere Angaben', formChannel: 'Bevorzugter Antwortkanal', formChannelWhatsapp: 'WhatsApp', formChannelEmail: 'E-Mail', formSubmit: 'Anfrage senden', formClose: 'Schließen', formMessageIntro: 'Produktanfrage über Runledo-Website', formPageLabel: 'Seite' }
};
const copy = Object.fromEntries(locales.map((locale) => [locale, {
  ...en,
  ...(locale === 'zh' ? zh : {}),
  ...(localeOverrides[locale] || {}),
  ...(localeAdditions.copy[locale] || {}),
  ...utilityCopy[locale],
  ...(localeAdditions.utility[locale] || {}),
  ...(bannerCopy[locale] || {}),
  ...(localeAdditions.banner[locale] || {}),
  ...editorialCopy[locale],
  ...(localeAdditions.editorial[locale] || {}),
  ...(localeAdditions.utility[locale]?.productSummaryFallback ? { productSummaryFallback: (category) => localeAdditions.utility[locale].productSummaryFallback.replace('{category}', category) } : {}),
  ...(localeAdditions.utility[locale]?.viewProductImage ? { viewProductImage: (index) => localeAdditions.utility[locale].viewProductImage.replace('{index}', String(index)) } : {}),
  brand: locale === 'zh' ? site.brandZh : site.brandEn,
  tagline: locale === 'zh' ? site.taglineZh : site.taglineEn
}]));
const escapeHtml = (value = '') => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const trimText = (value, max = 158) => {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
};
const safeJson = (value) => JSON.stringify(value, null, 2).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
function analyticsMarkup() {
  if (ga4MeasurementId) {
    return `<script>(function(w,d,id){if(w.location.hostname!=='sushiingredients.com')return;w.dataLayer=w.dataLayer||[];w.gtag=w.gtag||function(){w.dataLayer.push(arguments)};w.gtag('js',new Date());w.gtag('config',id,{send_page_view:true});var s=d.createElement('script');s.async=true;s.src='https://www.googletagmanager.com/gtag/js?id='+encodeURIComponent(id);d.head.appendChild(s)})(window,document,${safeJson(ga4MeasurementId)});</script>`;
  }
  if (gtmContainerId) {
    return `<script>(function(w,d,s,l,i){if(w.location.hostname!=='sushiingredients.com')return;w.__runledoGtm=true;w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!=='dataLayer'?'&l='+l:'';j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+encodeURIComponent(i)+dl;f.parentNode.insertBefore(j,f);})(window,document,'script','dataLayer',${safeJson(gtmContainerId)});</script>`;
  }
  return '';
}
const localizedPath = (locale, route) => `${localePrefixes[locale] || ''}${route}`;
const absolute = (route) => siteUrl ? `${siteUrl}${route.startsWith('/') ? route : `/${route}`}` : route;
const imageFor = (product) => product.image || '/assets/images/catalog-preview-01.svg';
function stripUnverifiedClaims(value) {
  return String(value || '')
    .replace(/\b(?:factory\s+(?:direct(?:\s+sale)?|price)|factories|factory|manufacturers?|halal|haccp|brcgs?|iso(?:\s*\d+)?|kosher|organic|fda|oem|odm|private\s+label)\b/gi, ' ')
    .replace(/\bcertif\w*\b/gi, ' ')
    .replace(/\s*[|｜]\s*(?:Runledo(?: Foods)?|润乐多(?:食品)?)\s*$/i, '')
    .replace(/\s+/g, ' ').replace(/\s+([,.;:])/g, '$1').replace(/([,;:])\s*([,.])/g, '$2').trim();
}
const containsRestrictedProductClaim = (value) => /\b(?:haccp|halal|brcgs?|iso(?:\s*\d+)?|kosher|organic|fda|oem|odm|private\s+label|certif\w*|factory|manufacturer|production\s+capacity)\b|认证|工厂|产能/i.test(String(value || ''));
const valueFor = (product, key, locale) => {
  const value = product[`${key}${locale === 'zh' ? 'Zh' : 'En'}`] || product[key] || '';
  return ['name', 'short', 'description', 'metaDescription', 'seoTitle', 'imageAlt', 'detailHtml'].includes(key) ? stripUnverifiedClaims(value) : value;
};
function trimSeoTitlePart(value, maxLength) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  if (text.length <= maxLength) return text;
  const limited = text.slice(0, maxLength);
  const boundary = limited.lastIndexOf(' ');
  return (boundary >= Math.floor(maxLength * 0.6) ? limited.slice(0, boundary) : limited).trim().replace(/[\s,;:|·–—-]+$/g, '');
}
function productSeoTitle(product, locale, brand) {
  const configured = locale === 'zh' || locale === 'en' ? valueFor(product, 'seoTitle', locale) : '';
  let titleSource = configured || valueFor(product, 'name', locale) || product.slug;
  titleSource = titleSource
    .replace(/\s*[|｜]\s*(?:Runledo(?: Foods)?|润乐多(?:食品)?)\s*$/i, '')
    .replace(/\b(?:factory\s+(?:direct(?:\s+sale)?|price)|factories|factory|manufacturers?|hot\s+(?:selling|sale|sell)|best\s+quality|high\s+quality|good\s+quality|top\s+quality|cheap\s+price|low\s+price|favorable\s+price|free\s+sample|20\d{2})\b/gi, ' ')
    .replace(/\b(?:HACCP|HALAL|BRCGS?|ISO(?:\s*\d+)?|KOSHER|ORGANIC|OEM|ODM|PRIVATE\s+LABEL)\b/gi, ' ')
    .replace(/\s+/g, ' ').trim();
  const suffix = locale === 'zh' ? `｜${brand}` : locale === 'ja' ? ` | ${brand} 商品カタログ` : locale === 'pt' ? ` | ${brand} Produtos` : ` | ${brand}`;
  return `${trimSeoTitlePart(titleSource, 60 - suffix.length)}${suffix}`;
}

const categoryTranslations = {
  'Bamboo Raw Materials': { ja: '竹製品', pt: 'Produtos de bambu' },
  'Bean Products': { ja: '豆製品', pt: 'Produtos de soja' },
  'Bean Snacks': { ja: '豆スナック', pt: 'Snacks de soja' },
  'Breadcrumbs': { ja: 'パン粉', pt: 'Pão ralado' },
  'Canned Vegetables': { ja: '缶詰野菜', pt: 'Legumes enlatados' },
  'Chilli Sauce': { ja: 'チリソース', pt: 'Molho de malagueta' },
  'Chopsticks': { ja: '箸', pt: 'Pauzinhos' },
  'Coarse Cereal Products': { ja: '穀物製品', pt: 'Cereais e grãos' },
  'Disposable Party Supplies Kits': { ja: '使い捨てパーティー用品', pt: 'Conjuntos descartáveis para festas' },
  'Dried Chili': { ja: '乾燥唐辛子', pt: 'Malagueta seca' },
  'Duck': { ja: '鴨肉', pt: 'Pato' },
  'Flour': { ja: '小麦粉', pt: 'Farinha' },
  'Frozen Vegetables': { ja: '冷凍野菜', pt: 'Legumes congelados' },
  'Green Tea': { ja: '緑茶', pt: 'Chá verde' },
  'Mayonnaise': { ja: 'マヨネーズ', pt: 'Maionese' },
  'Meat Snacks': { ja: '肉スナック', pt: 'Snacks de carne' },
  'Mixed Spices & Seasonings': { ja: 'ミックススパイス・調味料', pt: 'Misturas de especiarias e temperos' },
  'Monosodium Glutamate': { ja: 'グルタミン酸ナトリウム', pt: 'Glutamato monossódico' },
  'Mushrooms': { ja: 'きのこ', pt: 'Cogumelos' },
  'Octopus': { ja: 'タコ', pt: 'Polvo' },
  'Other Food & Beverage': { ja: 'その他の食品・飲料', pt: 'Outros alimentos e bebidas' },
  'Other Sauce': { ja: 'その他のソース', pt: 'Outros molhos' },
  'Preserved Vegetables': { ja: '漬物', pt: 'Legumes em conserva' },
  'Salad Sauce': { ja: 'サラダソース', pt: 'Molho para salada' },
  'Seafood Condiment': { ja: '魚介用調味料', pt: 'Condimentos para marisco' },
  'Seafood Snacks': { ja: '魚介スナック', pt: 'Snacks de marisco' },
  'Seaweed': { ja: '海藻', pt: 'Algas' },
  'Soy Sauce': { ja: '醤油', pt: 'Molho de soja' },
  'Sushi Tools': { ja: '寿司用具', pt: 'Utensílios para sushi' },
  'Vinegar': { ja: '酢', pt: 'Vinagre' },
  'fruit wine and rice wine': { ja: '果実酒・米酒', pt: 'Vinho de fruta e vinho de arroz' },
  'Noodles': { ja: '麺類', pt: 'Massas', ru: 'Лапша', ar: 'المعكرونة', es: 'Fideos', fr: 'Nouilles', de: 'Nudeln' },
  'Seaweed': { ja: '海藻', pt: 'Algas', ru: 'Морские водоросли', ar: 'الأعشاب البحرية', es: 'Algas', fr: 'Algues', de: 'Algen' },
  'Other Sauce': { ja: 'その他のソース', pt: 'Outros molhos', ru: 'Соусы', ar: 'الصلصات', es: 'Salsas', fr: 'Sauces', de: 'Saucen' },
  'Coarse Cereal Products': { ja: '穀物製品', pt: 'Cereais e grãos', ru: 'Крупы и зерновые', ar: 'الحبوب', es: 'Cereales', fr: 'Céréales', de: 'Getreideprodukte' },
  'Mushrooms': { ja: 'きのこ', pt: 'Cogumelos', ru: 'Грибы', ar: 'الفطر', es: 'Setas', fr: 'Champignons', de: 'Pilze' },
  'Preserved Vegetables': { ja: '漬物', pt: 'Legumes em conserva', ru: 'Маринованные овощи', ar: 'خضروات محفوظة', es: 'Verduras en conserva', fr: 'Légumes marinés', de: 'Eingelegtes Gemüse' },
  'Soy Sauce': { ja: '醤油', pt: 'Molho de soja', ru: 'Соевый соус', ar: 'صلصة الصويا', es: 'Salsa de soja', fr: 'Sauce soja', de: 'Sojasauce' },
  'Chilli Sauce': { ja: 'チリソース', pt: 'Molho de malagueta', ru: 'Острые соусы', ar: 'صلصات حارة', es: 'Salsas picantes', fr: 'Sauces pimentées', de: 'Chilisaucen' },
  'Mixed Spices & Seasonings': { ja: 'ミックススパイス・調味料', pt: 'Misturas de especiarias e temperos', ru: 'Специи и приправы', ar: 'التوابل والبهارات', es: 'Especias y condimentos', fr: 'Épices et assaisonnements', de: 'Gewürze und Würzmischungen' }
};
const categoryForProduct = (product, locale) => {
  const english = product.categoryEn || product.category || '';
  if (locale === 'zh') return product.categoryZh || english;
  return categoryTranslations[english]?.[locale] || english;
};
const isCatalogueDescription = (text = '') => /product listing from Runledo Foods|润乐多.{0,20}产品。浏览商品图片、商品描述与可用规格|了解润乐多.*产品「.*」的图片、商品描述与可用规格|quick\s+details|item\s+upper\s+limit\s+unit|product\s+type\s*[:：]|certification\s*[:：]|minimum\s+order\s+quantity\s*[:：]|\bMOQ\s*[:：]|^\s*\d+(?:\.\d+)?\s*(?:g|kg|ml|l)\s*[*×x/]\s*\d+/i.test(text);
function productSummary(product, locale) {
  const supplied = valueFor(product, 'short', locale) || valueFor(product, 'description', locale);
  if (supplied && !isCatalogueDescription(supplied)) return supplied;
  return copy[locale].productSummaryFallback(categoryForProduct(product, locale) || copy[locale].productsTitle);
}
const whatsappUrl = (message = '') => `https://wa.me/${encodeURIComponent(site.whatsappNumber)}${message ? `?text=${encodeURIComponent(message)}` : ''}`;
const emailUrl = (subject = '', body = '') => {
  const query = [subject ? `subject=${encodeURIComponent(subject)}` : '', body ? `body=${encodeURIComponent(body)}` : ''].filter(Boolean).join('&');
  return `mailto:${site.email}${query ? `?${query}` : ''}`;
};
const homeLabel = (locale) => locale === 'zh' ? '首页' : locale === 'en' ? 'Home' : locale === 'ja' ? 'ホーム' : locale === 'pt' ? 'Início' : locale === 'ar' ? 'الرئيسية' : locale === 'ru' ? 'Главная' : locale === 'es' ? 'Inicio' : locale === 'fr' ? 'Accueil' : 'Startseite';

function normalizeProduct(product) {
  const slug = String(product.slug || product.id || '').toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/(?:^|-)(?:factory-(?:direct(?:-sale)?|price)|factories|factory|manufacturers?|halal|haccp|brcgs?|iso(?:-\d+)?|kosher|organic|fda|oem|odm|private-label|certified|certificated|certification)(?=-|$)/g, '-')
    .replace(/-+/g, '-').replace(/^-|-$/g, '');
  if (!slug) throw new Error(`Product is missing a URL-safe slug: ${product.nameEn || product.nameZh || '(unnamed)'}`);
  return { ...product, slug, id: String(product.id || slug), image: imageFor(product), specifications: Array.isArray(product.specifications) ? product.specifications : [] };
}

const products = mergeProductCatalog(sourceProducts, cms).map(normalizeProduct);
const seenSlugs = new Set();
for (const product of products) {
  if (seenSlugs.has(product.slug)) throw new Error(`Duplicate product slug: ${product.slug}`);
  seenSlugs.add(product.slug);
}
const isPreviewProduct = (product) => product.source === 'demo' || product.indexable === false;
const previewCatalogue = products.length > 0 && products.every(isPreviewProduct);
const hasPreviewProducts = products.some(isPreviewProduct);
const featuredProducts = (site.featuredProductSlugs || []).map((slug) => products.find((product) => product.slug === slug)).filter(Boolean);
const homeProducts = featuredProducts.length ? featuredProducts : products.slice(0, 3);
const heroProduct = homeProducts.find((product) => /rice vermicelli/i.test(product.nameEn || '')) || products.find((product) => /rice vermicelli/i.test(product.nameEn || '')) || homeProducts[0] || products[0];

function routeForProduct(product) { return `/products/${product.slug}/`; }
function categoryOptions(locale) {
  return [...new Set(products.map((product) => categoryForProduct(product, locale)).filter(Boolean))];
}

function groupCopy(locale, group) {
  return localeAdditions.groups[group.slug]?.[locale] || group.copy[locale] || group.copy.en;
}

function productsForGroup(group) {
  const categories = new Set(group.categorySlugs || []);
  const terms = (group.matchTerms || []).map((term) => term.toLocaleLowerCase());
  return products.filter((product) => {
    if (categories.has(product.categorySlug)) return true;
    const sourceText = [
      product.nameEn, product.categoryEn, product.keywords, product.shortEn, product.descriptionEn
    ].flat().filter(Boolean).join(' ').toLocaleLowerCase();
    return terms.some((term) => sourceText.includes(term));
  });
}

function homeCategories() {
  return productGroups.map((group) => {
    const groupProducts = productsForGroup(group);
    return { slug: group.slug, category: groupCopy('en', group).name, count: groupProducts.length, image: groupProducts[0]?.image || '/assets/images/catalog-preview-01.svg' };
  });
}

function renderHeader(locale, currentPath) {
  const t = copy[locale];
  const productPath = localizedPath(locale, '/products/');
  const aboutPath = localizedPath(locale, '/about/');
  const faqPath = localizedPath(locale, '/faq/');
  const newsPath = localizedPath(locale, '/news/');
  const contactPath = localizedPath(locale, '/contact/');
  const active = (route) => currentPath === route || (route !== '/' && currentPath.startsWith(route));
  const languageOptions = locales.map((option) => `<option value="${localizedPath(option, currentPath)}"${option === locale ? ' selected' : ''}>${localeNames[option]}</option>`).join('');
  return `
    <div class="topline"><div class="container topline-inner"><span>${escapeHtml(t.tagline || t.topLine)}</span><span class="topline-note">${escapeHtml(t.toplineNote)}</span></div></div>
    <header class="site-header"><div class="container header-inner">
      <a class="brand" href="${localizedPath(locale, '/')}" aria-label="${escapeHtml(t.brand)} home"><span class="brand-symbol" aria-hidden="true">润</span><span class="brand-copy"><span class="brand-name">${escapeHtml(t.brand)}</span><span class="brand-latin">RUNLEDO FOODS</span></span></a>
      <nav class="main-nav" data-main-nav aria-label="${t.mainNavigationLabel}">
        <a href="${localizedPath(locale, '/')}"${active('/') ? ' aria-current="page"' : ''}>${homeLabel(locale)}</a>
        <a href="${productPath}"${active('/products/') ? ' aria-current="page"' : ''}>${t.navProducts}</a>
        <a href="${aboutPath}"${active('/about/') ? ' aria-current="page"' : ''}>${t.navAbout}</a>
        <a href="${newsPath}"${active('/news/') ? ' aria-current="page"' : ''}>${t.navNews}</a>
        <a href="${faqPath}"${active('/faq/') ? ' aria-current="page"' : ''}>${t.navFaq}</a>
        <a href="${contactPath}"${active('/contact/') ? ' aria-current="page"' : ''}>${t.navContact}</a>
      </nav>
      <div class="header-actions"><label class="language-picker"><span class="visually-hidden">${t.languageSelectLabel}</span><select data-language-select aria-label="${t.languageSelectLabel}">${languageOptions}</select></label><a class="button button-primary" href="${contactPath}">${t.contactButton}<span class="arrow" aria-hidden="true">↗</span></a><button class="menu-toggle" type="button" data-menu-toggle aria-expanded="false" aria-label="${t.menuOpenLabel}"><svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M3 6h14M3 10h14M3 14h14" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg></button></div>
    </div></header>`;
}

function renderFooter(locale, route, title) {
  const t = copy[locale];
  const pageUrl = absolute(localizedPath(locale, route));
  const encodedUrl = encodeURIComponent(pageUrl);
  const encodedTitle = encodeURIComponent(title);
  const socialLinks = [
    { label: t.shareFacebook, glyph: 'f', href: `https://www.facebook.com/sharer/sharer.php?u=${encodedUrl}` },
    { label: t.shareLinkedin, glyph: 'in', href: `https://www.linkedin.com/sharing/share-offsite/?url=${encodedUrl}` },
    { label: t.shareX, glyph: 'X', href: `https://twitter.com/intent/tweet?url=${encodedUrl}&text=${encodedTitle}` },
    { label: t.shareWhatsapp, glyph: 'wa', href: `https://wa.me/?text=${encodeURIComponent(`${title} ${pageUrl}`)}` }
  ].map(({ label, glyph, href }) => `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer" aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}"><span aria-hidden="true">${glyph}</span></a>`).join('');
  return `<footer class="site-footer"><div class="container footer-main">
    <div class="footer-brand"><a class="brand" href="${localizedPath(locale, '/')}"><span class="brand-symbol" aria-hidden="true">润</span><span class="brand-copy"><span class="brand-name">${escapeHtml(t.brand)}</span><span class="brand-latin">RUNLEDO FOODS</span></span></a><p>${t.footerAbout}</p></div>
    <div class="footer-col"><h2>${t.footerExplore}</h2><a href="${localizedPath(locale, '/')}">${homeLabel(locale)}</a><a href="${localizedPath(locale, '/products/')}">${t.footerCatalog || t.navProducts}</a><a href="${localizedPath(locale, '/about/')}">${t.navAbout}</a><a href="${localizedPath(locale, '/news/')}">${t.navNews}</a><a href="${localizedPath(locale, '/photography/')}">${t.navPhotography}</a><a href="${localizedPath(locale, '/faq/')}">${t.footerFaq}</a></div>
    <div class="footer-col"><h2>${t.footerConnect}</h2><a href="${whatsappUrl(t.whatsappSubject)}" target="_blank" rel="noopener noreferrer">WhatsApp · ${escapeHtml(site.whatsappDisplay)} ↗</a><a href="${emailUrl()}">${escapeHtml(site.email)}</a><a href="${localizedPath(locale, '/contact/')}">${t.navContact}</a></div>
    <div class="footer-col footer-share"><h2>${t.shareTitle}</h2><div class="share-buttons" aria-label="${escapeHtml(t.shareLabel)}">${socialLinks}<button type="button" class="share-action share-native" data-native-share hidden aria-label="${escapeHtml(t.shareNative)}" title="${escapeHtml(t.shareNative)}"><span aria-hidden="true">↗</span></button><button type="button" class="share-action" data-share-copy data-share-url="${escapeHtml(pageUrl)}" data-copied-label="${escapeHtml(t.shareCopied)}" data-copy-failed-label="${escapeHtml(t.shareCopyFailed)}" aria-label="${escapeHtml(t.shareCopy)}" title="${escapeHtml(t.shareCopy)}"><span aria-hidden="true">⧉</span></button></div><p class="share-status" data-share-status aria-live="polite"></p></div>
  </div><div class="container footer-bottom"><p>© <span data-current-year></span> ${t.footerCopyright}</p><a class="back-to-top" href="#top">${t.backToTop}</a></div></footer>`;
}

function renderContactTools(locale, route, title) {
  const t = copy[locale];
  const contactPath = localizedPath(locale, '/contact/');
  const productTitle = route.startsWith('/products/') ? title : '';
  const icons = {
    whatsapp: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.4 11.8a8.3 8.3 0 0 1-12.3 7.3L3.4 20l1-4.5a8.3 8.3 0 1 1 16-3.7Z"/><path d="M9 8.4c.2-.4.4-.4.7-.4h.5c.2 0 .4.1.5.4l.7 1.7c.1.2.1.4 0 .5l-.5.6c-.2.2-.2.4-.1.6.5.9 1.2 1.6 2.1 2 .2.1.4.1.6-.1l.7-.8c.2-.2.4-.2.6-.1l1.6.8c.3.1.4.3.3.6-.1.5-.4 1-.8 1.3-.5.4-1.2.5-1.8.4-1-.2-2.2-.8-3.3-1.8-1.1-1-1.9-2.2-2.2-3.3-.2-.8 0-1.6.4-2.1Z"/></svg>',
    email: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5.5" width="17" height="13" rx="1"/><path d="m4.5 7 7.5 6 7.5-6"/></svg>',
    inquiry: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3.5h7l4 4v13H7a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2Z"/><path d="M14 3.5v4h4M8.5 12h7M8.5 15.5h7"/></svg>'
  };
  const inquiryButton = staticOnly ? '' : `<button type="button" class="contact-tool contact-tool-inquiry" data-inquiry-open data-fallback-href="${contactPath}" aria-label="${escapeHtml(t.inquiryOpen)}" title="${escapeHtml(t.inquiryOpen)}">${icons.inquiry}<span>${t.inquiryOpen}</span></button>`;
  const whatsapp = `<a class="contact-tool contact-tool-whatsapp" href="${whatsappUrl(t.whatsappSubject)}" target="_blank" rel="noopener noreferrer" aria-label="${escapeHtml(t.contactWhatsapp)}" title="${escapeHtml(t.contactWhatsapp)}">${icons.whatsapp}<span>${t.contactWhatsapp}</span></a>`;
  const email = `<a class="contact-tool contact-tool-email" href="${emailUrl(t.whatsappSubject)}" aria-label="${escapeHtml(t.contactEmail)}" title="${escapeHtml(t.contactEmail)}">${icons.email}<span>${t.contactEmail}</span></a>`;
  const inquiryDialog = staticOnly ? '' : `<dialog class="inquiry-dialog" data-inquiry-dialog aria-labelledby="inquiry-title"><form class="inquiry-form" data-inquiry-form data-product-title="${escapeHtml(productTitle)}" data-whatsapp-number="${escapeHtml(site.whatsappNumber)}" data-email-address="${escapeHtml(site.email)}" data-page-url="${escapeHtml(absolute(localizedPath(locale, route)))}" data-message-intro="${escapeHtml(t.formMessageIntro)}" data-page-label="${escapeHtml(t.formPageLabel)}">
    <div class="inquiry-heading"><div><p class="eyebrow">${escapeHtml(t.quickContact)}</p><h2 id="inquiry-title">${escapeHtml(t.formTitle)}</h2><p>${escapeHtml(t.formIntro)}</p></div><button class="inquiry-close" type="button" data-inquiry-close aria-label="${escapeHtml(t.formClose)}">×</button></div>
    <div class="inquiry-trap" aria-hidden="true"><label>Leave this field empty<input name="website" tabindex="-1" autocomplete="off"></label></div>
    <div class="inquiry-fields">
      <label>${escapeHtml(t.formName)}<input name="name" autocomplete="name" maxlength="100"></label>
      <label>${escapeHtml(t.formCompany)}<input name="company" autocomplete="organization" maxlength="140"></label>
      <label>${escapeHtml(t.formContact)}<input name="contact" autocomplete="email" maxlength="180" pattern="[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}|\\+?[0-9][0-9(). -]{5,}[0-9]" title="${escapeHtml(t.formContact)}" required></label>
      <label>${escapeHtml(t.formProduct)}<input name="product" value="${escapeHtml(productTitle)}" maxlength="180" required></label>
      <label>${escapeHtml(t.formQuantity)}<input name="quantity" maxlength="100"></label>
      <label>${escapeHtml(t.formMarket)}<input name="market" autocomplete="country-name" maxlength="120"></label>
      <label class="inquiry-message">${escapeHtml(t.formMessage)}<textarea name="message" rows="3" maxlength="1200"></textarea></label>
      <label class="inquiry-channel">${escapeHtml(t.formChannel)}<select name="channel"><option value="whatsapp">${escapeHtml(t.formChannelWhatsapp)}</option><option value="email">${escapeHtml(t.formChannelEmail)}</option></select></label>
    </div>
    <p class="inquiry-form-status" data-inquiry-status role="status" aria-live="polite"></p><div class="inquiry-actions"><button class="button button-primary" type="submit">${escapeHtml(t.formSubmit)}<span aria-hidden="true">↗</span></button><button class="button button-quiet" type="button" data-inquiry-close>${escapeHtml(t.formClose)}</button></div>
  </form></dialog>`;
  return `<aside class="floating-contact" aria-label="${escapeHtml(t.quickContact)}">${whatsapp}${email}${inquiryButton}</aside>
  <nav class="mobile-contact-bar" aria-label="${escapeHtml(t.quickContact)}">${whatsapp}${email}${inquiryButton}</nav>
  ${inquiryDialog}`;
}

function renderLayout({ locale, title, description, route, body, schema = [], noindex = false, ogImage = '', preloadImage = '' }) {
  title = trimSeoTitlePart(title, 60);
  const pagePath = localizedPath(locale, route);
  const canonicalUrl = siteUrl ? absolute(pagePath) : '';
  const imageUrl = ogImage ? (siteUrl && ogImage.startsWith('/') ? absolute(ogImage) : ogImage) : '';
  const preloadUrl = preloadImage ? (siteUrl && preloadImage.startsWith('/') ? absolute(preloadImage) : preloadImage) : '';
  const hreflangs = locales.map((option) => `<link rel="alternate" hreflang="${option === 'zh' ? 'zh-CN' : option}" href="${escapeHtml(absolute(localizedPath(option, route)))}">`).join('');
  const metadata = [
    `<meta name="description" content="${escapeHtml(trimText(description, 160))}">`,
    `<meta name="robots" content="${noindex ? 'noindex,nofollow' : 'index,follow'}">`,
    `<meta property="og:type" content="${route.startsWith('/products/') ? 'product' : 'website'}">`,
    `<meta property="og:site_name" content="${escapeHtml(site.brandEn)}">`,
    `<meta property="og:title" content="${escapeHtml(title)}">`,
    `<meta property="og:description" content="${escapeHtml(trimText(description, 200))}">`,
    `<meta property="og:locale" content="${localeOgCodes[locale]}">`,
    `<meta name="twitter:card" content="${imageUrl ? 'summary_large_image' : 'summary'}">`,
    `<meta name="twitter:title" content="${escapeHtml(title)}">`,
    `<meta name="twitter:description" content="${escapeHtml(trimText(description, 200))}">`,
    imageUrl ? `<meta property="og:image" content="${escapeHtml(imageUrl)}"><meta name="twitter:image" content="${escapeHtml(imageUrl)}">` : '',
    canonicalUrl ? `<link rel="canonical" href="${escapeHtml(canonicalUrl)}">${hreflangs}<link rel="alternate" hreflang="x-default" href="${escapeHtml(absolute(localizedPath('en', route)))}">` : ''
  ].filter(Boolean).join('\n    ');
  const schemaData = Array.isArray(schema) ? (schema.length === 1 ? schema[0] : schema) : schema;
  const ldJson = schemaData && (Array.isArray(schemaData) ? schemaData.length > 0 : Object.keys(schemaData).length > 0) ? `<script type="application/ld+json">${safeJson(schemaData)}</script>` : '';
  return `<!doctype html>
<html lang="${localeCodes[locale]}"${locale === 'ar' ? ' dir="rtl"' : ''}>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#f5f4ed">
  <title>${escapeHtml(title)}</title>
  ${preloadUrl ? `<link rel="preload" as="image" href="${escapeHtml(preloadUrl)}" fetchpriority="high">` : ''}
  ${metadata}
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link rel="stylesheet" href="/assets/styles.css">
  <link rel="icon" type="image/svg+xml" href="/assets/mark.svg">
  ${ldJson}
  ${analyticsMarkup()}
</head>
<body id="top">
  ${renderHeader(locale, route)}
  <main>${body}</main>
  ${renderFooter(locale, route, title)}
  ${renderContactTools(locale, route, title)}
  <script src="/assets/site.js" defer></script>
</body>
</html>`;
}

function breadcrumbSchema(locale, items) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map(({ name, route }, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name,
      item: absolute(localizedPath(locale, route))
    }))
  };
}

function postalAddressSchema() {
  return {
    '@type': 'PostalAddress',
    streetAddress: site.addressStreetEn,
    addressLocality: 'Qingdao',
    addressCountry: 'CN'
  };
}

function card(product, locale) {
  const t = copy[locale];
  const title = valueFor(product, 'name', locale) || product.slug;
  const category = categoryForProduct(product, locale) || (locale === 'zh' ? '食品与餐饮' : 'Food & dining');
  const summary = productSummary(product, locale);
  const alt = valueFor(product, 'imageAlt', locale) || title;
  const route = localizedPath(locale, routeForProduct(product));
  const search = [title, category, summary, product.id].filter(Boolean).join(' ');
  return `<article class="product-card" data-product-card data-category="${escapeHtml(category)}" data-search="${escapeHtml(search)}">
    <a class="product-card-link" href="${route}" aria-label="${escapeHtml(`${t.details}: ${title}`)}">
      <div class="product-image"><img src="${escapeHtml(product.image)}" alt="${escapeHtml(alt)}" loading="lazy"><span class="product-card-image-label">${isPreviewProduct(product) ? t.previewTag : escapeHtml(category)}</span></div>
      <div class="product-details"><div class="product-meta"><span>${escapeHtml(category)}</span><span class="dot" aria-hidden="true"></span><span>${isPreviewProduct(product) ? t.previewTag : t.productRecord}</span></div><h3 dir="auto">${escapeHtml(title)}</h3><p dir="auto">${escapeHtml(summary)}</p><div class="product-link-row"><span>${t.details}</span><span aria-hidden="true">↗</span></div></div>
    </a>
  </article>`;
}

function renderPreviewNotice(locale) {
  if (!hasPreviewProducts) return '';
  const label = locale === 'zh' ? '目录样例' : locale === 'ja' ? 'カタログのプレビュー' : locale === 'pt' ? 'Pré-visualização do catálogo' : 'Catalogue preview';
  return `<div class="preview-note"><div class="container"><strong>${label}</strong><span>${copy[locale].catalogNotice}</span></div></div>`;
}

const publishedNews = () => cms.news.filter((item) => item.published !== false).sort((a, b) => String(b.publishedAt || '').localeCompare(String(a.publishedAt || '')));
const editorialValue = (item, field, locale) => (locale === 'zh' ? item[`${field}Zh`] : item[`${field}En`]) || item[`${field}En`] || item[`${field}Zh`] || '';
const editorialInline = (value) => escapeHtml(value)
  .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  .replace(/\[([^\]]+)\]\((\/[a-z0-9/_-]+\/?)\)/gi, '<a href="$2">$1</a>');
function editorialBody(value) {
  const output = [];
  let paragraph = [];
  let list = [];
  const flushParagraph = () => {
    if (paragraph.length) output.push(`<p>${paragraph.map(editorialInline).join('<br>')}</p>`);
    paragraph = [];
  };
  const flushList = () => {
    if (list.length) output.push(`<ul>${list.map((item) => `<li>${editorialInline(item)}</li>`).join('')}</ul>`);
    list = [];
  };
  for (const rawLine of String(value || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) { flushParagraph(); flushList(); continue; }
    const heading = line.match(/^(#{2,3})\s+(.+)$/);
    if (heading) {
      flushParagraph(); flushList();
      const level = heading[1].length;
      output.push(`<h${level}>${editorialInline(heading[2])}</h${level}>`);
      continue;
    }
    const item = line.match(/^[-*]\s+(.+)$/);
    if (item) { flushParagraph(); list.push(item[1]); continue; }
    flushList();
    paragraph.push(line);
  }
  flushParagraph();
  flushList();
  return output.join('');
}
function newsMetaTitle(title, locale) {
  const suffix = locale === 'zh' ? '｜润乐多食品' : ' | Runledo Foods';
  return `${trimSeoTitlePart(title, 60 - suffix.length)}${suffix}`;
}

function renderPhotoGrid(items, locale) {
  const t = copy[locale];
  return items.map((item) => {
    const title = editorialValue(item, 'title', locale);
    const alt = editorialValue(item, 'alt', locale) || title || t.photoHeading;
    return `<figure class="photo-card"><img src="${escapeHtml(item.image)}" alt="${escapeHtml(alt)}" loading="lazy"><figcaption>${title ? escapeHtml(title) : ''}</figcaption></figure>`;
  }).join('');
}

function renderNewsCards(items, locale) {
  const t = copy[locale];
  return items.map((item) => {
    const title = editorialValue(item, 'title', locale);
    const summary = editorialValue(item, 'summary', locale);
    const image = item.image ? `<img src="${escapeHtml(item.image)}" alt="${escapeHtml(title)}" loading="lazy">` : '';
    return `<article class="news-card">${image}<div class="news-card-copy"><time datetime="${escapeHtml(item.publishedAt || '')}">${escapeHtml(item.publishedAt || '')}</time><h3>${escapeHtml(title)}</h3><p>${escapeHtml(summary)}</p><a class="text-link" href="${localizedPath(locale, `/news/${item.slug}/`)}">${t.readStory}<span aria-hidden="true">↗</span></a></div></article>`;
  }).join('');
}

function renderNewsIndex(locale) {
  const t = copy[locale];
  const route = '/news/';
  const articles = publishedNews();
  const cards = articles.length ? `<div class="news-grid">${renderNewsCards(articles, locale)}</div>` : `<p class="empty-state is-visible">${t.newsEmpty}</p>`;
  const body = `<section class="container page-intro"><div class="breadcrumbs"><a href="${localizedPath(locale, '/')}">${homeLabel(locale)}</a><span>/</span><span>${t.navNews}</span></div><div class="page-heading"><p class="eyebrow">${t.navNews}</p><h1>${t.newsHeading}</h1><p>${t.newsIntro}</p></div></section><section class="container section editorial-section">${cards}</section>`;
  const schema = [
    { '@context': 'https://schema.org', '@type': 'CollectionPage', name: t.newsHeading, description: t.newsIntro },
    breadcrumbSchema(locale, [{ name: homeLabel(locale), route: '/' }, { name: t.navNews, route }])
  ];
  return renderLayout({ locale, route, title: `${t.newsHeading} | ${site.brandEn}`, description: t.newsIntro, body, schema });
}

function renderNewsDetail(article, locale) {
  const t = copy[locale];
  const route = `/news/${article.slug}/`;
  const title = editorialValue(article, 'title', locale);
  const summary = editorialValue(article, 'summary', locale) || title;
  const image = article.image ? `<img class="news-hero-image" src="${escapeHtml(article.image)}" alt="${escapeHtml(title)}" fetchpriority="high">` : '';
  const articleCta = `<aside class="article-cta"><div><p class="eyebrow">${t.ctaEyebrow}</p><h2>${t.ctaTitle}</h2><p>${t.ctaBody}</p></div><a class="button button-primary" href="${localizedPath(locale, '/contact/')}">${t.contactButton}<span class="arrow" aria-hidden="true">↗</span></a></aside>`;
  const body = `<section class="container page-intro"><div class="breadcrumbs"><a href="${localizedPath(locale, '/')}">${homeLabel(locale)}</a><span>/</span><a href="${localizedPath(locale, '/news/')}">${t.navNews}</a><span>/</span><span>${escapeHtml(title)}</span></div><article class="article-page">${image}<p class="eyebrow"><time datetime="${escapeHtml(article.publishedAt || '')}">${escapeHtml(article.publishedAt || '')}</time></p><h1>${escapeHtml(title)}</h1><p class="article-summary">${escapeHtml(summary)}</p><div class="article-body">${editorialBody(editorialValue(article, 'body', locale) || summary)}</div>${articleCta}</article></section>`;
  const schema = [
    { '@context': 'https://schema.org', '@type': 'Article', headline: title, description: summary, datePublished: article.publishedAt || '', author: { '@type': 'Organization', name: site.companyNameEn }, publisher: { '@type': 'Organization', name: site.companyNameEn }, ...(article.image ? { image: siteUrl ? absolute(article.image) : article.image } : {}), ...(siteUrl ? { mainEntityOfPage: absolute(localizedPath(locale, route)) } : {}) },
    breadcrumbSchema(locale, [{ name: homeLabel(locale), route: '/' }, { name: t.navNews, route: '/news/' }, { name: title, route }])
  ];
  return renderLayout({ locale, route, title: newsMetaTitle(title, locale), description: summary, body, schema, ogImage: article.image || '', preloadImage: article.image || '' });
}

function renderPhotography(locale) {
  const t = copy[locale];
  const route = '/photography/';
  const photos = cms.photography;
  const gallery = photos.length ? `<div class="photo-grid">${renderPhotoGrid(photos, locale)}</div>` : `<p class="empty-state is-visible">${t.photoEmpty}</p>`;
  const body = `<section class="container page-intro"><div class="breadcrumbs"><a href="${localizedPath(locale, '/')}">${homeLabel(locale)}</a><span>/</span><span>${t.navPhotography}</span></div><div class="page-heading"><p class="eyebrow">${t.navPhotography}</p><h1>${t.photoHeading}</h1><p>${t.photoIntro}</p></div></section><section class="container section editorial-section">${gallery}</section>`;
  const schema = [
    { '@context': 'https://schema.org', '@type': 'ImageGallery', name: t.photoHeading, description: t.photoIntro },
    breadcrumbSchema(locale, [{ name: homeLabel(locale), route: '/' }, { name: t.navPhotography, route }])
  ];
  return renderLayout({ locale, route, title: `${t.photoHeading} | ${site.brandEn}`, description: t.photoIntro, body, schema });
}

function renderHome(locale) {
  const t = copy[locale];
  const bannerImages = cms.banners.map((banner, index) => ({
    src: banner.image,
    alt: locale === 'zh' ? banner.altZh || t.bannerImageAlt[index] || banner.altEn : banner.altEn || t.bannerImageAlt[index] || banner.altZh,
    label: locale === 'zh' ? banner.labelZh || t.bannerSlideLabels[index] || banner.labelEn : banner.labelEn || t.bannerSlideLabels[index] || banner.labelZh
  }));
  const slides = bannerImages.map(({ src, alt, label }, index) => `<div class="hero-carousel-slide${index === 0 ? ' is-active' : ''}" data-banner-slide role="group" aria-roledescription="slide" aria-label="${escapeHtml(label)}" aria-hidden="${index === 0 ? 'false' : 'true'}"><img class="hero-carousel-image" src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" ${index === 0 ? 'fetchpriority="high"' : 'loading="lazy"'}></div>`).join('');
  const dots = bannerImages.map(({ label }, index) => `<button class="hero-carousel-dot${index === 0 ? ' is-active' : ''}" type="button" data-banner-to="${index}" aria-label="${escapeHtml(label)}" aria-current="${index === 0 ? 'true' : 'false'}"><span class="visually-hidden">${escapeHtml(label)}</span></button>`).join('');
  const hero = `<section class="hero-carousel" data-banner-carousel data-banner-pause-label="${escapeHtml(t.bannerPause)}" data-banner-play-label="${escapeHtml(t.bannerPlay)}" role="region" aria-roledescription="carousel" aria-label="${escapeHtml(t.bannerCarouselLabel)}"><div class="hero-carousel-slides">${slides}</div><div class="hero-carousel-shade" aria-hidden="true"></div><div class="container hero-carousel-content"><div class="hero-carousel-copy"><p class="eyebrow">${t.homeEyebrow}</p><h1>${t.homeTitle}</h1><p class="hero-deck">${t.homeDeck}</p><div class="hero-actions"><a class="button button-primary" href="${localizedPath(locale, '/products/')}">${t.browseProducts}<span class="arrow" aria-hidden="true">↗</span></a><a class="button button-outline" href="${whatsappUrl(t.whatsappSubject)}" target="_blank" rel="noopener noreferrer">${t.contactSales}<span class="arrow" aria-hidden="true">↗</span></a></div><p class="hero-footnote">${t.toplineNote}</p></div></div><div class="container hero-carousel-controls"><div class="hero-carousel-dots" role="group" aria-label="${escapeHtml(t.bannerCarouselLabel)}">${dots}</div><div class="hero-carousel-buttons"><span class="hero-carousel-counter" data-banner-counter aria-hidden="true">01 / 03</span><button class="hero-carousel-control" type="button" data-banner-prev aria-label="${escapeHtml(t.bannerPrevious)}">←</button><button class="hero-carousel-control hero-carousel-toggle" type="button" data-banner-toggle aria-pressed="false" aria-label="${escapeHtml(t.bannerPause)}"><span aria-hidden="true">Ⅱ</span></button><button class="hero-carousel-control" type="button" data-banner-next aria-label="${escapeHtml(t.bannerNext)}">→</button></div></div></section>`;
  const proof = `<section class="container proof-strip" aria-label="${escapeHtml(t.approachEyebrow)}"><div><strong>${escapeHtml(t.aboutCard2Title)}</strong><span>${escapeHtml(t.aboutCard2Text)}</span></div><div><strong>${escapeHtml(t.aboutCard1Title)}</strong><span>${escapeHtml(t.aboutCard1Text)}</span></div><div><strong>${escapeHtml(t.aboutCard3Title)}</strong><span>${escapeHtml(t.aboutCard3Text)}</span></div></section>`;
  const categories = homeCategories(locale).map((item, index) => `<a class="category-tile category-tile-${index + 1}" href="${localizedPath(locale, `/products/${item.slug}/`)}"><img src="${escapeHtml(item.image)}" alt="" loading="lazy"><span class="category-overlay"><strong>${escapeHtml(groupCopy(locale, productGroups[index]).name)}</strong><small>${item.count} ${t.catalogCountLabel}</small></span><span class="category-arrow" aria-hidden="true">↗</span></a>`).join('');
  const categorySection = `<section class="container section category-section"><div class="section-heading"><div><p class="eyebrow">${t.categoryEyebrow}</p><h2>${t.categoryTitle}</h2></div><div><p>${t.categoryBody}</p><a class="text-link" href="${localizedPath(locale, '/products/')}">${t.viewAll}<span aria-hidden="true">↗</span></a></div></div><div class="category-grid">${categories}</div></section>`;
  const productSection = `<section class="container section section-compact"><div class="section-heading"><div><p class="eyebrow">${t.categoryEyebrow}</p><h2>${t.homeProductsTitle}</h2></div><div><p>${t.homeProductsText}</p><a class="text-link" href="${localizedPath(locale, '/products/')}">${t.viewAll}<span aria-hidden="true">↗</span></a></div></div><div class="product-grid">${homeProducts.slice(0, 3).map((item) => card(item, locale)).join('')}</div></section>`;
  const photography = cms.photography.length ? `<section class="container section editorial-section"><div class="section-heading"><div><p class="eyebrow">${t.navPhotography}</p><h2>${t.photoHeading}</h2></div><div><p>${t.photoIntro}</p><a class="text-link" href="${localizedPath(locale, '/photography/')}">${t.navPhotography}<span aria-hidden="true">↗</span></a></div></div><div class="photo-grid">${renderPhotoGrid(cms.photography.slice(0, 6), locale)}</div></section>` : '';
  const latest = publishedNews().slice(0, 3);
  const newsSection = latest.length ? `<section class="container section editorial-section"><div class="section-heading"><div><p class="eyebrow">${t.navNews}</p><h2>${t.newsHeading}</h2></div><div><p>${t.newsIntro}</p><a class="text-link" href="${localizedPath(locale, '/news/')}">${t.navNews}<span aria-hidden="true">↗</span></a></div></div><div class="news-grid">${renderNewsCards(latest, locale)}</div></section>` : '';
  const approach = `<section class="story"><div class="story-mark" aria-hidden="true"><img class="story-mark-image" src="/assets/images/runledo-story-editorial.webp" alt="" loading="lazy"></div><div class="container story-copy"><p class="eyebrow">${t.approachEyebrow}</p><h2>${t.approachTitle}</h2><p>${hasPreviewProducts ? t.approachBodyPreview : t.approachBodyLive}</p><div class="principles"><div class="principle"><strong>${t.principle1Title}</strong><span>${t.principle1Text}</span></div><div class="principle"><strong>${t.principle2Title}</strong><span>${t.principle2Text}</span></div><div class="principle"><strong>${t.principle3Title}</strong><span>${t.principle3Text}</span></div></div></div></section>`;
  const faqItems = (t.faqItems || []).slice(0, 3).map(({ q, a }) => `<details class="faq-item"><summary>${escapeHtml(q)}</summary><p>${escapeHtml(a)}</p></details>`).join('');
  const faqSection = `<section class="container section faq-preview"><div class="section-heading"><div><p class="eyebrow">${t.navFaq}</p><h2>${t.faqTitle}</h2></div><div><p>${t.faqIntro}</p><a class="text-link" href="${localizedPath(locale, '/faq/')}">${t.navFaq}<span aria-hidden="true">↗</span></a></div></div><div class="faq-list">${faqItems}</div></section>`;
  const cta = `<section class="container cta-section"><div class="cta-panel"><div class="cta-copy"><p class="eyebrow">${t.ctaEyebrow}</p><h2>${t.ctaTitle}</h2><p>${t.ctaBody}</p></div><div class="cta-action"><a class="button button-light" href="${localizedPath(locale, '/contact/')}">${t.ctaButton}<span class="arrow" aria-hidden="true">↗</span></a></div></div></section>`;
  const body = `${hero}${renderPreviewNotice(locale)}${proof}${categorySection}${productSection}${photography}${newsSection}${approach}${faqSection}${cta}`;
  const schema = [
    { '@context': 'https://schema.org', '@type': 'Organization', name: site.companyNameEn, alternateName: site.companyNameZh, email: site.email, telephone: site.whatsappDisplay, address: postalAddressSchema(), contactPoint: { '@type': 'ContactPoint', contactType: 'sales', email: site.email, telephone: site.whatsappDisplay, availableLanguage: ['Chinese', 'English', 'Japanese', 'Portuguese', 'Russian', 'Arabic', 'Spanish', 'French', 'German'] }, ...(siteUrl ? { url: absolute(localizedPath(locale, '/')), logo: absolute('/assets/mark.svg') } : {}) },
    { '@context': 'https://schema.org', '@type': 'WebSite', name: locale === 'zh' ? site.brandZh : site.brandEn, ...(siteUrl ? { url: absolute(localizedPath(locale, '/')) } : {}) }
  ];
  return renderLayout({ locale, route: '/', title: t.homeMetaTitle, description: t.homeMetaDescription, body, schema, preloadImage: bannerImages[0]?.src || '' });
}

function renderProducts(locale) {
  const t = copy[locale];
  const route = '/products/';
  const categories = categoryOptions(locale);
  const filterButtons = [`<button class="filter-button" type="button" data-category-filter="*" aria-pressed="true">${t.allCategories}</button>`, ...categories.map((category) => `<button class="filter-button" type="button" data-category-filter="${escapeHtml(category)}" aria-pressed="false">${escapeHtml(category)}</button>`)].join('');
  const countLabel = locale === 'zh' ? `${products.length} 款产品` : `${products.length} ${t.catalogCountLabel}`;
  const intro = `<section class="container page-intro"><div class="breadcrumbs"><a href="${localizedPath(locale, '/')}">${homeLabel(locale)}</a><span>/</span><span>${t.navProducts}</span></div><div class="page-heading"><p class="eyebrow">${escapeHtml(t.topLine)}</p><h1>${t.productsTitle}</h1><p>${t.productsIntro}</p></div></section>`;
  const tools = `<section class="container section"><div class="catalog-tools"><span class="catalog-count">${escapeHtml(countLabel)}</span><label class="catalog-search"><span class="visually-hidden">${t.searchLabel}</span><svg viewBox="0 0 20 20" width="16" height="16" fill="none" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5" stroke="currentColor" stroke-width="1.5"/><path d="m13 13 4 4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg><input type="search" data-catalog-search placeholder="${t.searchPlaceholder}" autocomplete="off"></label></div><div class="category-filters" role="group" aria-label="${t.categoryFilterLabel}">${filterButtons}</div><div class="product-grid" data-product-grid>${products.map((item) => card(item, locale)).join('')}</div><p class="empty-state" data-empty-state>${t.noResults}</p>${hasPreviewProducts ? `<div class="catalog-callout"><p>${t.catalogNotice}</p><a class="text-link" href="${localizedPath(locale, '/contact/')}">${t.contactButton}<span aria-hidden="true">↗</span></a></div>` : ''}</section>`;
  const schema = [
    { '@context': 'https://schema.org', '@type': 'CollectionPage', name: t.productsMetaTitle, description: t.productsMetaDescription, mainEntity: { '@type': 'ItemList', numberOfItems: products.length, itemListElement: products.map((product, index) => ({ '@type': 'ListItem', position: index + 1, name: valueFor(product, 'name', locale), url: absolute(localizedPath(locale, routeForProduct(product))) })) } },
    breadcrumbSchema(locale, [{ name: homeLabel(locale), route: '/' }, { name: t.navProducts, route }])
  ];
  return renderLayout({ locale, route, title: t.productsMetaTitle, description: t.productsMetaDescription, body: `${intro}${renderPreviewNotice(locale)}${tools}`, schema, noindex: previewCatalogue });
}

function renderProductGroup(locale, group) {
  const t = copy[locale];
  const groupText = groupCopy(locale, group);
  const route = `/products/${group.slug}/`;
  const items = productsForGroup(group);
  const cards = items.map((product) => card(product, locale)).join('');
  const body = `<section class="container page-intro"><div class="breadcrumbs"><a href="${localizedPath(locale, '/')}">${homeLabel(locale)}</a><span>/</span><a href="${localizedPath(locale, '/products/')}">${t.navProducts}</a><span>/</span><span>${escapeHtml(groupText.name)}</span></div><div class="page-heading"><p class="eyebrow">${escapeHtml(t.ctaEyebrow)}</p><h1>${escapeHtml(groupText.title)}</h1><p>${escapeHtml(groupText.intro)}</p></div></section><section class="container section"><div class="catalog-tools"><span class="catalog-count">${items.length} ${t.catalogCountLabel}</span></div><div class="product-grid">${cards}</div></section><section class="container cta-section"><div class="cta-panel"><div class="cta-copy"><p class="eyebrow">${t.ctaEyebrow}</p><h2>${t.ctaTitle}</h2><p>${t.ctaBody}</p></div><div class="cta-action"><a class="button button-light" href="${localizedPath(locale, '/contact/')}">${t.ctaButton}<span class="arrow" aria-hidden="true">↗</span></a></div></div></section>`;
  const schema = [
    { '@context': 'https://schema.org', '@type': 'CollectionPage', name: groupText.title, description: groupText.metaDescription, mainEntity: { '@type': 'ItemList', numberOfItems: items.length, itemListElement: items.map((product, index) => ({ '@type': 'ListItem', position: index + 1, name: valueFor(product, 'name', locale), url: absolute(localizedPath(locale, routeForProduct(product))) })) } },
    breadcrumbSchema(locale, [{ name: homeLabel(locale), route: '/' }, { name: t.navProducts, route: '/products/' }, { name: groupText.name, route }])
  ];
  return renderLayout({ locale, route, title: groupText.metaTitle, description: groupText.metaDescription, body, schema, ogImage: items[0]?.image || '' });
}

function productMetadata(product, locale) {
  const t = copy[locale];
  const name = valueFor(product, 'name', locale) || product.slug;
  const category = categoryForProduct(product, locale);
  const storedDescription = valueFor(product, 'metaDescription', locale);
  const description = storedDescription && !isCatalogueDescription(storedDescription)
    ? storedDescription
    : `${name} · ${category}. ${t.productMetaDescriptionSuffix}`;
  const title = productSeoTitle(product, locale, t.brand);
  return { name, description: trimText(description, 158), title };
}

function renderProductDetail(product, locale) {
  const t = copy[locale];
  const meta = productMetadata(product, locale);
  const route = routeForProduct(product);
  const category = categoryForProduct(product, locale) || (locale === 'zh' ? '食品与餐饮' : 'Food & dining');
  const short = productSummary(product, locale);
  const alt = valueFor(product, 'imageAlt', locale) || meta.name;
  const specs = product.specifications.map((item) => {
    const label = valueFor(item, 'label', locale) || item.label || item.name || '';
    const value = valueFor(item, 'value', locale) || item.value || '';
    if (!label || !value || containsRestrictedProductClaim(`${label} ${value}`)) return '';
    return `<div class="detail-row"><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`;
  }).filter(Boolean).join('');
  const sample = isPreviewProduct(product);
  const breadcrumb = `<section class="container page-intro product-breadcrumb"><div class="breadcrumbs"><a href="${localizedPath(locale, '/')}">${homeLabel(locale)}</a><span>/</span><a href="${localizedPath(locale, '/products/')}">${t.navProducts}</a><span>/</span><span dir="auto">${escapeHtml(meta.name)}</span></div></section>`;
  const emptySpecsText = sample ? t.detailDataPending : t.detailNoSpecs;
  const trade = product.trade || {};
  const leadTime = trade.leadTimeDays || {};
  const tradeRows = [
    trade.minimumOrderQuantity ? [t.minimumOrderLabel, `${trade.minimumOrderQuantity}${trade.unit ? ` ${trade.unit}` : ''}`] : null,
    (leadTime.minimum !== undefined || leadTime.maximum !== undefined) ? [t.leadTimeLabel, `${leadTime.minimum ?? leadTime.maximum}${leadTime.maximum !== undefined && leadTime.maximum !== leadTime.minimum ? `–${leadTime.maximum}` : ''} ${locale === 'zh' ? '天' : t.dayUnit || 'days'}`] : null
  ].filter(Boolean).map(([label, value]) => `<div class="detail-row"><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join('');
  const foodInfo = product.foodInfo || {};
  const foodRows = [
    ['netWeight', t.netWeightLabel], ['grossWeight', t.grossWeightLabel],
    ['packaging', t.packagingLabel], ['shelfLife', t.shelfLifeLabel],
    ['storage', t.storageLabel], ['origin', t.originLabel],
    ['ingredients', t.ingredientsLabel]
  ].filter(([key]) => foodInfo[key] && !containsRestrictedProductClaim(foodInfo[key])).map(([key, label]) => `<div class="detail-row"><dt>${label}</dt><dd>${escapeHtml(stripUnverifiedClaims(foodInfo[key]))}</dd></div>`).join('');
  const detailHtml = valueFor(product, 'detailHtml', locale);
  const richDescription = detailHtml ? `<section class="container product-rich-content"><h2>${t.productDetailsHeading}</h2>${detailHtml}</section>` : '';
  const galleryImages = [...new Set([product.image, ...(Array.isArray(product.images) ? product.images : [])].filter(Boolean))].slice(0, 8);
  const thumbnails = galleryImages.length > 1 ? `<div class="detail-thumbnails" role="group" aria-label="${t.chooseProductImage}">${galleryImages.map((src, index) => `<button type="button" class="detail-thumb" data-gallery-thumb data-src="${escapeHtml(src)}" data-alt="${escapeHtml(`${alt} ${index + 1}`)}" aria-label="${t.viewProductImage(index + 1)}" aria-pressed="${index === 0}"><img src="${escapeHtml(src)}" alt="" loading="lazy"></button>`).join('')}</div>` : '';
  const inquiryText = `${t.whatsappSubject}${meta.name}`;
  const bodyText = locale === 'zh' ? `请问可以提供“${meta.name}”的报价和起订量吗？` : locale === 'ja' ? `「${meta.name}」の見積もりと最小注文数量を教えてください。` : locale === 'pt' ? `Por favor, envie um orçamento e a quantidade mínima para ${meta.name}.` : `Please share a quotation and minimum order details for ${meta.name}.`;
  const body = `${breadcrumb}<section class="container detail-layout"><div class="detail-gallery"><div class="detail-image"><img data-gallery-main src="${escapeHtml(product.image)}" alt="${escapeHtml(alt)}" fetchpriority="high"></div>${thumbnails}</div><div class="detail-copy"><p class="eyebrow">${sample ? t.sampleEyebrow : escapeHtml(category)}</p><h1 dir="auto">${escapeHtml(meta.name)}</h1><p class="detail-description" dir="auto">${escapeHtml(short)}</p><dl class="detail-table"><div class="detail-row"><dt>${t.detailCategory}</dt><dd>${escapeHtml(category)}</dd></div>${tradeRows}${foodRows}${specs || (!tradeRows && !foodRows ? `<div class="detail-row"><dt>${t.detailSpecsLabel}</dt><dd>${emptySpecsText}</dd></div>` : '')}</dl><p class="detail-notice">${t.requestPriceNote}</p><div class="detail-actions"><a class="button button-primary" href="${whatsappUrl(inquiryText)}" target="_blank" rel="noopener noreferrer">${t.requestPrice}<span class="arrow" aria-hidden="true">↗</span></a><a class="button button-outline" href="${escapeHtml(emailUrl(`${t.whatsappSubject}${meta.name}`, bodyText))}">${t.emailInquiry}<span class="arrow" aria-hidden="true">↗</span></a><a class="button button-quiet" href="${localizedPath(locale, '/products/')}">${t.backToProducts}</a></div></div></section>${richDescription}`;
  const productUrl = absolute(localizedPath(locale, route));
  const schema = [
    { '@context': 'https://schema.org', '@type': 'Product', name: meta.name, description: meta.description, image: siteUrl ? absolute(product.image) : product.image, category, brand: { '@type': 'Brand', name: site.brandEn }, ...(siteUrl ? { url: productUrl } : {}) },
    { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: homeLabel(locale), item: absolute(localizedPath(locale, '/')) },
      { '@type': 'ListItem', position: 2, name: t.navProducts, item: absolute(localizedPath(locale, '/products/')) },
      { '@type': 'ListItem', position: 3, name: meta.name, item: productUrl }
    ] }
  ];
  return renderLayout({ locale, route, title: meta.title, description: meta.description, body, schema, noindex: sample, ogImage: product.image, preloadImage: product.image });
}

function renderAbout(locale) {
  const t = copy[locale];
  const route = '/about/';
  const aboutGroups = [
    { slug: 'sushi-ingredients', match: (product) => product.categorySlug === 'seaweed' && /sushi nori/i.test(product.nameEn) },
    { slug: 'seasonings-sauces', match: (product) => product.categorySlug === 'vinegar' },
    { slug: 'frozen-products', match: (product) => product.categorySlug === 'bean-products' && /frozen.*inari/i.test(product.nameEn) },
    { slug: 'tableware-non-food-items', match: (product) => product.categorySlug === 'chopsticks' }
  ];
  const gallery = aboutGroups.map(({ slug, match }) => {
    const group = productGroups.find((item) => item.slug === slug);
    if (!group) return '';
    const product = products.find(match) || productsForGroup(group)[0];
    if (!product) return '';
    const name = groupCopy(locale, group).name;
    const alt = locale === 'zh' ? `润乐多${name}商品图片` : `${name} product from Runledo Foods`;
    const groupPath = localizedPath(locale, `/products/${group.slug}/`);
    return `<a class="about-product-card" href="${groupPath}"><span class="about-product-image"><img src="${escapeHtml(product.image)}" alt="${escapeHtml(alt)}" loading="lazy"></span><span class="about-product-copy"><strong>${escapeHtml(name)}</strong><span>${t.details}<b aria-hidden="true">↗</b></span></span></a>`;
  }).join('');
  const body = `<section class="container page-intro"><div class="breadcrumbs"><a href="${localizedPath(locale, '/')}">${homeLabel(locale)}</a><span>/</span><span>${t.navAbout}</span></div><div class="page-heading"><p class="eyebrow">${escapeHtml(t.topLine)}</p><h1>${t.aboutTitle}</h1><p>${hasPreviewProducts ? t.aboutIntroPreview : t.aboutIntroLive}</p></div></section><section class="container section about-section"><div class="company-copy"><p>${hasPreviewProducts ? t.aboutTextPreview : t.aboutTextLive}</p><p class="legal-name">${escapeHtml(locale === 'zh' ? site.companyNameZh : site.companyNameEn)}</p></div><div class="about-gallery-heading"><div><p class="eyebrow">${t.aboutCard1Title}</p><h2>${t.aboutGalleryTitle}</h2></div><p>${t.aboutGalleryIntro}</p></div><div class="about-product-grid">${gallery}</div><div class="company-grid"><article class="company-card"><small>${t.contactProductCategory}</small><strong>${t.aboutCard1Title}</strong><p>${t.aboutCard1Text}</p></article><article class="company-card"><small>${t.toplineNote}</small><strong>${t.aboutCard2Title}</strong><p>${t.aboutCard2Text}</p></article><article class="company-card"><small>${t.aboutCard3Title}</small><strong>${t.navContact}</strong><p>${t.aboutCard3Text}</p></article></div></section><section class="container cta-section"><div class="cta-panel"><div class="cta-copy"><p class="eyebrow">${t.ctaEyebrow}</p><h2>${t.ctaTitle}</h2><p>${t.ctaBody}</p></div><div class="cta-action"><a class="button button-light" href="${localizedPath(locale, '/contact/')}">${t.ctaButton}<span class="arrow" aria-hidden="true">↗</span></a></div></div></section>`;
  const schema = [
    { '@context': 'https://schema.org', '@type': 'AboutPage', name: t.aboutMetaTitle, description: t.aboutMetaDescription },
    breadcrumbSchema(locale, [{ name: homeLabel(locale), route: '/' }, { name: t.navAbout, route }])
  ];
  return renderLayout({ locale, route, title: t.aboutMetaTitle, description: t.aboutMetaDescription, body, schema });
}

function renderContact(locale) {
  const t = copy[locale];
  const route = '/contact/';
  const body = `<section class="container page-intro"><div class="breadcrumbs"><a href="${localizedPath(locale, '/')}">${homeLabel(locale)}</a><span>/</span><span>${t.navContact}</span></div><div class="page-heading"><p class="eyebrow">${escapeHtml(t.topLine)}</p><h1>${t.contactTitle}</h1><p>${t.contactIntro}</p></div></section><section class="container section"><div class="contact-panel"><div class="contact-main"><p class="eyebrow">${t.contactChannels}</p><h2>${t.ctaTitle}</h2><p>${t.contactIntro}</p><div class="contact-actions"><a class="button button-light" href="${whatsappUrl(t.whatsappSubject)}" target="_blank" rel="noopener noreferrer">${t.contactWhatsapp}<span class="arrow" aria-hidden="true">↗</span></a><a class="button button-light contact-email-button" href="${emailUrl(t.whatsappSubject)}">${t.contactEmail}<span class="arrow" aria-hidden="true">↗</span></a></div></div><div class="contact-options"><div class="contact-option"><span>${t.contactCompany}</span><strong>${escapeHtml(locale === 'zh' ? site.companyNameZh : site.companyNameEn)}</strong></div><div class="contact-option"><span>${t.contactWhatsapp}</span><strong><a href="${whatsappUrl(t.whatsappSubject)}" target="_blank" rel="noopener noreferrer">${escapeHtml(site.whatsappDisplay)}</a></strong></div><div class="contact-option"><span>${t.contactEmail}</span><strong><a href="${emailUrl()}" dir="ltr">${escapeHtml(site.email)}</a></strong></div><div class="contact-option"><span>${t.contactAddressLabel}</span><strong dir="ltr">${escapeHtml(locale === 'zh' ? site.addressZh : site.addressEn)}</strong></div><div class="contact-option"><span>${t.contactProductCategory}</span><strong>${t.contactProductCategoryValue}</strong></div></div></div></section>`;
  const schema = [
    { '@context': 'https://schema.org', '@type': 'ContactPage', name: t.contactMetaTitle, mainEntity: { '@type': 'Organization', name: site.companyNameEn, email: site.email, telephone: site.whatsappDisplay, address: postalAddressSchema(), contactPoint: { '@type': 'ContactPoint', contactType: 'sales', telephone: site.whatsappDisplay, email: site.email } } },
    breadcrumbSchema(locale, [{ name: homeLabel(locale), route: '/' }, { name: t.navContact, route }])
  ];
  return renderLayout({ locale, route, title: t.contactMetaTitle, description: t.contactMetaDescription, body, schema });
}

function renderFaq(locale) {
  const t = copy[locale];
  const route = '/faq/';
  const items = t.faqItems || [];
  const faqMarkup = items.map(({ q, a }) => `<details class="faq-item"><summary>${escapeHtml(q)}</summary><p>${escapeHtml(a)}</p></details>`).join('');
  const body = `<section class="container page-intro"><div class="breadcrumbs"><a href="${localizedPath(locale, '/')}">${homeLabel(locale)}</a><span>/</span><span>${t.navFaq}</span></div><div class="page-heading"><p class="eyebrow">${escapeHtml(t.topLine)}</p><h1>${t.faqTitle}</h1><p>${t.faqIntro}</p></div></section><section class="container section faq-page"><div class="faq-list">${faqMarkup}</div><div class="faq-cta"><p>${t.ctaBody}</p><a class="button button-primary" href="${localizedPath(locale, '/contact/')}">${t.contactButton}<span class="arrow" aria-hidden="true">↗</span></a></div></section>`;
  const schema = [
    { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: items.map(({ q, a }) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) },
    breadcrumbSchema(locale, [{ name: homeLabel(locale), route: '/' }, { name: t.navFaq, route }])
  ];
  return renderLayout({ locale, route, title: t.faqMetaTitle, description: t.faqMetaDescription, body, schema });
}

async function writePage(route, locale, html) {
  const localePrefix = localePrefixes[locale] || '';
  const localeRoot = localePrefix ? `${localePrefix.slice(1)}/` : '';
  const folder = path.join(dist, localeRoot, route.replace(/^\/+|\/+$/g, ''));
  await mkdir(folder, { recursive: true });
  const file = route === '/' ? path.join(dist, localeRoot, 'index.html') : path.join(folder, 'index.html');
  await writeFile(file, html);
}

async function writeEnglishAlias(route) {
  const aliasFolder = path.join(dist, 'en', route.replace(/^\/+|\/+$/g, ''));
  await mkdir(aliasFolder, { recursive: true });
  const file = route === '/' ? path.join(dist, 'en', 'index.html') : path.join(aliasFolder, 'index.html');
  const target = localizedPath('en', route);
  const canonical = absolute(target);
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex,follow"><meta http-equiv="refresh" content="0;url=${escapeHtml(target)}"><link rel="canonical" href="${escapeHtml(canonical)}"><title>Runledo Foods</title><script>window.location.replace(${JSON.stringify(target)}+window.location.search+window.location.hash);</script></head><body><a href="${escapeHtml(target)}">Continue to Runledo Foods</a></body></html>`;
  await writeFile(file, html);
}

await rm(dist, { recursive: true, force: true });
await mkdir(dist, { recursive: true });
await cp(path.join(root, 'src/assets'), path.join(dist, 'assets'), {
  recursive: true,
  filter: (sourcePath) => path.basename(sourcePath) !== 'runledo-story-editorial.png'
});
if (!staticOnly) await cp(path.join(root, 'src/admin'), path.join(dist, 'admin'), { recursive: true });
await mkdir(path.join(dist, '_internal'), { recursive: true });
await writeFile(path.join(dist, '_internal/catalog.json'), JSON.stringify(sourceProducts));

for (const locale of locales) {
  await writePage('/', locale, renderHome(locale));
  await writePage('/products/', locale, renderProducts(locale));
  await writePage('/about/', locale, renderAbout(locale));
  await writePage('/faq/', locale, renderFaq(locale));
  await writePage('/contact/', locale, renderContact(locale));
  await writePage('/news/', locale, renderNewsIndex(locale));
  await writePage('/photography/', locale, renderPhotography(locale));
  for (const group of productGroups) await writePage(`/products/${group.slug}/`, locale, renderProductGroup(locale, group));
  for (const article of publishedNews()) await writePage(`/news/${article.slug}/`, locale, renderNewsDetail(article, locale));
  for (const product of products) await writePage(routeForProduct(product), locale, renderProductDetail(product, locale));
}

const englishAliasRoutes = ['/', '/products/', '/about/', '/faq/', '/contact/', '/news/', '/photography/', ...productGroups.map((group) => `/products/${group.slug}/`), ...publishedNews().map((article) => `/news/${article.slug}/`), ...products.map(routeForProduct)];
for (const route of englishAliasRoutes) await writeEnglishAlias(route);

const robots = ['User-agent: *', 'Allow: /', 'Disallow: /admin/', 'Disallow: /api/', 'Disallow: /_internal/', ...(siteUrl ? [`Sitemap: ${siteUrl}/sitemap.xml`] : [])].join('\n') + '\n';
await writeFile(path.join(dist, 'robots.txt'), robots);

if (siteUrl) {
  const routes = ['/', '/about/', '/faq/', '/contact/', '/news/', '/photography/', ...publishedNews().map((article) => `/news/${article.slug}/`), ...(previewCatalogue ? [] : ['/products/', ...productGroups.map((group) => `/products/${group.slug}/`)]), ...products.filter((product) => !isPreviewProduct(product)).map(routeForProduct)];
  const urls = routes.flatMap((route) => locales.map((locale) => {
    const loc = absolute(localizedPath(locale, route));
    return `  <url><loc>${escapeHtml(loc)}</loc><changefreq>weekly</changefreq></url>`;
  })).join('\n');
  await writeFile(path.join(dist, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`);
}

console.log(`Built ${products.length} catalogue entries in ${locales.length} languages at ${dist}`);
console.log(siteUrl ? `SEO canonicals and sitemap use ${siteUrl}` : 'Set SITE_URL or --site-url before deployment to generate absolute canonical URLs and sitemap.xml');
