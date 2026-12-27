# Architecture

```
Browser ── /api/chat (SSE) ──> Genie agent ── MCP (in-process) ──┐
Claude / Cursor / Inspector ── POST /mcp (bearer token) ────────>├─ MCP tools ─> services ─> Postgres
Browser ── REST: auth, cart, orders, live events ────────────────┘                  │
                                                          catalogue cache, order simulator
```

One Node process, so there is one thing to deploy. Business rules live in `src/services` and `src/domain`; MCP, HTTP and the agent only call them.

## Why the confirmation id lives in code

A prompt can ask a model to wait for "yes", but cannot force it. `place_order` needs an id that only `preview_order` creates. The id is random, belongs to one user, expires, works once, and is tied to a hash of the cart, prices, constraints and address. It is consumed by a single `UPDATE`, so two concurrent calls cannot both succeed.

**Limit:** an MCP server cannot see the human. An external assistant could call preview and place back to back. It is told not to, but the guarantee of a human "yes" exists only in Genie.

## How Genie gets consent

`place_order` is removed from the model's tool list. After a preview, `agent.ts` waits for the next message. Only a plain "yes" (English or Hinglish) places the order, and code makes the call. Anything else discards the pending preview. Above ₹2,000 it asks twice. For external clients, `place_order` requires `confirm_high_value: true`.

## Guardrails

- Diet and allergens are checked when searching, adding, previewing and placing.
- A request can tighten the profile's diet and allergens, never loosen them. "Nuts" includes peanuts. Missing allergen data counts as unsafe for allergic users.
- Constraints said in chat are read by code (`intent.ts`), forced into tool arguments and stored on the cart.
- Genie's model cannot raise the budget: `max_total` is taken only from the user's words.
- **Injection:** restaurant descriptions are never returned by any tool. Names are trimmed of instruction-like text. Tools are scoped to the signed-in user, so injected text has no way to reach another account.

**Limits:** `intent.ts` is pattern matching and can miss unusual phrasing; the profile rules still apply. The name filter is a heuristic. External assistants must pass request-level constraints themselves.

## Ask or act

The model decides, guided by one rule: ask a single question only when the answer would change what gets ordered. Asking is safe and ordering is gated, so a wrong guess costs one "no".

## Data

`users`, `tokens` (SHA-256 hashes), `restaurants`, `dishes`, `carts` (one per user, one restaurant), `confirmations`, `orders` (price snapshot), `chats`. Passwords use scrypt. The read-only catalogue is cached in memory.

## ETA and lifecycle

ETA = longest dish prep time + straight-line distance at 20 km/h. Order status follows elapsed time and is stored, so it survives restarts.

## Known limits

Rate limits and the chat lock are in memory, so run one instance. There are no payments, and totals are item prices only (no fees or taxes).
