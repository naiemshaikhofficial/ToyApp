export type NewsletterSite = 'store' | 'blogs' | 'news' | 'admin'
export type SubscriberStatus = 'subscribed' | 'unsubscribed'

export interface D1Config {
  accountId: string
  databaseId: string
  token: string
}

export interface NewsletterSubscriber {
  email: string
  source: string
  site: NewsletterSite
  status: SubscriberStatus
  created_at: string
  updated_at: string | null
  unsubscribed_at: string | null
}

export interface NewsletterStats {
  total: number
  active: number
  unsubscribed: number
  bySite: {
    store: number
    blogs: number
    news: number
    admin: number
  }
}

export interface NewsletterCampaign {
  id: string
  subject: string
  preview_text: string | null
  campaign_type: 'manual' | 'weekly_deals'
  target_site: string
  status: string
  total_recipients: number
  sent_count: number
  failed_count: number
  error_summary: string | null
  created_by: string | null
  created_at: string
  sent_at: string | null
}

export interface NewsletterSettings {
  weekly_deals_enabled: boolean
  weekly_deals_day: string
  weekly_deals_hour_utc: number
  weekly_deals_last_sent_at: string | null
  from_name: string
  from_email: string
  reply_to: string
}

const VALID_SITES = new Set<NewsletterSite>(['store', 'blogs', 'news', 'admin'])

export function getD1NewsletterConfig(): D1Config | null {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim()
  const databaseId = process.env.CLOUDFLARE_D1_DATABASE_ID?.trim()
  const token = (
    process.env.CLOUDFLARE_STORAGE_TOKEN ||
    process.env.CLOUDFLARE_API_TOKEN
  )?.trim()

  if (!accountId || !databaseId || !token) return null
  return { accountId, databaseId, token }
}

export function normalizeEmail(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().toLowerCase() : ''
}

export function inferSiteFromRow(siteRaw: unknown, sourceRaw: unknown): NewsletterSite {
  if (typeof siteRaw === 'string') {
    const cleaned = siteRaw.trim().toLowerCase() as NewsletterSite
    if (VALID_SITES.has(cleaned)) {
      // Handle legacy rows migrated with default 'news' where source clearly identifies store/blogs
      if (cleaned === 'news' && typeof sourceRaw === 'string') {
        const src = sourceRaw.toLowerCase()
        if (src.startsWith('blog')) return 'blogs'
        if (src.startsWith('store') || src.includes('checkout')) return 'store'
      }
      return cleaned
    }
  }
  const src = String(sourceRaw || '').toLowerCase()
  if (src.startsWith('blog') || src.includes('blog')) return 'blogs'
  if (src.startsWith('store') || src.includes('checkout')) return 'store'
  if (src.startsWith('admin')) return 'admin'
  return 'news'
}

let schemaReady = false

async function runD1(
  cfg: D1Config,
  sql: string,
  params: (string | number | null)[] = []
): Promise<any[]> {
  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${cfg.accountId}/d1/database/${cfg.databaseId}/query`
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(params.length > 0 ? { sql, params } : { sql }),
    signal: AbortSignal.timeout(8000),
  })

  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`Cloudflare D1 HTTP ${res.status}: ${text.slice(0, 200)}`)
  }

  const data = await res.json().catch(() => null)
  if (!data?.success) {
    throw new Error(data?.errors?.[0]?.message || 'Cloudflare D1 query failed')
  }

  const first = Array.isArray(data?.result) ? data.result[0] : data?.result
  return Array.isArray(first?.results) ? first.results : []
}

export async function ensureAdminD1Schema(cfg: D1Config): Promise<void> {
  if (schemaReady) return

  await runD1(
    cfg,
    `CREATE TABLE IF NOT EXISTS newsletter_subscribers (
      email TEXT PRIMARY KEY,
      source TEXT,
      site TEXT NOT NULL DEFAULT 'news',
      status TEXT NOT NULL DEFAULT 'subscribed',
      created_at TEXT NOT NULL,
      updated_at TEXT,
      unsubscribed_at TEXT
    );`
  )

  const info = await runD1(cfg, `PRAGMA table_info(newsletter_subscribers);`)
  const cols = new Set(info.map((r: any) => String(r.name || '').toLowerCase()))
  const alters: string[] = []
  if (!cols.has('site')) alters.push(`ALTER TABLE newsletter_subscribers ADD COLUMN site TEXT NOT NULL DEFAULT 'news';`)
  if (!cols.has('status')) alters.push(`ALTER TABLE newsletter_subscribers ADD COLUMN status TEXT NOT NULL DEFAULT 'subscribed';`)
  if (!cols.has('updated_at')) alters.push(`ALTER TABLE newsletter_subscribers ADD COLUMN updated_at TEXT;`)
  if (!cols.has('unsubscribed_at')) alters.push(`ALTER TABLE newsletter_subscribers ADD COLUMN unsubscribed_at TEXT;`)
  for (const ddl of alters) {
    await runD1(cfg, ddl).catch(() => {})
  }

  await runD1(
    cfg,
    `CREATE TABLE IF NOT EXISTS newsletter_campaigns (
      id TEXT PRIMARY KEY,
      subject TEXT NOT NULL,
      preview_text TEXT,
      body_html TEXT,
      campaign_type TEXT NOT NULL DEFAULT 'manual',
      target_site TEXT NOT NULL DEFAULT 'all',
      status TEXT NOT NULL DEFAULT 'sent',
      total_recipients INTEGER NOT NULL DEFAULT 0,
      sent_count INTEGER NOT NULL DEFAULT 0,
      failed_count INTEGER NOT NULL DEFAULT 0,
      error_summary TEXT,
      created_by TEXT,
      created_at TEXT NOT NULL,
      sent_at TEXT
    );`
  )

  await runD1(
    cfg,
    `CREATE TABLE IF NOT EXISTS newsletter_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );`
  )

  schemaReady = true
}

function mapSubscriberRow(row: any): NewsletterSubscriber {
  const email = normalizeEmail(row.email)
  const source = String(row.source || 'news')
  return {
    email,
    source,
    site: inferSiteFromRow(row.site, source),
    status: String(row.status || 'subscribed').toLowerCase() === 'unsubscribed' ? 'unsubscribed' : 'subscribed',
    created_at: String(row.created_at || ''),
    updated_at: row.updated_at ? String(row.updated_at) : null,
    unsubscribed_at: row.unsubscribed_at ? String(row.unsubscribed_at) : null,
  }
}

export async function getAllSubscribersDedupedD1(cfg: D1Config): Promise<NewsletterSubscriber[]> {
  await ensureAdminD1Schema(cfg)
  const rows = await runD1(
    cfg,
    `SELECT email, source, site, status, created_at, updated_at, unsubscribed_at FROM newsletter_subscribers ORDER BY created_at DESC;`
  )

  // Secondary in-memory safeguard deduplicating mixed-case legacy emails if any ever existed
  const deduped = new Map<string, NewsletterSubscriber>()
  for (const r of rows) {
    const mapped = mapSubscriberRow(r)
    if (mapped.email && !deduped.has(mapped.email)) {
      deduped.set(mapped.email, mapped)
    }
  }
  return Array.from(deduped.values())
}

export function computeSubscriberStats(subscribers: NewsletterSubscriber[]): NewsletterStats {
  const bySite = { store: 0, blogs: 0, news: 0, admin: 0 }
  let active = 0
  let unsubscribed = 0

  for (const sub of subscribers) {
    if (sub.status === 'unsubscribed') {
      unsubscribed += 1
    } else {
      active += 1
    }
    bySite[sub.site] = (bySite[sub.site] || 0) + 1
  }

  return {
    total: subscribers.length,
    active,
    unsubscribed,
    bySite,
  }
}

export async function upsertSubscriberD1(
  cfg: D1Config,
  params: { email: string; source: string; site: NewsletterSite }
): Promise<{ alreadySubscribed: boolean; reactivated: boolean }> {
  const email = normalizeEmail(params.email)
  const now = new Date().toISOString()
  await ensureAdminD1Schema(cfg)

  const existing = await runD1(
    cfg,
    `SELECT email, status FROM newsletter_subscribers WHERE LOWER(email) = ? LIMIT 1;`,
    [email]
  )

  if (existing.length > 0) {
    const st = String(existing[0].status || 'subscribed').toLowerCase()
    if (st === 'unsubscribed') {
      await runD1(
        cfg,
        `UPDATE newsletter_subscribers SET status = 'subscribed', unsubscribed_at = NULL, source = ?, site = ?, updated_at = ? WHERE LOWER(email) = ?;`,
        [params.source, params.site, now, email]
      )
      return { alreadySubscribed: false, reactivated: true }
    }
    return { alreadySubscribed: true, reactivated: false }
  }

  await runD1(
    cfg,
    `INSERT OR IGNORE INTO newsletter_subscribers (email, source, site, status, created_at, updated_at) VALUES (?, ?, ?, 'subscribed', ?, ?);`,
    [email, params.source, params.site, now, now]
  )

  return { alreadySubscribed: false, reactivated: false }
}

export async function updateSubscriberStatusD1(
  cfg: D1Config,
  email: string,
  status: SubscriberStatus
): Promise<void> {
  const normalized = normalizeEmail(email)
  const now = new Date().toISOString()
  await ensureAdminD1Schema(cfg)

  await runD1(
    cfg,
    `UPDATE newsletter_subscribers SET status = ?, unsubscribed_at = ?, updated_at = ? WHERE LOWER(email) = ?;`,
    [status, status === 'unsubscribed' ? now : null, now, normalized]
  )
}

export async function deleteSubscriberD1(cfg: D1Config, email: string): Promise<void> {
  const normalized = normalizeEmail(email)
  await ensureAdminD1Schema(cfg)
  await runD1(cfg, `DELETE FROM newsletter_subscribers WHERE LOWER(email) = ?;`, [normalized])
}

export async function getNewsletterSettingsD1(cfg: D1Config): Promise<NewsletterSettings> {
  await ensureAdminD1Schema(cfg)
  const rows = await runD1(cfg, `SELECT key, value FROM newsletter_settings;`)
  const map = new Map<string, string>()
  for (const r of rows) {
    map.set(String(r.key), String(r.value))
  }

  return {
    weekly_deals_enabled: map.get('weekly_deals_enabled') === 'true',
    weekly_deals_day: map.get('weekly_deals_day') || 'friday',
    weekly_deals_hour_utc: Number(map.get('weekly_deals_hour_utc') || 14),
    weekly_deals_last_sent_at: map.get('weekly_deals_last_sent_at') || null,
    from_name: map.get('from_name') || 'Producer Toy',
    from_email: map.get('from_email') || process.env.AWS_SES_FROM_EMAIL?.trim() || 'newsletter@producertoy.com',
    reply_to: map.get('reply_to') || process.env.AWS_SES_REPLY_TO?.trim() || 'support@producertoy.com',
  }
}

export async function saveNewsletterSettingsD1(
  cfg: D1Config,
  updates: Partial<NewsletterSettings>
): Promise<NewsletterSettings> {
  await ensureAdminD1Schema(cfg)
  const now = new Date().toISOString()

  const pairs: Array<[string, string]> = []
  if (typeof updates.weekly_deals_enabled === 'boolean') {
    pairs.push(['weekly_deals_enabled', updates.weekly_deals_enabled ? 'true' : 'false'])
  }
  if (typeof updates.weekly_deals_day === 'string') {
    pairs.push(['weekly_deals_day', updates.weekly_deals_day])
  }
  if (typeof updates.weekly_deals_hour_utc === 'number') {
    pairs.push(['weekly_deals_hour_utc', String(updates.weekly_deals_hour_utc)])
  }
  if (typeof updates.weekly_deals_last_sent_at === 'string') {
    pairs.push(['weekly_deals_last_sent_at', updates.weekly_deals_last_sent_at])
  }
  if (typeof updates.from_name === 'string') {
    pairs.push(['from_name', updates.from_name.trim()])
  }
  if (typeof updates.from_email === 'string') {
    pairs.push(['from_email', updates.from_email.trim()])
  }
  if (typeof updates.reply_to === 'string') {
    pairs.push(['reply_to', updates.reply_to.trim()])
  }

  for (const [k, v] of pairs) {
    await runD1(
      cfg,
      `INSERT INTO newsletter_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at;`,
      [k, v, now]
    )
  }

  return getNewsletterSettingsD1(cfg)
}

export async function listCampaignsD1(cfg: D1Config, limit = 15): Promise<NewsletterCampaign[]> {
  await ensureAdminD1Schema(cfg)
  const rows = await runD1(
    cfg,
    `SELECT id, subject, preview_text, campaign_type, target_site, status, total_recipients, sent_count, failed_count, error_summary, created_by, created_at, sent_at FROM newsletter_campaigns ORDER BY created_at DESC LIMIT ?;`,
    [limit]
  )
  return rows.map((r: any) => ({
    id: String(r.id),
    subject: String(r.subject || ''),
    preview_text: r.preview_text ? String(r.preview_text) : null,
    campaign_type: r.campaign_type === 'weekly_deals' ? 'weekly_deals' : 'manual',
    target_site: String(r.target_site || 'all'),
    status: String(r.status || 'sent'),
    total_recipients: Number(r.total_recipients || 0),
    sent_count: Number(r.sent_count || 0),
    failed_count: Number(r.failed_count || 0),
    error_summary: r.error_summary ? String(r.error_summary) : null,
    created_by: r.created_by ? String(r.created_by) : null,
    created_at: String(r.created_at || ''),
    sent_at: r.sent_at ? String(r.sent_at) : null,
  }))
}

export async function recordCampaignD1(
  cfg: D1Config,
  campaign: Omit<NewsletterCampaign, 'id'> & { body_html: string }
): Promise<string> {
  await ensureAdminD1Schema(cfg)
  const id = `cmp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
  await runD1(
    cfg,
    `INSERT INTO newsletter_campaigns (id, subject, preview_text, body_html, campaign_type, target_site, status, total_recipients, sent_count, failed_count, error_summary, created_by, created_at, sent_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
    [
      id,
      campaign.subject,
      campaign.preview_text || null,
      campaign.body_html,
      campaign.campaign_type,
      campaign.target_site,
      campaign.status,
      campaign.total_recipients,
      campaign.sent_count,
      campaign.failed_count,
      campaign.error_summary || null,
      campaign.created_by || null,
      campaign.created_at,
      campaign.sent_at || null,
    ]
  )
  return id
}
