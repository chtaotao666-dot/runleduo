import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const inputPath = process.argv.slice(2).find((arg) => !arg.startsWith('--'));
const replaceAll = process.argv.includes('--replace');

if (!inputPath) {
  console.error('Usage: npm run import:alibaba -- ./alibaba-products.json [--replace]');
  process.exit(1);
}

function findProductArray(value, depth = 0) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object' || depth > 6) return null;
  for (const key of ['products', 'items', 'productList', 'data', 'result', 'resultList', 'list']) {
    if (value[key] !== undefined) {
      const found = findProductArray(value[key], depth + 1);
      if (found?.length) return found;
    }
  }
  return null;
}

const first = (object, keys) => {
  for (const key of keys) {
    const value = object?.[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return '';
};

function plainText(value) {
  if (Array.isArray(value)) return value.map(plainText).filter(Boolean).join(' ');
  if (value && typeof value === 'object') value = first(value, ['content', 'text', 'description', 'value', 'name']);
  return String(value || '')
    .replace(/<br\s*\/?\s*>/gi, ' ')
    .replace(/<\/(?:p|div|li|h[1-6])\s*>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function slugify(value, id) {
  const base = String(value || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return base || `product-${String(id || 'item').replace(/[^a-z0-9-]+/gi, '-').replace(/^-|-$/g, '')}`;
}

function imageList(record) {
  const raw = first(record, ['images', 'imageList', 'productImages', 'galleryImages']);
  const entries = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const main = first(record, ['mainImage', 'mainImageUrl', 'productImage', 'imageUrl', 'image_url', 'image']);
  return [...new Set([main, ...entries].map((entry) => {
    if (entry && typeof entry === 'object') return first(entry, ['url', 'imageUrl', 'src', 'originalUrl', 'bigImage']);
    return entry;
  }).filter((value) => typeof value === 'string' && /^https?:\/\//i.test(value)))];
}

function normalizeSpecifications(record) {
  const raw = first(record, ['specifications', 'attributes', 'productAttributes', 'propertyList', 'props']);
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => {
    if (!item || typeof item !== 'object') return null;
    const label = plainText(first(item, ['label', 'name', 'key', 'propertyName', 'attrName', 'nameEn', 'nameCn']));
    const value = plainText(first(item, ['value', 'content', 'propertyValue', 'attrValue', 'valueName', 'displayValue']));
    return label && value ? { label, value } : null;
  }).filter(Boolean);
}

function normalizeRecord(record, index) {
  const id = String(first(record, ['productId', 'productID', 'product_id', 'itemId', 'id', 'offerId']) || `item-${index + 1}`);
  const nameEn = plainText(first(record, ['nameEn', 'productNameEn', 'productTitleEn', 'titleEn', 'englishName', 'productTitle', 'productName', 'title', 'name']));
  const nameZh = plainText(first(record, ['nameZh', 'productNameZh', 'productTitleZh', 'titleZh', 'chineseName', 'subject'])) || nameEn;
  const imageUrls = imageList(record);
  const descriptionEn = plainText(first(record, ['descriptionEn', 'productDescriptionEn', 'detailEn', 'description', 'productDescription', 'summary', 'shortDescription']));
  const descriptionZh = plainText(first(record, ['descriptionZh', 'productDescriptionZh', 'detailZh', 'descriptionCn', 'detailDescription'])) || descriptionEn;
  const categoryEn = plainText(first(record, ['categoryEn', 'productCategoryEn', 'categoryNameEn', 'category', 'productType', 'type']));
  const categoryZh = plainText(first(record, ['categoryZh', 'productCategoryZh', 'categoryNameZh', 'categoryCn'])) || categoryEn;
  const titleForSlug = nameEn || nameZh;
  const detailUrl = first(record, ['productUrl', 'detailUrl', 'productDetailUrl', 'url', 'offerUrl']);

  if (!titleForSlug) throw new Error(`Product record ${index + 1} has no product name. Update the field mapping in scripts/import-products.mjs.`);
  if (!imageUrls.length) console.warn(`No public image URL found for product ${id}; add an image URL in the mapper or product data.`);

  return {
    id,
    alibabaProductId: id,
    slug: slugify(titleForSlug, id),
    nameEn: nameEn || nameZh,
    nameZh: nameZh || nameEn,
    categoryEn: categoryEn || 'Rice noodles & vermicelli',
    categoryZh: categoryZh || '米粉与粉丝',
    shortEn: descriptionEn.slice(0, 240),
    shortZh: descriptionZh.slice(0, 240),
    descriptionEn: descriptionEn || descriptionZh,
    descriptionZh: descriptionZh || descriptionEn,
    image: imageUrls[0] || '/assets/images/catalog-preview-01.svg',
    images: imageUrls,
    imageAltEn: nameEn || nameZh,
    imageAltZh: nameZh || nameEn,
    alibabaUrl: detailUrl || 'https://runledo.en.alibaba.com/productlist.html',
    specifications: normalizeSpecifications(record),
    source: 'alibaba',
    indexable: imageUrls.length > 0 && Boolean(descriptionEn || descriptionZh)
  };
}

const resolvedInput = path.resolve(process.cwd(), inputPath);
const raw = JSON.parse(await readFile(resolvedInput, 'utf8'));
const records = findProductArray(raw);
if (!records?.length) throw new Error('Could not find a product array in the OpenAPI export. Update findProductArray() for the response shape.');
const imported = records.map(normalizeRecord);
const productFile = path.join(root, 'src/data/products.json');
const existing = JSON.parse(await readFile(productFile, 'utf8'));
const keep = replaceAll ? [] : existing.filter((product) => product.source !== 'demo');
const byId = new Map(keep.map((product) => [String(product.alibabaProductId || product.id), product]));
for (const product of imported) byId.set(String(product.alibabaProductId || product.id), product);
const result = [...byId.values()];
const usedSlugs = new Set();
for (const product of result) {
  if (usedSlugs.has(product.slug)) product.slug = `${product.slug}-${String(product.id).slice(-6).toLowerCase()}`;
  usedSlugs.add(product.slug);
}
await writeFile(productFile, `${JSON.stringify(result, null, 2)}\n`);
console.log(`Imported ${imported.length} products into ${path.relative(process.cwd(), productFile)}.`);
console.log('Run npm run build to regenerate all localized product pages.');
