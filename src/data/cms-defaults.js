import newsSeed from './news-seed.json' with { type: 'json' };

export const defaultBanners = [
  {
    id: 'rice-vermicelli',
    image: '/assets/images/runledo-banner-rice-vermicelli.webp',
    labelEn: 'Rice vermicelli banner',
    labelZh: '米粉主题横幅',
    altEn: 'A bowl of rice vermicelli with mushrooms and greens',
    altZh: '搭配香菇和蔬菜的一碗米粉'
  },
  {
    id: 'ramen',
    image: '/assets/images/runledo-banner-ramen.webp',
    labelEn: 'Ramen banner',
    labelZh: '拉面主题横幅',
    altEn: 'A steaming bowl of ramen with nori and scallions',
    altZh: '搭配海苔和葱花的热气拉面'
  },
  {
    id: 'vegetable-sushi',
    image: '/assets/images/runledo-banner-sushi-seaweed.webp',
    labelEn: 'Vegetable sushi and seaweed banner',
    labelZh: '蔬菜寿司与海苔主题横幅',
    altEn: 'Vegetable maki rolls with cucumber, avocado, carrot and roasted seaweed',
    altZh: '包裹海苔的蔬菜寿司卷，馅料包含黄瓜、牛油果和胡萝卜'
  }
];

export const emptyCms = () => ({
  version: 1,
  site: {},
  productOverrides: {},
  manualProducts: [],
  hiddenProductIds: [],
  banners: defaultBanners,
  photography: [],
  news: newsSeed.map((article) => ({ ...article })),
  inquiries: []
});

export function normalizeCms(saved = {}) {
  const fallback = emptyCms();
  return {
    ...fallback,
    ...saved,
    site: { ...fallback.site, ...(saved.site || {}) },
    productOverrides: saved.productOverrides && typeof saved.productOverrides === 'object' ? saved.productOverrides : {},
    manualProducts: Array.isArray(saved.manualProducts) ? saved.manualProducts : [],
    hiddenProductIds: Array.isArray(saved.hiddenProductIds) ? saved.hiddenProductIds : [],
    banners: Array.isArray(saved.banners) && saved.banners.length ? saved.banners : fallback.banners,
    photography: Array.isArray(saved.photography) ? saved.photography : [],
    news: Array.isArray(saved.news) ? saved.news : fallback.news,
    inquiries: Array.isArray(saved.inquiries) ? saved.inquiries : []
  };
}
