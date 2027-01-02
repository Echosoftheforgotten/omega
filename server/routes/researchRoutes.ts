import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../auth';
import { config } from '../config';
import { ingestDocument } from '../rag/retriever';
import { runPublicResearch } from '../tools/publicResearch';
import { htmlToPlainText, validateSafePublicUrl } from '../tools/webResearch';
import { checkAuthRateLimit } from './authRoutes';

export const researchRouter = Router();
researchRouter.use(requireAuth);

const researchRequestSchema = z.object({
  query: z.string().trim().min(1).max(240),
  source: z
    .enum([
      'auto',
      'web',
      'news',
      'papers',
      'biomed',
      'code',
      'weather',
      'finance',
      'earthquakes',
      'dictionary',
      'books',
      'space',
      'geography',
      'biology',
    ])
    .optional()
    .default('auto'),
  limit: z.number().int().min(1).max(6).optional().default(5),
});

const saveResearchSchema = z.object({
  title: z.string().trim().min(1).max(240),
  url: z.string().trim().url().max(2000),
  snippet: z.string().max(4000).optional().default(''),
  source: z.string().max(120).optional().default('Public Research'),
  publishedAt: z.string().max(60).optional(),
  fetchFullPage: z.boolean().optional().default(true),
});

researchRouter.post('/', async (req, res) => {
  const parsed = researchRequestSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a valid search query (1 to 240 characters).' });
    return;
  }

  const limit = config.userRateLimitRpm;
  if (!checkAuthRateLimit(`research:${req.user!.id}`, limit, 60_000)) {
    res.status(429).json({ error: 'Too many requests right now. Please wait a few seconds and try again.' });
    return;
  }

  try {
    const result = await runPublicResearch(parsed.data);
    res.json(result);
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Unable to reach public research sources right now.',
    });
  }
});

researchRouter.post('/save', async (req, res) => {
  const parsed = saveResearchSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid research item.' });
    return;
  }

  if (!checkAuthRateLimit(`research_save:${req.user!.id}`, 20, 60_000)) {
    res.status(429).json({ error: 'Saving too quickly. Please wait a moment and try again.' });
    return;
  }

  const { title, url, snippet, source, publishedAt, fetchFullPage } = parsed.data;
  let bodyText = snippet.trim();
  let fetchedPage = false;

  if (fetchFullPage) {
    try {
      const safeUrl = await validateSafePublicUrl(url);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5500);
      try {
        const upstream = await fetch(safeUrl.toString(), {
          method: 'GET',
          redirect: 'manual',
          headers: {
            'User-Agent': 'ProjectOmegaBot/1.0 (+safe-reader)',
            Accept: 'text/html,text/plain,application/json',
          },
          signal: controller.signal,
        });
        if (upstream.ok) {
          const contentType = upstream.headers.get('content-type') || '';
          const raw = (await upstream.text()).slice(0, 140_000);
          const extracted = contentType.includes('html') ? htmlToPlainText(raw) : raw.trim();
          if (extracted.length > bodyText.length && extracted.length >= 120) {
            bodyText = extracted.slice(0, 30_000);
            fetchedPage = true;
          }
        }
      } finally {
        clearTimeout(timer);
      }
    } catch {
      // Safe fallback to snippet when target blocks bots, redirects, or fails SSRF checks
    }
  }

  const headerLines = [
    `Title: ${title}`,
    `Source: ${source}${publishedAt ? ` (${publishedAt})` : ''}`,
    `URL: ${url}`,
    `Saved from: Live research explorer (${fetchedPage ? 'full page excerpt' : 'search summary'})`,
    '',
    bodyText || snippet || title,
  ];

  try {
    const doc = await ingestDocument({
      userId: req.user!.id,
      title: title.slice(0, 180),
      mimeType: 'text/plain',
      rawContent: headerLines.join('\n'),
    });
    res.status(201).json({ document: doc, fetchedFullPage: fetchedPage });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to save source to Knowledge.' });
  }
});
