import { ROUTES } from './src/lib/routes';

const pages = new Set(ROUTES.filter(r => r.indexable && r.structuredData !== 'legal').map(r => r.path));
const sources = new Set(['chatgpt.com', 'perplexity.ai', 'claude.ai', 'gemini.google.com',
  'copilot.microsoft.com', 'google', 'bing', 'direct', 'other']);
const actions = new Set(['view', 'ios', 'android']);

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== '/api/stats') return env.ASSETS.fetch(request);
    if (request.method !== 'POST' || request.headers.get('Origin') !== 'https://pivotlog.app'
        || url.origin !== 'https://pivotlog.app') return new Response(null, { status: 403 });
    if (!request.headers.has('Content-Length') || Number(request.headers.get('Content-Length')) > 256)
      return new Response(null, { status: 413 });
    const { page, source, action } = (await request.json().catch(() => null)) || {};
    if (!pages.has(page) || !sources.has(source) || !actions.has(action))
      return new Response(null, { status: 400 });

    await env.STATS.prepare(`
      INSERT INTO daily_counts(day, page, source, action)
      VALUES (date('now', '+9 hours'), ?, ?, ?)
      ON CONFLICT(day, page, source, action) DO UPDATE SET hits = hits + 1
    `).bind(page, source, action).run();
    return new Response(null, { status: 204 });
  },
};
