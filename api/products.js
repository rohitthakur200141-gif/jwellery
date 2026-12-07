// Vercel Serverless Function: serves the Alankar Jewellery product catalog
// Supports optional ?category= and ?search= query filters.

import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const PRODUCTS_PATH = fileURLToPath(new URL('../data/products.json', import.meta.url));
const SEARCH_FIELDS = ['id', 'name', 'category', 'material', 'tag', 'gem', 'description', 'finish', 'detail'];

function matchesCategory(product, category) {
  if (!category || category === 'all') return true;
  if (category === 'diamonds') return product.high === true;
  return String(product.category || '').toLowerCase() === category;
}

function matchesSearch(product, query) {
  if (!query) return true;
  return SEARCH_FIELDS.some(field =>
    String(product[field] || '').toLowerCase().includes(query)
  );
}

export default async function handler(req, res) {
  if (req.method && req.method !== 'GET' && req.method !== 'HEAD') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  try {
    const raw = await fs.readFile(PRODUCTS_PATH, 'utf8');
    const catalog = JSON.parse(raw);

    const url = new URL(req.url || '/', 'http://localhost');
    const category = String(req.query?.category ?? url.searchParams.get('category') ?? '').trim().toLowerCase();
    const search = String(req.query?.search ?? url.searchParams.get('search') ?? '').trim().toLowerCase();

    const filtered = catalog.filter(
      product => matchesCategory(product, category) && matchesSearch(product, search)
    );

    res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=60');
    res.status(200).json({
      count: filtered.length,
      products: filtered
    });
  } catch (err) {
    res.status(500).json({ error: 'Unable to load product catalog' });
  }
}
