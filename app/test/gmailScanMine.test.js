// v1.4 spec 07: POST /api/gmail?action=scan-mine scans the signed-in user's own mailboxes now,
// instead of waiting up to 10 minutes for the cron tick, so onboarding ends with data on screen.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const state = vi.hoisted(() => ({ user: null, tokens: [], updates: [], scanned: [], limited: false, background: [], claims: [], noClaimColumn: false, upserts: [] }))

vi.mock('../api/_lib/supabaseAdmin.js', () => {
  // Minimal chainable query: select('*').eq('user_id', id) filters tokens; update().eq() records.
  const db = {
    from: table => {
      const q = { filters: [] }
      const api = {
        select: () => api,
        eq: (col, val) => { q.filters.push([col, val]); return api },
        order: () => api,
        maybeSingle: async () => ({ data: table === 'user_settings' && state.cycle ? { value: state.cycle } : null, error: null }),
        update: patch => { q.patch = patch; return api },
        or: expr => { q.or = expr; return api },
        upsert: (row, opts) => { state.upserts.push({ table, row, opts }); return api },
        then: (resolve) => {
          if (q.patch && q.or) {
            // The claim: update ... where id = X and (scan_claimed_at is null or < cutoff).
            if (state.noClaimColumn) return resolve({ data: null, error: { code: '42703', message: 'column "scan_claimed_at" does not exist' } })
            const cutoff = q.or.match(/lt\.(.+)$/)[1]
            const row = state.tokens.find(t => q.filters.every(([c, v]) => t[c] === v))
            const free = row && (!row.scan_claimed_at || row.scan_claimed_at < cutoff)
            if (free) { row.scan_claimed_at = q.patch.scan_claimed_at; state.claims.push(row.connected_email) }
            return resolve({ data: free ? [{ id: row.id }] : [], error: null })
          }
          if (q.patch) { state.updates.push({ table, patch: q.patch, filters: q.filters }); return resolve({ error: null }) }
          const rows = table === 'gmail_tokens' ? state.tokens.filter(t => q.filters.every(([c, v]) => t[c] === v)) : []
          return resolve({ data: rows, error: null })
        },
      }
      return api
    },
  }
  return { supabaseAdmin: () => db, requireUser: async () => state.user }
})
vi.mock('../api/_lib/emailPipeline.js', () => ({
  orderConnections: c => c,
  scanGmailConnection: async conn => {
    state.scanned.push(conn.connected_email)
    if (state.slowScanMs) { state.scanBeganAt = Date.now(); await new Promise(r => setTimeout(r, state.slowScanMs)) }
    return conn.noKey
      ? { threadProgress: {}, cursor: null, scanned: 0, skipped: 'no_ai_key' }
      : { threadProgress: { t: 1 }, cursor: 'c', scanned: 3, pushes: [] }
  },
}))
vi.mock('../api/_lib/pushes.js', () => ({ runUserPushes: async () => ({ skipped: 'no_topic' }), pushSettingsFor: async () => null, sendPush: async () => true }))
vi.mock('@vercel/functions', () => ({ waitUntil: p => { state.background.push(p) } }))
vi.mock('../api/_lib/googleOAuth.js', async orig => ({ ...(await orig()), consumeOAuthNonce: () => true, issueOAuthNonce: () => 'n1' }))
vi.mock('../api/_lib/crypto.js', () => ({ encrypt: s => `enc:${s}`, decrypt: s => s.replace(/^enc:/, '') }))
vi.mock('../api/_lib/llm.js', () => ({ llmForUser: async () => null }))
vi.mock('../api/_lib/rateLimit.js', () => ({
  checkRateLimit: async (_u, tier) => ({ limited: tier === 'SCAN' && state.limited, retryAfter: 60 }),
  sendRateLimited: (res, retryAfter) => { res.setHeader('Retry-After', String(retryAfter)); res.status(429); res.end() },
}))

const { default: handler } = await import('../api/gmail.js')

function mockRes() {
  const res = { statusCode: 200, headers: {}, body: '' }
  res.setHeader = (k, v) => { res.headers[k.toLowerCase()] = v }
  res.writeHead = (status) => { res.statusCode = status }
  res.end = (b = '') => { res.body = b }
  res.status = s => { res.statusCode = s; return res }
  res.json = b => { res.body = b; return res }
  return res
}
const scanMine = () => ({ method: 'POST', query: { action: 'scan-mine' }, headers: { host: 'app.example.com' } })

beforeEach(() => {
  state.user = { id: 'u1' }
  state.cycle = null
  state.tokens = [
    { id: 1, user_id: 'u1', connected_email: 'me@x.com', last_scanned_at: null },
    { id: 2, user_id: 'u2', connected_email: 'other@x.com', last_scanned_at: null },
  ]
  state.updates = []; state.scanned = []; state.limited = false; state.background = []; state.claims = []; state.noClaimColumn = false; state.slowScanMs = 0; state.upserts = []
})

describe('POST /api/gmail?action=scan-mine', () => {
  it('rejects a request with no session', async () => {
    state.user = null
    const res = mockRes()
    await handler(scanMine(), res)
    expect(res.statusCode).toBe(401)
    expect(state.scanned).toEqual([])
  })

  it('scans only the caller\'s own mailboxes and records the scan', async () => {
    const res = mockRes()
    await handler(scanMine(), res)
    expect(res.statusCode).toBe(200)
    expect(state.scanned).toEqual(['me@x.com'])
    expect(res.body.results).toEqual([expect.objectContaining({ email: 'me@x.com', scanned: 3 })])
    expect(state.updates[0].patch).toHaveProperty('last_scanned_at')
  })

  it('skips connected mailboxes after a cycle is ended', async () => {
    state.cycle = { endedAt: '2026-12-18T12:00:00Z' }
    const res = mockRes()
    await handler(scanMine(), res)
    expect(res.body.results).toEqual([{ email: 'me@x.com', skipped: 'cycle_ended' }])
    expect(state.scanned).toEqual([])
    expect(state.claims).toEqual([])
  })

  it('stamps last_scanned_at with when the scan began, so a long scan does not skip the next tick', async () => {
    state.slowScanMs = 30
    const res = mockRes()
    await handler(scanMine(), res)
    expect(new Date(state.updates[0].patch.last_scanned_at).getTime()).toBeLessThanOrEqual(state.scanBeganAt)
  })

  it('honors the per-mailbox cooldown so it never doubles up with the cron', async () => {
    state.tokens[0].last_scanned_at = new Date(Date.now() - 60000).toISOString()
    const res = mockRes()
    await handler(scanMine(), res)
    expect(state.scanned).toEqual([])
    expect(res.body.results[0]).toMatchObject({ email: 'me@x.com', skipped: 'cooldown' })
  })

  it('does not stamp last_scanned_at when the scan was skipped for want of a key', async () => {
    state.tokens[0].noKey = true
    const res = mockRes()
    await handler(scanMine(), res)
    expect(res.body.results[0]).toMatchObject({ skipped: 'no_ai_key' })
    expect(state.updates.filter(u => 'last_scanned_at' in u.patch)).toEqual([])
    expect(state.updates.at(-1).patch).toEqual({ scan_claimed_at: null }) // claim released
  })

  it('is rate limited on its own tier', async () => {
    state.limited = true
    const res = mockRes()
    await handler(scanMine(), res)
    expect(res.statusCode).toBe(429)
    expect(state.scanned).toEqual([])
  })
})

// The external pinger (cron-job.org free tier) gives up after 30 s, but a scan may take 240 s,
// so the cron path acks at once and finishes under waitUntil.
describe('POST /api/gmail (cron)', () => {
  const cron = (query = {}) => ({ method: 'POST', query, headers: { host: 'app.example.com', 'x-cron-secret': 'cron-test-secret' } })
  let prev
  beforeEach(() => { prev = process.env.CRON_SECRET; process.env.CRON_SECRET = 'cron-test-secret' })
  afterEach(() => { process.env.CRON_SECRET = prev })

  it('answers 202 before the scan runs, then finishes it under waitUntil', async () => {
    const res = mockRes()
    await handler(cron(), res)
    expect(res.statusCode).toBe(202)
    expect(res.body).toEqual({ accepted: true, connections: 2 })
    expect(state.background).toHaveLength(1)
    await state.background[0]
    expect(state.scanned.sort()).toEqual(['me@x.com', 'other@x.com'])
    expect(state.updates.filter(u => u.table === 'gmail_tokens')).toHaveLength(2)
  })

  it('?wait=1 holds the response for the summary', async () => {
    const res = mockRes()
    await handler(cron({ wait: '1' }), res)
    expect(res.statusCode).toBe(200)
    expect(res.body.results).toHaveLength(2)
    expect(state.background).toEqual([])
  })

  it('a wrong secret starts nothing', async () => {
    const res = mockRes()
    await handler({ ...cron(), headers: { 'x-cron-secret': 'nope' } }, res)
    expect(res.statusCode).toBe(401)
    expect(state.background).toEqual([])
    expect(state.scanned).toEqual([])
  })
})

// Overlapping runs (a slow tick, a manual test run, "Scan now") must not scan the same mailbox
// at once: together they blew through Gmail's per-user quota (403) on 2026-11-02.
describe('per-mailbox scan claim', () => {
  it('skips a mailbox another run is scanning right now', async () => {
    state.tokens[0].scan_claimed_at = new Date(Date.now() - 60000).toISOString()
    const res = mockRes()
    await handler(scanMine(), res)
    expect(state.scanned).toEqual([])
    expect(res.body.results[0]).toMatchObject({ email: 'me@x.com', skipped: 'in_progress' })
  })

  it('takes over a stale claim from a run that died', async () => {
    state.tokens[0].scan_claimed_at = new Date(Date.now() - 10 * 60000).toISOString()
    const res = mockRes()
    await handler(scanMine(), res)
    expect(state.scanned).toEqual(['me@x.com'])
  })

  it('claims before scanning and releases with the result', async () => {
    const res = mockRes()
    await handler(scanMine(), res)
    expect(state.claims).toEqual(['me@x.com'])
    expect(state.updates[0].patch).toMatchObject({ scan_claimed_at: null, last_scanned_at: expect.any(String) })
  })

  it('still scans before the column exists (code deployed ahead of the migration)', async () => {
    state.noClaimColumn = true
    const res = mockRes()
    await handler(scanMine(), res)
    expect(state.scanned).toEqual(['me@x.com'])
    expect(state.updates[0].patch).not.toHaveProperty('scan_claimed_at')
  })
})

// Reconnecting a mailbox (new refresh token) must keep where its scan got to. Deleting the row
// and connecting again reset thread_progress + scan_cursor, so the next tick re-read 45 days.
describe('Gmail reconnect keeps scan progress', () => {
  it('start passes the account as login_hint so Reconnect lands on the same mailbox', async () => {
    const res = mockRes()
    await handler({ method: 'GET', query: { action: 'start', email: 'me@x.com' }, headers: { host: 'app.example.com' } }, res)
    expect(new URL(res.body.authUrl).searchParams.get('login_hint')).toBe('me@x.com')
  })

  it('start ignores a login_hint that is not an email address', async () => {
    const res = mockRes()
    await handler({ method: 'GET', query: { action: 'start', email: 'not an email' }, headers: { host: 'app.example.com' } }, res)
    expect(new URL(res.body.authUrl).searchParams.has('login_hint')).toBe(false)
  })

  it('the OAuth callback writes only the token, never thread_progress / scan_cursor / last_scanned_at', async () => {
    const realFetch = globalThis.fetch
    globalThis.fetch = vi.fn(async url => ({
      ok: true,
      json: async () => String(url).includes('userinfo') ? { email: 'me@x.com' } : { access_token: 'at', refresh_token: 'rt' },
    }))
    try {
      const state_ = `enc:${JSON.stringify({ userId: 'u1', nonce: 'n1', exp: Date.now() + 60000 })}`
      const res = mockRes()
      await handler({ method: 'GET', query: { code: 'c', state: state_ }, headers: { host: 'app.example.com' } }, res)
      expect(res.statusCode).toBe(302)
      expect(state.upserts).toHaveLength(1)
      expect(Object.keys(state.upserts[0].row).sort()).toEqual(['connected_email', 'refresh_token_ciphertext', 'user_id'])
      expect(state.upserts[0].opts).toEqual({ onConflict: 'user_id,connected_email' })
    } finally { globalThis.fetch = realFetch }
  })
})
