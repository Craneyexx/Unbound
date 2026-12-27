/**
 * Unbound (app.unbound.story) — Zero-Dependency Cloudflare R2 Sync Worker
 *
 * Implements the unified Bearer-authenticated Unbound Sync REST Protocol v2:
 *   GET  /health
 *   GET  /manifest.json         | PUT /manifest.json
 *   GET  /batches/<id>.json     | PUT /batches/<id>.json
 *   HEAD /blobs/<64hex>         | GET /blobs/<64hex> | PUT /blobs/<64hex>
 *
 * Required Worker bindings:
 *   - R2 Bucket binding: `UNBOUND_BUCKET`
 *   - Secret variable:   `SYNC_TOKEN`
 *
 * Security notes:
 *   - Client devices never store AWS/R2 SigV4 keys; only `SYNC_TOKEN` (stored in
 *     OS Keychain / AndroidKeyStore / Windows Credential Manager).
 *   - `SYNC_TOKEN` is checked with a constant-time byte comparison on every request.
 *   - Streams `request.body` directly into R2 with no artificial file-size caps.
 */

const JSON_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
};

const SAFE_BATCH_ID_RE = /^[A-Za-z0-9_.-]+$/;
const HEX64_RE = /^[0-9a-f]{64}$/;

const encoder = new TextEncoder();

function constantTimeEqual(a, b) {
  const ab = encoder.encode(a);
  const bb = encoder.encode(b);
  const maxLen = Math.max(ab.length, bb.length);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < maxLen; i += 1) {
    diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  }
  return diff === 0;
}

function jsonResponse(status, payload) {
  return new Response(JSON.stringify(payload), { status, headers: JSON_HEADERS });
}

function checkBearer(request, env) {
  const expectedToken = typeof env?.SYNC_TOKEN === 'string' ? env.SYNC_TOKEN.trim() : '';
  if (!expectedToken) {
    return jsonResponse(503, {
      ok: false,
      error: 'SYNC_TOKEN secret is not configured on this Worker.',
    });
  }
  const auth = request.headers.get('Authorization') || '';
  if (!auth.startsWith('Bearer ')) {
    return jsonResponse(401, { ok: false, error: 'Missing Bearer authorization.' });
  }
  const provided = auth.slice(7).trim();
  if (!constantTimeEqual(provided, expectedToken)) {
    return jsonResponse(401, { ok: false, error: 'Invalid Bearer token.' });
  }
  return null;
}

function safeDecode(segment) {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

export default {
  async fetch(request, env) {
    const authErr = checkBearer(request, env);
    if (authErr) return authErr;

    const bucket = env?.UNBOUND_BUCKET;
    if (!bucket) {
      return jsonResponse(503, {
        ok: false,
        error: 'UNBOUND_BUCKET R2 binding is not configured on this Worker.',
      });
    }

    const url = new URL(request.url);
    const pathname = url.pathname;
    const method = request.method.toUpperCase();

    if (pathname === '/health') {
      if (method !== 'GET') {
        return jsonResponse(405, { ok: false, error: 'Method not allowed.' });
      }
      return jsonResponse(200, {
        ok: true,
        app: 'unbound-sync',
        version: 2,
        mode: 'r2',
      });
    }

    if (pathname === '/manifest.json') {
      if (method === 'GET') {
        const obj = await bucket.get('manifest.json');
        if (!obj) return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
        return new Response(obj.body, {
          status: 200,
          headers: JSON_HEADERS,
        });
      }
      if (method === 'PUT') {
        await bucket.put('manifest.json', request.body ?? new Uint8Array(0), {
          httpMetadata: { contentType: 'application/json; charset=utf-8' },
        });
        return new Response(null, { status: 201, headers: { 'Cache-Control': 'no-store' } });
      }
      return jsonResponse(405, { ok: false, error: 'Method not allowed.' });
    }

    if (pathname.startsWith('/batches/') && pathname.endsWith('.json')) {
      const rawId = pathname.slice('/batches/'.length, -'.json'.length);
      const batchId = safeDecode(rawId);
      if (!batchId || batchId.includes('..') || !SAFE_BATCH_ID_RE.test(batchId)) {
        return jsonResponse(400, { ok: false, error: 'Invalid batchId.' });
      }
      const key = `batches/${batchId}.json`;
      if (method === 'GET') {
        const obj = await bucket.get(key);
        if (!obj) return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
        return new Response(obj.body, {
          status: 200,
          headers: JSON_HEADERS,
        });
      }
      if (method === 'PUT') {
        await bucket.put(key, request.body ?? new Uint8Array(0), {
          httpMetadata: { contentType: 'application/json; charset=utf-8' },
        });
        return new Response(null, { status: 201, headers: { 'Cache-Control': 'no-store' } });
      }
      return jsonResponse(405, { ok: false, error: 'Method not allowed.' });
    }

    if (pathname.startsWith('/blobs/')) {
      const rawHash = pathname.slice('/blobs/'.length);
      const hash = safeDecode(rawHash);
      if (!hash || !HEX64_RE.test(hash)) {
        return jsonResponse(400, { ok: false, error: 'Invalid blob hash (expected 64 lowercase hex).' });
      }
      const key = `blobs/${hash}`;
      if (method === 'HEAD') {
        const meta = await bucket.head(key);
        return new Response(null, {
          status: meta ? 200 : 404,
          headers: { 'Cache-Control': 'no-store' },
        });
      }
      if (method === 'GET') {
        const obj = await bucket.get(key);
        if (!obj) return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
        return new Response(obj.body, {
          status: 200,
          headers: {
            'Content-Type': 'application/octet-stream',
            'Cache-Control': 'no-store',
          },
        });
      }
      if (method === 'PUT') {
        const contentType = request.headers.get('Content-Type') || 'application/octet-stream';
        await bucket.put(key, request.body ?? new Uint8Array(0), {
          httpMetadata: { contentType },
        });
        return new Response(null, { status: 201, headers: { 'Cache-Control': 'no-store' } });
      }
      return jsonResponse(405, { ok: false, error: 'Method not allowed.' });
    }

    return jsonResponse(404, { ok: false, error: 'Not found.' });
  },
};
