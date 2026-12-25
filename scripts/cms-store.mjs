import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaultBanners, emptyCms, normalizeCms } from '../src/data/cms-defaults.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const cmsFile = path.join(root, 'data/admin/content.json');
export { defaultBanners, emptyCms };

export async function readCms() {
  try {
    const saved = JSON.parse(await readFile(cmsFile, 'utf8'));
    return normalizeCms(saved);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return emptyCms();
  }
}

export async function writeCms(cms) {
  await mkdir(path.dirname(cmsFile), { recursive: true, mode: 0o700 });
  const temporary = `${cmsFile}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(cms, null, 2)}\n`, { mode: 0o600 });
  await rename(temporary, cmsFile);
}

export function mergeProductCatalog(sourceProducts, cms, { includeHidden = false } = {}) {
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
