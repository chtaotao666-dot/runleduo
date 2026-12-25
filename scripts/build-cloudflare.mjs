import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { normalizeCms } from '../src/data/cms-defaults.js';
import { readCms, writeCms } from './cms-store.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const exportUrl = String(process.env.CF_CMS_EXPORT_URL || '').trim();
const exportToken = String(process.env.CF_CMS_EXPORT_TOKEN || '').trim();
const requireExport = process.env.CF_CMS_EXPORT_REQUIRED === '1'
  || process.argv.includes('--require-export');

if (Boolean(exportUrl) !== Boolean(exportToken)) {
  throw new Error('CF_CMS_EXPORT_URL 和 CF_CMS_EXPORT_TOKEN 必须同时设置。');
}

if (exportUrl && exportToken) {
  const origin = new URL(exportUrl);
  if (origin.protocol !== 'https:' && !['localhost', '127.0.0.1', '::1'].includes(origin.hostname)) {
    throw new Error('CMS 导出地址必须使用 HTTPS（本机 localhost 可使用 HTTP）。');
  }

  const endpoint = new URL('/api/internal/build-cms', origin);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30_000);
  let response;
  try {
    response = await fetch(endpoint, {
      headers: { Authorization: `Bearer ${exportToken}`, Accept: 'application/json' },
      signal: controller.signal
    });
  } catch (error) {
    throw new Error(`无法从 Cloudflare 读取 CMS 内容：${error?.message || '网络请求失败'}`);
  } finally {
    clearTimeout(timeout);
  }

  if (!response.ok) throw new Error(`Cloudflare CMS 导出返回 HTTP ${response.status}。`);
  let payload;
  try { payload = await response.json(); }
  catch { throw new Error('Cloudflare CMS 导出返回了无效 JSON。'); }
  if (!payload?.cms || typeof payload.cms !== 'object' || Array.isArray(payload.cms)) {
    throw new Error('Cloudflare CMS 导出缺少有效的 cms 数据。');
  }

  await writeCms(normalizeCms(payload.cms));
  console.log('已从 Cloudflare D1 读取官网内容。');
} else if (requireExport) {
  throw new Error('此构建要求读取 Cloudflare D1。请设置 CF_CMS_EXPORT_URL 与 CF_CMS_EXPORT_TOKEN。');
} else {
  console.log('Cloudflare CMS 导出未配置，使用本地 CMS 数据构建（适用于首次部署或本地预览）。');
}

await import(pathToFileURL(path.join(root, 'scripts/build.mjs')).href);

const cms = normalizeCms(await readCms());
const internalDir = path.join(root, 'dist', '_internal');
await mkdir(internalDir, { recursive: true });
await writeFile(path.join(internalDir, 'cms-seed.json'), `${JSON.stringify({ ...cms, inquiries: [] })}\n`, { mode: 0o600 });
