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

export type WeeklyTemplateMode = 'default_builder' | 'custom_html'
export type WeeklyLayoutStyle = 'hero_grid' | 'magazine_list'

export interface NewsletterSettings {
  weekly_deals_enabled: boolean
  weekly_deals_day: string
  weekly_deals_hour_utc: number
  weekly_deals_last_sent_at: string | null
  from_name: string
  from_email: string
  reply_to: string
  weekly_template_mode: WeeklyTemplateMode
  weekly_layout_style: WeeklyLayoutStyle
  weekly_subject_template: string
  weekly_preview_text: string
  weekly_banner_text: string
  weekly_headline: string
  weekly_intro_text: string
  weekly_cta_label: string
  weekly_max_deals: number
  weekly_footer_note: string
  weekly_custom_html: string
}

export const DEFAULT_WEEKLY_TEMPLATE_FIELDS = {
  weekly_template_mode: 'default_builder' as WeeklyTemplateMode,
  weekly_layout_style: 'hero_grid' as WeeklyLayoutStyle,
  weekly_subject_template: "This Week's Top VST Deals & Freebies ({{WEEK_DATE}})",
  weekly_preview_text:
    'Hand-picked Plugin Boutique deals, verified VST discounts & studio offers curated by Producer Toy News.',
  weekly_banner_text: 'Weekly VST Deals — Save Up to 80% OFF on Top Studio Plugins →',
  weekly_headline: "This Week's Best VST & Plugin Deals",
  weekly_intro_text:
    "Hey Producer — here are this week's verified plugin price drops from Producer Toy News, complete with direct Plugin Boutique links and deal highlights before timers expire.",
  weekly_cta_label: 'Get the Plugin',
  weekly_max_deals: 5,
  weekly_footer_note:
    'You are receiving this weekly deals digest because you subscribed on Producer Toy (Store, Blogs, or News).',
  weekly_custom_html: '',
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

  const hasEnabledKey = map.has('weekly_deals_enabled')
  const modeRaw = map.get('weekly_template_mode')
  const layoutRaw = map.get('weekly_layout_style')
  const parsedMaxDeals = Number(map.get('weekly_max_deals'))

  return {
    weekly_deals_enabled: hasEnabledKey ? map.get('weekly_deals_enabled') === 'true' : true,
    weekly_deals_day: map.get('weekly_deals_day') || 'friday',
    weekly_deals_hour_utc: Number(map.get('weekly_deals_hour_utc') || 14),
    weekly_deals_last_sent_at: map.get('weekly_deals_last_sent_at') || null,
    from_name: map.get('from_name') || 'Producer Toy',
    from_email: map.get('from_email') || process.env.AWS_SES_FROM_EMAIL?.trim() || 'newsletter@mail.producertoy.com',
    reply_to: map.get('reply_to') || process.env.AWS_SES_REPLY_TO?.trim() || 'support@producertoy.com',
    weekly_template_mode: modeRaw === 'custom_html' ? 'custom_html' : 'default_builder',
    weekly_layout_style: layoutRaw === 'magazine_list' ? 'magazine_list' : 'hero_grid',
    weekly_subject_template:
      map.get('weekly_subject_template') || DEFAULT_WEEKLY_TEMPLATE_FIELDS.weekly_subject_template,
    weekly_preview_text: map.get('weekly_preview_text') || DEFAULT_WEEKLY_TEMPLATE_FIELDS.weekly_preview_text,
    weekly_banner_text: map.get('weekly_banner_text') || DEFAULT_WEEKLY_TEMPLATE_FIELDS.weekly_banner_text,
    weekly_headline: map.get('weekly_headline') || DEFAULT_WEEKLY_TEMPLATE_FIELDS.weekly_headline,
    weekly_intro_text: map.get('weekly_intro_text') || DEFAULT_WEEKLY_TEMPLATE_FIELDS.weekly_intro_text,
    weekly_cta_label: map.get('weekly_cta_label') || DEFAULT_WEEKLY_TEMPLATE_FIELDS.weekly_cta_label,
    weekly_max_deals:
      !Number.isNaN(parsedMaxDeals) && parsedMaxDeals >= 1 && parsedMaxDeals <= 9
        ? parsedMaxDeals
        : DEFAULT_WEEKLY_TEMPLATE_FIELDS.weekly_max_deals,
    weekly_footer_note: map.get('weekly_footer_note') || DEFAULT_WEEKLY_TEMPLATE_FIELDS.weekly_footer_note,
    weekly_custom_html: map.get('weekly_custom_html') ?? DEFAULT_WEEKLY_TEMPLATE_FIELDS.weekly_custom_html,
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
  if (updates.weekly_template_mode === 'default_builder' || updates.weekly_template_mode === 'custom_html') {
    pairs.push(['weekly_template_mode', updates.weekly_template_mode])
  }
  if (updates.weekly_layout_style === 'hero_grid' || updates.weekly_layout_style === 'magazine_list') {
    pairs.push(['weekly_layout_style', updates.weekly_layout_style])
  }
  if (typeof updates.weekly_subject_template === 'string') {
    pairs.push(['weekly_subject_template', updates.weekly_subject_template.trim()])
  }
  if (typeof updates.weekly_preview_text === 'string') {
    pairs.push(['weekly_preview_text', updates.weekly_preview_text.trim()])
  }
  if (typeof updates.weekly_banner_text === 'string') {
    pairs.push(['weekly_banner_text', updates.weekly_banner_text.trim()])
  }
  if (typeof updates.weekly_headline === 'string') {
    pairs.push(['weekly_headline', updates.weekly_headline.trim()])
  }
  if (typeof updates.weekly_intro_text === 'string') {
    pairs.push(['weekly_intro_text', updates.weekly_intro_text.trim()])
  }
  if (typeof updates.weekly_cta_label === 'string') {
    pairs.push(['weekly_cta_label', updates.weekly_cta_label.trim() || 'Get the Plugin'])
  }
  if (typeof updates.weekly_max_deals === 'number' && !Number.isNaN(updates.weekly_max_deals)) {
    pairs.push(['weekly_max_deals', String(Math.max(1, Math.min(9, Math.round(updates.weekly_max_deals))))])
  }
  if (typeof updates.weekly_footer_note === 'string') {
    pairs.push(['weekly_footer_note', updates.weekly_footer_note.trim()])
  }
  if (typeof updates.weekly_custom_html === 'string') {
    pairs.push(['weekly_custom_html', updates.weekly_custom_html])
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

export async function resetWeeklyTemplateSettingsD1(cfg: D1Config): Promise<NewsletterSettings> {
  return saveNewsletterSettingsD1(cfg, {
    ...DEFAULT_WEEKLY_TEMPLATE_FIELDS,
  })
}
