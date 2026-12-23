'use strict';

// Optional local/OpenAI-compatible/Google embedding client for hybrid_embedding KB search.
// Strictly bounded timeout; gracefully returns null when unconfigured or offline so
// knowledge search falls back transparently to pure SQLite FTS5 + entity matching.
const EMBEDDING_TIMEOUT_MS = 8000;

async function computeEmbedding(text, config = {}) {
  const input = String(text || '').trim().slice(0, 6000);
  if (!input) return null;
  const endpoint = typeof config.endpoint === 'string' ? config.endpoint.trim() : '';
  const model = typeof config.model === 'string' ? config.model.trim() : '';
  if (!endpoint || !model) return null;

  const apiKey = typeof config.apiKey === 'string' ? config.apiKey.trim() : '';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), EMBEDDING_TIMEOUT_MS);

  try {
    const isGoogle = /generativelanguage\.googleapis\.com/i.test(endpoint);
    let url = endpoint;
    const headers = { 'Content-Type': 'application/json' };
    let body;

    if (isGoogle) {
      if (apiKey) headers['x-goog-api-key'] = apiKey;
      url = endpoint.includes(':embedContent')
        ? endpoint
        : `${endpoint.replace(/\/+$/, '')}/models/${encodeURIComponent(model)}:embedContent`;
      body = JSON.stringify({
        model: model.startsWith('models/') ? model : `models/${model}`,
        content: { parts: [{ text: input }] },
      });
    } else {
      if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
      url = /\/embeddings\/?$/i.test(endpoint) ? endpoint : `${endpoint.replace(/\/+$/, '')}/embeddings`;
      body = JSON.stringify({ model, input });
    }

    const res = await fetch(url, {
      method: 'POST',
      headers,
      body,
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const json = await res.json();
    const vec = isGoogle ? json?.embedding?.values : json?.data?.[0]?.embedding;
    if (!Array.isArray(vec) || vec.length === 0) return null;
    return vec.map(v => Number(v) || 0);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = {
  computeEmbedding,
  EMBEDDING_TIMEOUT_MS,
};
