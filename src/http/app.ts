import express, { type NextFunction, type Request, type Response } from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { newChat, runTurn, type ChatState } from '../agent/agent.ts';
import type { Llm } from '../agent/llm.ts';
import { AppError } from '../errors.ts';
import { config } from '../config.ts';
import { createMcpServer } from '../mcp/server.ts';
import { Credentials, ProfileInput } from '../services/auth.ts';
import type { Services } from '../services/index.ts';

const CITY_ALIASES: Record<string, string> = { bangalore: 'bengaluru', bengaluru: 'bangalore', bombay: 'mumbai', 'new delhi': 'delhi', gurgaon: 'gurugram', madras: 'chennai' };

export function createApp(services: Services, llm: Llm) {
  const { auth, catalog, carts, orders, db } = services;
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '64kb' }));
  app.use(express.static(fileURLToPath(new URL('../../public', import.meta.url))));

  const hits = new Map<string, { n: number; reset: number }>();
  const limit = (max: number) => (req: Request, _res: Response, next: NextFunction) => {
    const key = `${req.ip}:${req.path}`, now = Date.now();
    const h = hits.get(key);
    if (!h || h.reset < now) hits.set(key, { n: 1, reset: now + 60_000 });
    else if (++h.n > max) throw new AppError('RATE_LIMITED', 'Too many requests; try again in a minute.', 429);
    next();
  };
  const user = (req: Request) => auth.userForToken(req.headers.authorization);

  /** Maps a typed city to the catalogue's spelling and rejects cities Twiggy does not serve. */
  const city = (name: string): string => {
    const wanted = name.toLowerCase();
    const hit = catalog.cities().find((c) => c.toLowerCase() === wanted || c.toLowerCase() === CITY_ALIASES[wanted]);
    if (!hit) throw new AppError('UNKNOWN_CITY', `Twiggy serves: ${catalog.cities().join(', ')}.`);
    return hit;
  };

  app.get('/healthz', (_req, res) => void res.json({ ok: true }));
  app.get('/api/status', (_req, res) => void res.json({ ok: true, aiConfigured: Boolean(config.llm.baseUrl && config.llm.apiKey && config.llm.model), catalogueCount: { restaurants: catalog.restaurants.size, dishes: catalog.dishes.size }, demoMode: true }));
  app.get('/api/cities', (_req, res) => void res.json(catalog.cities()));

  // Safe, profile-aware discovery feed for the browser UI. The catalogue applies the same dietary and allergen rules as the agent.
  app.get('/api/discover', async (req, res) => {
    const u = await user(req);
    const query = z.object({ q: z.string().trim().max(100).optional(), maxPrice: z.coerce.number().int().positive().optional(), vegOnly: z.enum(['true','false']).optional(), limit: z.coerce.number().int().min(1).max(60).optional() }).parse(req.query);
    res.json(catalog.search(u, { query: query.q, maxPrice: query.maxPrice, vegOnly: query.vegOnly === 'true', limit: query.limit ?? 48 }));
  });

  app.post('/api/signup', limit(20), async (req, res) => {
    const creds = Credentials.parse(req.body);
    const profile = ProfileInput.parse(req.body.profile);
    res.json({ token: await auth.signup(creds, { ...profile, city: city(profile.city) }) });
  });
  app.post('/api/login', limit(20), async (req, res) => void res.json({ token: await auth.login(Credentials.parse(req.body)) }));

  app.post('/api/eval/token', limit(120), async (req, res) => {
    const body = ProfileInput.pick({ diet: true, allergens: true, city: true, budget: true }).parse(req.body);
    const profile = { ...body, city: city(body.city), name: 'Eval user', address: '1 Test Street' };
    res.json({ token: await auth.createEvalUser(profile) });
  });

  app.get('/api/me', async (req, res) => void res.json(await user(req)));
  app.put('/api/me', async (req, res) => {
    const u = await user(req);
    const profile = ProfileInput.parse(req.body);
    await auth.updateProfile(u.id, { ...profile, city: city(profile.city) });
    res.json({ ok: true });
  });
  app.post('/api/mcp-token', async (req, res) => void res.json({ token: await auth.issueToken((await user(req)).id) }));

  app.get('/api/cart', async (req, res) => void res.json(await carts.view(await user(req))));
  app.post('/api/cart/:dishId', async (req, res) => {
    const { quantity, replaceCart } = z.object({ quantity: z.number().int().min(1).max(20).default(1), replaceCart: z.boolean().default(false) }).parse(req.body ?? {});
    res.json(await carts.add(await user(req), req.params.dishId, quantity, {}, replaceCart));
  });
  app.patch('/api/cart/:dishId', async (req, res) => {
    const { quantity } = z.object({ quantity: z.number().int().min(0).max(20) }).parse(req.body);
    res.json(await carts.setQuantity(await user(req), req.params.dishId, quantity, {}));
  });
  app.get('/api/orders', async (req, res) => void res.json(await orders.list(await user(req))));
  app.post('/api/orders/:id/cancel', async (req, res) => void res.json(await orders.cancel(await user(req), req.params.id)));

  const sse = (res: Response) => {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', 'x-accel-buffering': 'no' });
    return (data: unknown) => res.write(`data: ${JSON.stringify(data)}\n\n`);
  };

  // Live order tracking.
  app.get('/api/events', async (req, res) => {
    const u = await user(req);
    const send = sse(res);
    const onOrder = (order: unknown) => send(order);
    orders.events.on(u.id, onOrder);
    const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
    res.on('close', () => {
      clearInterval(ping);
      orders.events.off(u.id, onOrder);
    });
  });

  const busy = new Set<string>();
  app.post('/api/chat', limit(30), async (req, res) => {
    const u = await user(req);
    const { message } = z.object({ message: z.string().trim().min(1).max(1000) }).parse(req.body);
    if (busy.has(u.id)) throw new AppError('BUSY', 'Genie is still answering your last message.', 409);
    busy.add(u.id);
    const send = sse(res);
    try {
      const [row] = await db.query('SELECT state FROM chats WHERE user_id = $1', [u.id]);
      const state: ChatState = row ? JSON.parse(row.state) : newChat();
      await runTurn(services, llm, u, state, message, send);
      await db.query('INSERT INTO chats VALUES ($1,$2) ON CONFLICT (user_id) DO UPDATE SET state = $2', [u.id, JSON.stringify(state)]);
    } catch (e) {
      console.error('chat failed', e);
      const detail = e instanceof Error ? e.message : String(e);
      const friendly = !config.llm.apiKey ? 'AI chat is not configured yet. Add your Gemini API key to LLM_API_KEY in the .env file, save it, and restart the server.'
        : /401|403|api.?key|unauthorized/i.test(detail) ? 'The AI provider rejected the API key. Check that LLM_API_KEY in .env is valid, then restart the server.'
        : /429|quota|resource.?exhausted/i.test(detail) ? 'The AI provider quota or rate limit was reached. Wait a little and try again.'
        : /404|model.*not found/i.test(detail) ? 'The configured AI model was not found. Check LLM_BASE_URL and LLM_MODEL in .env.'
        : 'Genie could not complete the AI request. Check your internet connection and the server terminal, then try again.';
      send({ type: 'error', message: friendly });
    } finally {
      busy.delete(u.id);
      res.end();
    }
  });
  app.delete('/api/chat', async (req, res) => {
    const u = await user(req);
    await db.query('DELETE FROM chats WHERE user_id = $1', [u.id]);
    await carts.clear(u.id);
    res.json({ ok: true });
  });

  // Remote MCP over Streamable HTTP, stateless: every request authenticates on its own.
  app.post('/mcp', async (req, res) => {
    const u = await user(req);
    const server = createMcpServer(services, u);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => void server.close());
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });
  app.all('/mcp', (_req, res) => void res.status(405).set('allow', 'POST').json({ error: 'Use POST.' }));

  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof z.ZodError) return void res.status(400).json({ error: { code: 'INVALID_INPUT', message: z.prettifyError(err) } });
    const status = err instanceof AppError ? err.status : (err.status ?? 500);
    if (status >= 500) console.error(err);
    if (res.headersSent) return void res.end();
    res.status(status).json({ error: { code: err.code ?? 'INTERNAL', message: status >= 500 ? 'Something went wrong.' : err.message } });
  });
  return app;
}
