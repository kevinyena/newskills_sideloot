import dotenv from 'dotenv';
// Override: shell env may shadow .env (e.g. an empty ANTHROPIC_API_KEY injected
// by a Claude Code session).
dotenv.config({ override: true });

import express, { type Request, type Response } from 'express';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

import { ALL_SKILLS, buildSections, findSkill } from './skills/index.js';
import { startGeneration, pollStatus, proxyDownload, type AspectRatio } from './skills/runtime/veo.js';
import {
  buildAuthorizeUrl,
  handleCallback,
  getStatus as getXStatus,
  unlink as xUnlink,
} from './skills/runtime/x-api.js';
import { runSendDMs, SendXDMsInputSchema } from './skills/x_dm/SendXDMsSkill.js';
import { loadQuota as loadXDmQuota, resetQuota as resetXDmQuota } from './skills/runtime/x-dm-quota.js';
import {
  buildAuthorizeUrl as buildTikTokAuthUrl,
  handleCallback as handleTikTokCallback,
  getStatus as getTikTokStatus,
  unlink as tikTokUnlink,
  fetchPublishStatus as fetchTikTokPublishStatus,
  postVideo as postTikTokVideo,
} from './skills/runtime/zernio-api.js';
import {
  buildAuthorizeUrl as buildInstaAuthUrl,
  handleCallback as handleInstaCallback,
  getStatus as getInstaStatus,
  unlink as instaUnlink,
  fetchPublishStatus as fetchInstaPublishStatus,
  postVideo as postInstaVideo,
} from './skills/runtime/insta-api.js';
import {
  loadDatabase,
  saveDatabase,
  processUserMessage,
  loadConversations,
  DEFAULT_CEO_PROMPT,
  DEFAULT_SENTINEL_PROMPT,
  getPrompts,
  updatePrompts,
} from './skills/runtime/CeoAgent.js';
import {
  broadcastKpis,
  sendWhatsAppMessage,
  initiateWhatsAppConversation,
} from './skills/runtime/whatsapp-api.js';

type TikTokPostMode = 'inbox' | 'direct';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function escapeHtml(unsafe: string): string {
  return unsafe
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

const app = express();
const PORT = Number(process.env.PORT) || 3000;

if (!process.env.ANTHROPIC_API_KEY) {
  console.error('ANTHROPIC_API_KEY manquante dans .env (skills LLM)');
  process.exit(1);
}
if (!process.env.GEMINI_API_KEY) {
  console.error('GEMINI_API_KEY manquante dans .env (génération vidéo Veo 3.1)');
  process.exit(1);
}
if (!process.env.APIFY_TOKEN) {
  console.warn(
    '[warn] APIFY_TOKEN manquante dans .env — la skill fetch_maps_prospects échouera. Récupérer le token: https://console.apify.com/settings/integrations',
  );
}

app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(ROOT, 'public')));

// ---------- Dynamic SaaS API route executor ----------
// This handles relative requests from the generated SaaS client to its api.js backend
app.all('/saas-builds/:slug/api/*', async (req: Request, res: Response) => {
  const slug = String(req.params.slug ?? '');
  const projectDir = path.join(ROOT, 'public', 'saas-builds', slug);
  const apiPath = path.join(projectDir, 'api.js');

  if (!fs.existsSync(apiPath)) {
    return res.status(404).json({ error: `Backend api.js non trouvé pour le SaaS '${slug}'` });
  }

  try {
    // Bypassing ESM cache using timestamp query param so regeneration works instantly
    const module = await import(`${apiPath}?t=${Date.now()}`);
    const handler = module.default;

    if (typeof handler !== 'function') {
      return res.status(500).json({ error: "Le fichier api.js n'exporte pas de fonction handler par défaut." });
    }

    // Rewrite req.url to represent the sub-path relative to /api
    // e.g. /saas-builds/my-app/api/items?id=1 -> /items?id=1
    const originalUrl = req.url;
    const apiPrefix = `/saas-builds/${slug}/api`;
    if (req.url.startsWith(apiPrefix)) {
      req.url = req.url.slice(apiPrefix.length) || '/';
    } else {
      req.url = req.url.substring(req.url.indexOf('/api') + 4) || '/';
    }

    // Decorate response with Express-like helpers if they don't exist
    // to match standard handler expectations
    const decoratedRes = res as any;
    if (!decoratedRes.status) {
      decoratedRes.status = function (code: number) {
        this.statusCode = code;
        return this;
      };
    }
    if (!decoratedRes.json) {
      decoratedRes.json = function (data: any) {
        this.setHeader('Content-Type', 'application/json');
        this.end(JSON.stringify(data));
        return this;
      };
    }

    // Call the dynamic handler
    await handler(req, decoratedRes);

    // Restore req.url
    req.url = originalUrl;
  } catch (err) {
    console.error(`[saas-backend] Erreur lors de l'exécution de ${slug} api.js:`, err);
    res.status(500).json({ error: `Erreur d'exécution du backend: ${(err as Error).message}` });
  }
});


// ---------- Registry endpoint ----------
app.get('/api/skills', (_req: Request, res: Response) => {
  res.json(buildSections());
});

// ---------- Generic skill runner ----------
// Validates input via the skill's Zod schema, then calls execute().
// Works for any registered skill — adding a skill never requires touching server.ts.
app.post('/api/skills/:name/run', async (req: Request, res: Response) => {
  const name = String(req.params.name ?? '');
  const skill = findSkill(name);
  if (!skill) return res.status(404).json({ error: `skill '${name}' inconnue` });
  try {
    const parsed = skill.schema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'inputs invalides', issues: parsed.error.issues });
    }
    const output = await skill.execute(parsed.data);
    res.json({ output });
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

// ---------- Veo split endpoints (UI progress) ----------
// The Veo skill's blocking execute() is for agents. The interactive UI uses
// these primitives directly so it can show a live progress indicator.
app.post('/api/veo/start', async (req: Request, res: Response) => {
  try {
    const { prompt, aspectRatio = '9:16' } = (req.body ?? {}) as {
      prompt?: string;
      aspectRatio?: AspectRatio;
    };
    if (!prompt) return res.status(400).json({ error: 'prompt manquant' });
    const out = await startGeneration({ prompt, aspectRatio });
    res.json(out);
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

app.get('/api/veo/status', async (req: Request, res: Response) => {
  try {
    const name = req.query.name as string | undefined;
    if (!name) return res.status(400).json({ error: 'name manquant' });
    res.json(await pollStatus(name));
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

app.get('/api/veo/proxy', async (req: Request, res: Response) => {
  try {
    const uri = req.query.uri as string | undefined;
    if (!uri) return res.status(400).json({ error: 'uri manquant' });
    const { buffer, contentType } = await proxyDownload(uri);
    res.setHeader('Content-Type', contentType);
    res.send(buffer);
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

// ---------- X (Twitter) OAuth ----------
app.get('/api/auth/x/login', (_req: Request, res: Response) => {
  try {
    const { url } = buildAuthorizeUrl();
    res.redirect(url);
  } catch (e) {
    res.status(500).send(`X OAuth login failed: ${(e as Error).message}`);
  }
});

app.get('/api/auth/x/callback', async (req: Request, res: Response) => {
  const code = req.query.code as string | undefined;
  const state = req.query.state as string | undefined;
  const error = req.query.error as string | undefined;
  if (error) {
    return res.status(400).send(`<h1>X OAuth refusé</h1><p>${error}</p><a href="/">Retour</a>`);
  }
  if (!code || !state) {
    return res.status(400).send('<h1>OAuth callback invalide</h1><a href="/">Retour</a>');
  }
  try {
    const stored = await handleCallback({ code, state });
    res.send(`
      <!doctype html><meta charset="utf-8">
      <title>X linked</title>
      <style>body{font-family:system-ui;background:#0b0d12;color:#e7eaf0;padding:40px;max-width:520px;margin:auto}
        a{color:#7c5cff}.ok{color:#2bd4a0}</style>
      <h1>✓ Compte X linké</h1>
      <p>Connecté en tant que <strong>@${stored.username}</strong></p>
      <p class="ok">Scopes: ${stored.scopes.join(', ')}</p>
      <p>Tu peux fermer cet onglet et retourner sur <a href="/">l'app</a>.</p>
      <script>window.opener && window.opener.postMessage({type:'x_linked', username: '${stored.username}'}, '*'); setTimeout(()=>window.close(), 1500);</script>
    `);
  } catch (e) {
    res.status(500).send(`<h1>X OAuth failed</h1><pre>${(e as Error).message}</pre><a href="/">Retour</a>`);
  }
});

app.get('/api/auth/x/status', async (_req: Request, res: Response) => {
  try {
    res.json(await getXStatus());
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

// ---------- AWS Bedrock config check ----------
app.get('/api/auth/aws/status', (_req: Request, res: Response) => {
  res.json({
    configured: !!(process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY),
    region: process.env.AWS_REGION || 'us-east-1',
    modelId: process.env.AWS_BEDROCK_MODEL || 'us.anthropic.claude-3-5-sonnet-20241022-v2:0'
  });
});

app.post('/api/auth/x/logout', async (_req: Request, res: Response) => {
  try {
    await xUnlink();
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

// ---------- X DM persistent quota (UTC-day counter + stop-loss) ----------
app.get('/api/x-dm/quota', async (_req: Request, res: Response) => {
  try {
    res.json(await loadXDmQuota());
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});
app.post('/api/x-dm/quota/reset', async (_req: Request, res: Response) => {
  try {
    res.json(await resetXDmQuota());
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

// ---------- X DM: live progress stream (SSE) ----------
// Mirrors the `send_x_dms` skill but emits per-handle events so the UI can
// show "@foo… sending → ✓ sent" live instead of waiting ~90s for the batch.
// The skill itself (run via /api/skills/send_x_dms/run) still works for agents.
app.post('/api/x-dm/send-stream', async (req: Request, res: Response) => {
  const parsed = SendXDMsInputSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    return res.status(400).json({ error: 'inputs invalides', issues: parsed.error.issues });
  }
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();
  res.socket?.setNoDelay(true);
  res.socket?.setKeepAlive(true);
  // Disable ANY socket timeout — with 3-6 min delays between DMs, a full run
  // can easily span 20-30 minutes. Default Node/Express timeouts would kill
  // the stream mid-way and the browser would see ERR_INCOMPLETE_CHUNKED_ENCODING.
  res.socket?.setTimeout(0);
  // Also disable the request-level timeout (Express sets 2 min by default
  // in some setups, even though Node default is 0).
  req.setTimeout(0);
  res.setTimeout?.(0);

  // ──────────────────────────────────────────────────────────────
  // SSE flushing — true real-time delivery
  //
  // Node's `res.write(chunk)` returns immediately and queues the chunk in
  // the outgoing buffer. It doesn't guarantee the chunk has been pushed to
  // the kernel socket. The CALLBACK form `res.write(chunk, cb)` invokes cb
  // ONCE THE WRITE IS FLUSHED. We promisify that, then `await` it before
  // returning from our send helper. Combined with `setNoDelay`, each event
  // hits the wire before we proceed.
  //
  // Previous attempts (padding to 4KB, heartbeat) didn't reliably push
  // because they relied on internal heuristics. This approach explicitly
  // gates progression on flush completion — bulletproof.
  // ──────────────────────────────────────────────────────────────
  const writeAndFlush = (chunk: string): Promise<void> =>
    new Promise((resolve, reject) => {
      res.write(chunk, (err) => (err ? reject(err) : resolve()));
    });

  // Preamble: 2KB padding primes any receive-side buffering.
  await writeAndFlush(`: stream open ${' '.repeat(2048)}\n\n`);

  const send = async (event: string, data: unknown): Promise<void> => {
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    await writeAndFlush(payload);
    // eslint-disable-next-line no-console
    console.log(`[SSE] flushed event=${event} (${payload.length}B)`);
  };

  let closed = false;
  req.on('close', () => {
    // eslint-disable-next-line no-console
    console.log(`[SSE] req closed — was it expected? sent=${closed ? 'completed' : 'mid-stream'}`);
    closed = true;
  });
  // Also listen on the socket itself: if it dies (kernel TCP timeout, ngrok
  // reconnect, etc.) we want to know BEFORE the next write fails silently.
  res.socket?.on('close', () => {
    if (!closed) {
      // eslint-disable-next-line no-console
      console.log('[SSE] socket closed unexpectedly — flagging stream as dead');
      closed = true;
    }
  });

  // Heartbeat every 5s keeps the connection visible to any intermediate
  // proxy/timeout. If a heartbeat WRITE fails, that's our smoke-test that
  // the socket is dead — we set `closed=true` so runSendDMs stops emitting.
  const heartbeat = setInterval(() => {
    if (closed) return;
    writeAndFlush(`: ping ${Date.now()}\n\n`).catch(() => {
      // eslint-disable-next-line no-console
      console.warn('[SSE] heartbeat write failed — marking stream closed');
      closed = true;
    });
  }, 5000);

  try {
    await runSendDMs(parsed.data, async (event) => {
      if (closed) return;
      await send(event.kind, event);
    });
  } catch (e) {
    if (!closed) {
      try { await send('error', { error: (e as Error).message }); } catch { /* ignore */ }
    }
  } finally {
    clearInterval(heartbeat);
    closed = true;
    res.end();
  }
});

// ---------- TikTok OAuth ----------
app.get('/api/auth/tiktok/login', async (req: Request, res: Response) => {
  try {
    const { url } = await buildTikTokAuthUrl(req.headers.host);
    res.redirect(url);
  } catch (e) {
    res.status(500).send(`TikTok OAuth login failed: ${(e as Error).message}`);
  }
});

app.get('/api/auth/tiktok/callback', async (req: Request, res: Response) => {
  const error = req.query.error as string | undefined;
  const errorMessage = req.query.error_message as string | undefined;
  if (error) {
    return res.status(400).send(`
      <!doctype html><meta charset="utf-8">
      <title>Erreur de connexion</title>
      <style>body{font-family:system-ui;background:#0b0d12;color:#e7eaf0;padding:40px;max-width:520px;margin:auto}
        a{color:#7c5cff}.err{color:#ff5050}</style>
      <h1 class="err">✗ Échec de la connexion TikTok</h1>
      <p><strong>Détails :</strong> ${escapeHtml(errorMessage ?? error)}</p>
      <p>Essaie de fermer cet onglet et de recliquer sur le bouton de connexion.</p>
      <a href="/">Retour</a>
    `);
  }

  const accountId = req.query.accountId as string | undefined;
  const username = req.query.username as string | undefined;
  const profileId = req.query.profileId as string | undefined;

  if (!accountId || !username || !profileId) {
    return res.status(400).send(`
      <!doctype html><meta charset="utf-8">
      <title>Erreur de connexion</title>
      <style>body{font-family:system-ui;background:#0b0d12;color:#e7eaf0;padding:40px;max-width:520px;margin:auto}
        a{color:#7c5cff}</style>
      <h1>Callback Zernio invalide</h1>
      <p>Les paramètres requis sont absents de la réponse Zernio.</p>
      <a href="/">Retour</a>
    `);
  }
  try {
    const stored = await handleTikTokCallback({
      accountId,
      username,
      profileId,
    });
    res.send(`
      <!doctype html><meta charset="utf-8">
      <title>TikTok linked</title>
      <style>body{font-family:system-ui;background:#0b0d12;color:#e7eaf0;padding:40px;max-width:520px;margin:auto}
        a{color:#7c5cff}.ok{color:#2bd4a0}</style>
      <h1>✓ Compte TikTok linké via Zernio</h1>
      <p>Connecté en tant que <strong>${stored.username}</strong></p>
      <p>Tu peux fermer cet onglet et retourner sur <a href="/">l'app</a>.</p>
      <script>window.opener && window.opener.postMessage({type:'tiktok_linked', displayName:'${stored.username}'}, '*'); setTimeout(()=>window.close(), 1500);</script>
    `);
  } catch (e) {
    res.status(500).send(`<h1>TikTok OAuth failed</h1><pre>${(e as Error).message}</pre><a href="/">Retour</a>`);
  }
});

app.get('/api/auth/tiktok/status', async (_req: Request, res: Response) => {
  try {
    res.json(await getTikTokStatus());
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

app.post('/api/auth/tiktok/logout', async (_req: Request, res: Response) => {
  try {
    await tikTokUnlink();
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

// ---------- Instagram OAuth ----------
app.get('/api/auth/insta/login', async (req: Request, res: Response) => {
  try {
    const { url } = await buildInstaAuthUrl(req.headers.host);
    res.redirect(url);
  } catch (e) {
    res.status(500).send(`Instagram OAuth login failed: ${(e as Error).message}`);
  }
});

app.get('/api/auth/insta/callback', async (req: Request, res: Response) => {
  const error = req.query.error as string | undefined;
  const errorMessage = req.query.error_message as string | undefined;
  if (error) {
    return res.status(400).send(`
      <!doctype html><meta charset="utf-8">
      <title>Erreur de connexion</title>
      <style>body{font-family:system-ui;background:#0b0d12;color:#e7eaf0;padding:40px;max-width:520px;margin:auto}
        a{color:#7c5cff}.err{color:#ff5050}</style>
      <h1 class="err">✗ Échec de la connexion Instagram</h1>
      <p><strong>Détails :</strong> ${escapeHtml(errorMessage ?? error)}</p>
      <p>Essaie de fermer cet onglet et de recliquer sur le bouton de connexion.</p>
      <a href="/">Retour</a>
    `);
  }

  const accountId = req.query.accountId as string | undefined;
  const username = req.query.username as string | undefined;
  const profileId = req.query.profileId as string | undefined;

  if (!accountId || !username || !profileId) {
    return res.status(400).send(`
      <!doctype html><meta charset="utf-8">
      <title>Erreur de connexion</title>
      <style>body{font-family:system-ui;background:#0b0d12;color:#e7eaf0;padding:40px;max-width:520px;margin:auto}
        a{color:#7c5cff}</style>
      <h1>Callback Zernio invalide</h1>
      <p>Les paramètres requis sont absents de la réponse Zernio.</p>
      <a href="/">Retour</a>
    `);
  }
  try {
    const stored = await handleInstaCallback({
      accountId,
      username,
      profileId,
    });
    res.send(`
      <!doctype html><meta charset="utf-8">
      <title>Instagram linked</title>
      <style>body{font-family:system-ui;background:#0b0d12;color:#e7eaf0;padding:40px;max-width:520px;margin:auto}
        a{color:#7c5cff}.ok{color:#2bd4a0}</style>
      <h1>✓ Compte Instagram linké via Zernio</h1>
      <p>Connecté en tant que <strong>${stored.username}</strong></p>
      <p>Tu peux fermer cet onglet et retourner sur <a href="/">l'app</a>.</p>
      <script>window.opener && window.opener.postMessage({type:'insta_linked', displayName:'${stored.username}'}, '*'); setTimeout(()=>window.close(), 1500);</script>
    `);
  } catch (e) {
    res.status(500).send(`<h1>Instagram OAuth failed</h1><pre>${(e as Error).message}</pre><a href="/">Retour</a>`);
  }
});

app.get('/api/auth/insta/status', async (_req: Request, res: Response) => {
  try {
    res.json(await getInstaStatus());
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

app.post('/api/auth/insta/logout', async (_req: Request, res: Response) => {
  try {
    await instaUnlink();
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

// ---------- Instagram: upload + post a LOCAL FILE ----------
app.post(
  '/api/insta/upload-and-post',
  express.raw({ type: 'video/*', limit: '64mb' }),
  async (req: Request, res: Response) => {
    try {
      const buffer = req.body as Buffer;
      if (!buffer || buffer.length === 0) {
        return res.status(400).json({ error: 'corps de requête vide' });
      }
      const captionB64 = req.headers['x-insta-caption'] as string | undefined;
      const caption = captionB64 ? Buffer.from(captionB64, 'base64').toString('utf-8') : undefined;

      const { publishId, finalStatus } = await postInstaVideo({
        videoBuffer: buffer,
        caption,
      });

      res.json({
        publishId,
        status: finalStatus.status === 'PUBLISH_COMPLETE' ? 'published' : 'failed',
        failReason: finalStatus.failReason,
        publicPostUrl: finalStatus.publicPostUrl,
        videoSizeBytes: buffer.length,
      });
    } catch (e) {
      res.status(500).json({ error: (e as Error).message });
    }
  }
);

app.get('/api/insta/publish-status', async (req: Request, res: Response) => {
  try {
    const publishId = req.query.publishId as string | undefined;
    if (!publishId) return res.status(400).json({ error: 'publishId manquant' });
    res.json(await fetchInstaPublishStatus(publishId));
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

// ---------- TikTok: upload + post a LOCAL FILE ----------
// Used when the user picks "Upload fichier" in the TikTok panel instead of
// posting a Veo-generated URI. Body is raw video bytes; metadata travels in
// headers so we don't need a multipart parser library.
app.post(
  '/api/tiktok/upload-and-post',
  // Accept any content type — we'll trust the X-Content-Type header for the
  // actual MIME (browser sends the file's real type). 64MB cap matches TikTok's
  // single-chunk upload limit.
  express.raw({ type: '*/*', limit: '64mb' }),
  async (req: Request, res: Response) => {
    try {
      const buffer = req.body as Buffer;
      if (!Buffer.isBuffer(buffer) || buffer.byteLength === 0) {
        return res.status(400).json({ error: 'Body vide — envoie les bytes vidéo dans le POST body.' });
      }
      const mode = (req.headers['x-tiktok-mode'] as TikTokPostMode | undefined) ?? 'direct';
      const privacy =
        (req.headers['x-tiktok-privacy'] as
          | 'PUBLIC_TO_EVERYONE'
          | 'MUTUAL_FOLLOW_FRIENDS'
          | 'SELF_ONLY'
          | undefined) ?? 'SELF_ONLY';
      // Caption is base64-encoded so it can carry newlines + emoji safely
      // inside an HTTP header.
      const captionB64 = req.headers['x-tiktok-caption'] as string | undefined;
      const caption = captionB64
        ? Buffer.from(captionB64, 'base64').toString('utf8')
        : undefined;

      const { publishId, finalStatus, fellBackToInbox, fallbackReason } = await postTikTokVideo({
        videoBuffer: buffer,
        caption,
        mode,
        privacyLevel: privacy,
      });

      let status: 'inbox_delivered' | 'published' | 'failed' | 'pending';
      switch (finalStatus.status) {
        case 'SEND_TO_USER_INBOX': status = 'inbox_delivered'; break;
        case 'PUBLISH_COMPLETE':    status = 'published'; break;
        case 'FAILED':              status = 'failed'; break;
        default:                    status = 'pending';
      }
      res.json({
        publishId,
        status,
        failReason: finalStatus.failReason,
        publicPostId: finalStatus.publicalyAvailablePostId,
        videoSizeBytes: buffer.byteLength,
        fellBackToInbox,
        fallbackReason,
      });
    } catch (e) {
      res.status(500).json({ error: (e as Error).message });
    }
  },
);

// Allow the UI to re-poll TikTok's publish status when the inbox processing
// takes longer than the skill's internal poll timeout.
app.get('/api/tiktok/publish-status', async (req: Request, res: Response) => {
  try {
    const publishId = req.query.publishId as string | undefined;
    if (!publishId) return res.status(400).json({ error: 'publishId manquant' });
    res.json(await fetchTikTokPublishStatus(publishId));
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

// ---------- WhatsApp CEO IA & Sentinel ----------

app.get('/api/whatsapp/config', async (_req: Request, res: Response) => {
  try {
    const db = await loadDatabase();
    res.json(db);
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

app.post('/api/whatsapp/update-phone', async (req: Request, res: Response) => {
  try {
    const { phoneNumber } = req.body as { phoneNumber?: string };
    if (!phoneNumber) return res.status(400).json({ error: 'Numéro manquant' });

    const db = await loadDatabase();
    db.userPhoneNumber = phoneNumber;
    await saveDatabase(db);

    res.json({ ok: true, userPhoneNumber: db.userPhoneNumber });
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

app.post('/api/whatsapp/initiate', async (req: Request, res: Response) => {
  try {
    const { phoneNumber } = req.body as { phoneNumber?: string };
    if (!phoneNumber) return res.status(400).json({ error: 'Numéro manquant' });

    const conversationId = await initiateWhatsAppConversation(phoneNumber);
    res.json({ ok: true, conversationId });
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

app.post('/api/whatsapp/send-kpis', async (_req: Request, res: Response) => {
  try {
    const result = await broadcastKpis();
    res.json({ ok: true, ...result });
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

app.post('/api/whatsapp/chat-simulator', async (req: Request, res: Response) => {
  try {
    const { message, conversationId } = req.body as { message?: string; conversationId?: string };
    if (!message) return res.status(400).json({ error: 'message manquant' });
    const convId = conversationId || 'web-chat-simulator';

    const result = await processUserMessage(convId, message);
    const updatedDb = await loadDatabase();

    res.json({
      reply: result.reply,
      activeBusinessId: result.activeBusinessId,
      db: updatedDb,
    });
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

// ---------- WhatsApp Prompts Endpoints ----------

app.get('/api/whatsapp/prompts', async (_req: Request, res: Response) => {
  try {
    const db = await loadDatabase();
    res.json({
      ceoPrompt: db.ceoPrompt || DEFAULT_CEO_PROMPT,
      sentinelPrompt: db.sentinelPrompt || DEFAULT_SENTINEL_PROMPT,
    });
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

app.post('/api/whatsapp/prompts', async (req: Request, res: Response) => {
  try {
    const { ceoPrompt, sentinelPrompt } = req.body as { ceoPrompt?: string; sentinelPrompt?: string };
    const db = await loadDatabase();
    
    if (ceoPrompt !== undefined) {
      db.ceoPrompt = ceoPrompt;
      updatePrompts(ceoPrompt, db.sentinelPrompt || DEFAULT_SENTINEL_PROMPT);
    }
    if (sentinelPrompt !== undefined) {
      db.sentinelPrompt = sentinelPrompt;
      updatePrompts(db.ceoPrompt || DEFAULT_CEO_PROMPT, sentinelPrompt);
    }
    
    await saveDatabase(db);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

// ---------- WhatsApp Webhook (Deduplicated & Asynchronous) ----------

const processedMessageIds = new Set<string>();
const activeConversations = new Set<string>();

app.post('/api/whatsapp/webhook', async (req: Request, res: Response) => {
  try {
    console.log('[whatsapp-webhook] Received webhook payload:', JSON.stringify(req.body));

    const body = req.body as {
      event?: string;
      data?: {
        messageId?: string;
        conversationId?: string;
        text?: string;
        message?: {
          id?: string;
          text?: string;
          conversationId?: string;
          direction?: string;
        };
        thread?: {
          id?: string;
        };
      };
      message?: {
        id?: string;
        conversationId?: string;
        text?: string;
        direction?: string;
      };
      conversation?: {
        id?: string;
      };
    };

    if (body.event !== 'message.received') {
      return res.status(200).send('Event non géré');
    }

    let conversationId = '';
    let text = '';
    let msgId = '';
    let direction = '';

    // 1. Try direct root structures (Zernio real format)
    if (body.message) {
      conversationId = body.message.conversationId || '';
      text = body.message.text || '';
      msgId = body.message.id || '';
      direction = body.message.direction || '';
    }
    if (!conversationId && body.conversation) {
      conversationId = body.conversation.id || '';
    }

    // 2. Try nested body.data structure as a fallback
    if ((!conversationId || !text) && body.data) {
      const data = body.data;
      conversationId = conversationId || data.conversationId || (data.thread && data.thread.id) || (data.message && data.message.conversationId) || '';
      text = text || data.text || (data.message && data.message.text) || '';
      msgId = msgId || data.messageId || (data.message && data.message.id) || '';
      direction = direction || (data.message && data.message.direction) || '';
    }

    // If direction is explicitly set and not incoming (i.e. outgoing/bot's own message), ignore it
    if (direction && direction !== 'incoming') {
      console.log(`[whatsapp-webhook] Ignoring non-incoming message (direction: ${direction})`);
      return res.status(200).send('Ignored outgoing message');
    }

    if (!conversationId || !text) {
      console.warn('[whatsapp-webhook] Webhook received message but could not find conversationId or text in payload:', JSON.stringify(body));
      return res.status(400).send('Missing conversationId or text in webhook payload');
    }

    // Deduplication check
    if (msgId) {
      if (processedMessageIds.has(msgId)) {
        console.log(`[whatsapp-webhook] Duplicate message detected (msgId: ${msgId}). Skipping.`);
        return res.status(200).json({ status: 'ok', duplicate: true });
      }
      processedMessageIds.add(msgId);
      // Keep memory bounded
      if (processedMessageIds.size > 1000) {
        const firstValue = processedMessageIds.values().next().value;
        if (firstValue !== undefined) {
          processedMessageIds.delete(firstValue);
        }
      }
    }

    // Concurrency lock to prevent multiple concurrent Claude calls for the same conversation
    if (activeConversations.has(conversationId)) {
      console.log(`[whatsapp-webhook] Conversation ${conversationId} is currently being processed. Ignoring to prevent concurrent loops.`);
      return res.status(200).json({ status: 'ok', processing: true });
    }

    console.log(`[whatsapp-webhook] Processing message asynchronously: msgId=${msgId}, conversationId=${conversationId}: "${text}"`);
    
    // Respond immediately to Zernio to prevent timeout and retries
    res.status(200).json({ status: 'ok', received: true });

    activeConversations.add(conversationId);

    // Process in background
    (async () => {
      try {
        const result = await processUserMessage(conversationId, text);
        await sendWhatsAppMessage(conversationId, result.reply);
        console.log(`[whatsapp-webhook] Successfully replied to msgId=${msgId}`);
      } catch (err) {
        console.error(`[whatsapp-webhook] Asynchronous processing error for msgId=${msgId}:`, err);
      } finally {
        activeConversations.delete(conversationId);
        console.log(`[whatsapp-webhook] Released lock for conversation ${conversationId}`);
      }
    })();

  } catch (e) {
    console.error('[whatsapp-webhook] Error in webhook router:', e);
    if (!res.headersSent) {
      res.status(500).json({ error: (e as Error).message });
    }
  }
});

app.listen(PORT, () => {
  console.log(
    `AI Skills Hub on http://localhost:${PORT} — ${ALL_SKILLS.length} skills registered`,
  );
});
