import { getTursoClient } from '@/lib/turso/client'

export const PLUGIN_BOUTIQUE_AFFILIATE_ID = '68affa2b94f43'
export const PLUGINFOX_AFFILIATE_ID = '700'
export const WA_AFFILIATE_QUERY =
  'im_ref=yuj0wVV%3AfxyZT1PS4ZUV7TN4UkryeYyfEzI8Xc0&sharedid=&irpid=7711863&irgwc=1&afsrc=1'

export interface WeeklyNewsletterDealItem {
  title: string
  slug: string
  badge: string
  dealPrice?: string | null
  regularPrice?: string | null
  discountLabel?: string | null
  excerpt?: string | null
  imageUrl?: string | null
  affiliateUrl?: string | null
  newsUrl?: string | null
  merchantLabel?: string | null
}

const MONTH_MAP: Record<string, number> = {
  jan: 0,
  january: 0,
  feb: 1,
  february: 1,
  mar: 2,
  march: 2,
  apr: 3,
  april: 3,
  may: 4,
  jun: 5,
  june: 5,
  jul: 6,
  july: 6,
  aug: 7,
  august: 7,
  sep: 8,
  sept: 8,
  september: 8,
  oct: 9,
  october: 9,
  nov: 10,
  november: 10,
  dec: 11,
  december: 11,
}

const SCRAPER_BLOG_DOMAINS = [
  'dawcrash.com',
  'gearnews.com',
  'bedroomproducersblog.com',
  'rekkerd.org',
  'kvraudio.com',
  'musictech.com',
  'cdm.link',
  'noizefield.com',
  'synthanatomy.com',
  'producerspot.com',
  'sonicstate.com',
  'musicradar.com',
  'soundonsound.com',
  'attackmagazine.com',
  'afthemes.com',
  'news.google.com',
]

function parseExpiryDateText(rawText: string, publishedAt?: string): { isExpired: boolean } | null {
  const clean = rawText
    .replace(/^(?:ends\s+(?:on\s+)?|until\s+|valid\s+until\s+|expires\s+(?:on\s+)?|valid\s+through\s+)/i, '')
    .replace(/(\d+)(?:st|nd|rd|th)/gi, '$1')
    .trim()

  if (!clean) return null
  if (/^(?:today|tonight|ends?\s+today|ending\s+today|ends?\s+tonight)/i.test(clean)) {
    const now = new Date()
    const expiryDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 23, 59, 59, 999))
    return { isExpired: Date.now() > expiryDate.getTime() }
  }
  if (/^(?:tomorrow|ends?\s+tomorrow|ending\s+tomorrow)/i.test(clean)) {
    return { isExpired: false }
  }

  let match = clean.match(/^([a-zA-Z]+)\s+(\d{1,2})(?:,?\s*(\d{4}))?$/i)
  let monthIdx = -1
  let dayNum = -1
  let yearNum = new Date().getUTCFullYear()

  if (match) {
    monthIdx = MONTH_MAP[match[1].toLowerCase()] ?? -1
    dayNum = parseInt(match[2], 10)
    if (match[3]) yearNum = parseInt(match[3], 10)
  } else {
    match = clean.match(/^(\d{1,2})\s+([a-zA-Z]+)(?:,?\s*(\d{4}))?$/i)
    if (match) {
      dayNum = parseInt(match[1], 10)
      monthIdx = MONTH_MAP[match[2].toLowerCase()] ?? -1
      if (match[3]) yearNum = parseInt(match[3], 10)
    }
  }

  if (monthIdx === -1 || dayNum < 1 || dayNum > 31) {
    const iso = clean.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/)
    if (!iso) return null
    yearNum = parseInt(iso[1], 10)
    monthIdx = parseInt(iso[2], 10) - 1
    dayNum = parseInt(iso[3], 10)
  } else if (!match?.[3] && publishedAt) {
    const pubDate = new Date(publishedAt)
    if (!Number.isNaN(pubDate.getTime())) {
      const pubYear = pubDate.getUTCFullYear()
      yearNum = monthIdx < pubDate.getUTCMonth() - 3 ? pubYear + 1 : pubYear
    }
  }

  const expiryMs = Date.UTC(yearNum, monthIdx, dayNum, 23, 59, 59, 999)
  return { isExpired: Date.now() > expiryMs }
}

function isDealArticleExpired(row: {
  title: string
  excerpt: string
  specsObj: Record<string, any> | null
  publishedAt?: string
}): boolean {
  const specs = row.specsObj || {}
  const statusVal =
    specs['Status'] || specs['status'] || specs['Valid Until'] || specs['valid_until'] || specs['Expiry Date']
  if (typeof statusVal === 'string' && /EXPIRED/i.test(statusVal)) return true

  const candidates = [
    specs['Valid Until'],
    specs['Expiry Date'],
    specs['Expires'],
    specs['Offer Ends'],
    specs['Deal Ends'],
    specs['Timeline'],
    specs['valid_until'],
    specs['expiry_date'],
  ].filter((v): v is string => typeof v === 'string' && v.trim().length > 0)

  for (const val of candidates) {
    if (/EXPIRED/i.test(val)) return true
    const parsed = parseExpiryDateText(val, row.publishedAt)
    if (parsed) return parsed.isExpired
  }

  const textCorpus = `${row.title}\n${row.excerpt}`
  const m = textCorpus.match(
    /(?:valid\s+)?(?:until|ends\s+on|ends|runs\s+until|valid\s+through|available\s+until|expires\s+on?)\s+([a-zA-Z]+\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s*\d{4})?|\d{1,2}(?:st|nd|rd|th)?\s+[a-zA-Z]+(?:,?\s*\d{4})?|\d{4}[-/]\d{1,2}[-/]\d{1,2})/i
  )
  if (m && m[1]) {
    const parsed = parseExpiryDateText(m[1], row.publishedAt)
    if (parsed) return parsed.isExpired
  }
  return false
}

export function attachPluginBoutiqueAffiliateUrl(rawUrl: string): string {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return `https://www.pluginboutique.com/deals?a_aid=${PLUGIN_BOUTIQUE_AFFILIATE_ID}`
  }
  try {
    const parsed = new URL(rawUrl.trim())
    Array.from(parsed.searchParams.keys()).forEach((key) => {
      if (key !== 'a_aid' && (/^data\d*$/i.test(key) || /^utm_/i.test(key) || key.toLowerCase() === 'affiliate')) {
        parsed.searchParams.delete(key)
      }
    })
    parsed.searchParams.set('a_aid', PLUGIN_BOUTIQUE_AFFILIATE_ID)
    return parsed.toString()
  } catch {
    const clean = rawUrl.trim().replace(/[?&]data\d*=[^&]*/gi, '')
    if (clean.includes('a_aid=')) {
      return clean.replace(/a_aid=[a-zA-Z0-9_-]+/g, `a_aid=${PLUGIN_BOUTIQUE_AFFILIATE_ID}`)
    }
    return clean.includes('?')
      ? `${clean}&a_aid=${PLUGIN_BOUTIQUE_AFFILIATE_ID}`
      : `${clean}?a_aid=${PLUGIN_BOUTIQUE_AFFILIATE_ID}`
  }
}

export function resolveNewsletterOfferLink(params: {
  slug: string
  sourceUrl?: string | null
  content?: string | null
}): { url: string; merchantLabel: string; isPluginBoutique: boolean } {
  const newsFallback = `https://news.producertoy.com/news/${encodeURIComponent(params.slug)}`
  const rawSource = (params.sourceUrl || '').trim()
  const lowerSource = rawSource.toLowerCase()

  const normalizeSingle = (candidate: string): { url: string; merchantLabel: string; isPluginBoutique: boolean } | null => {
    const low = candidate.toLowerCase()
    if (low.includes('pluginboutique.com')) {
      return {
        url: attachPluginBoutiqueAffiliateUrl(candidate),
        merchantLabel: 'Plugin Boutique',
        isPluginBoutique: true,
      }
    }
    if (low.includes('waproduction.com')) {
      const clean = candidate.split('?')[0]
      return {
        url: `${clean}?${WA_AFFILIATE_QUERY}`,
        merchantLabel: 'W.A. Production',
        isPluginBoutique: false,
      }
    }
    if (low.includes('pluginfox.com')) {
      try {
        const u = new URL(candidate)
        u.searchParams.set('aff', PLUGINFOX_AFFILIATE_ID)
        return { url: u.toString(), merchantLabel: 'PluginFox', isPluginBoutique: false }
      } catch {
        return {
          url: `${candidate.split('?')[0]}?aff=${PLUGINFOX_AFFILIATE_ID}`,
          merchantLabel: 'PluginFox',
          isPluginBoutique: false,
        }
      }
    }
    return null
  }

  if (rawSource) {
    const partner = normalizeSingle(rawSource)
    if (partner) return partner
  }

  const content = params.content || ''
  if (content) {
    const pbMatch = content.match(/https?:\/\/(?:www\.)?pluginboutique\.com\/(?:product|deals)\/[^\s)\]"'<>]+/i)
    if (pbMatch) {
      return {
        url: attachPluginBoutiqueAffiliateUrl(pbMatch[0]),
        merchantLabel: 'Plugin Boutique',
        isPluginBoutique: true,
      }
    }
    const waMatch = content.match(/https?:\/\/(?:www\.)?waproduction\.com\/[^\s)\]"'<>]+/i)
    if (waMatch) {
      return {
        url: `${waMatch[0].split('?')[0]}?${WA_AFFILIATE_QUERY}`,
        merchantLabel: 'W.A. Production',
        isPluginBoutique: false,
      }
    }
    const pfMatch = content.match(/https?:\/\/(?:www\.)?pluginfox\.com\/products\/[^\s)\]"'<>]+/i)
    if (pfMatch) {
      return {
        url: `${pfMatch[0].split('?')[0]}?aff=${PLUGINFOX_AFFILIATE_ID}`,
        merchantLabel: 'PluginFox',
        isPluginBoutique: false,
      }
    }
  }

  const isScraper = SCRAPER_BLOG_DOMAINS.some((d) => lowerSource.includes(d))
  if (
    rawSource &&
    !isScraper &&
    (lowerSource.startsWith('https://') || lowerSource.startsWith('http://')) &&
    !lowerSource.includes('producertoy.com/news/')
  ) {
    return { url: rawSource, merchantLabel: 'Official Store', isPluginBoutique: false }
  }

  return { url: newsFallback, merchantLabel: 'Producer Toy News', isPluginBoutique: false }
}

export function normalizeDealImageUrl(rawImage?: string | null): string | null {
  if (!rawImage || typeof rawImage !== 'string') return null
  const clean = rawImage.trim()
  if (!clean || clean.includes('weekly-best-deals')) return null
  if (clean.startsWith('https://') || clean.startsWith('http://')) return clean
  if (clean.startsWith('/')) return `https://news.producertoy.com${clean}`
  return null
}

function computeDiscountLabel(
  title: string,
  dealPrice: string | null,
  regularPrice: string | null,
  specsObj: Record<string, any> | null,
  badge: string
): { label: string | null; percent: number } {
  const specDisc = specsObj?.Discount || specsObj?.discount
  if (typeof specDisc === 'string' && /\d+%/.test(specDisc)) {
    const pct = parseInt(specDisc.match(/(\d+)/)?.[1] || '0', 10)
    return { label: specDisc.trim().toUpperCase(), percent: pct }
  }
  const titleMatch = title.match(/\b(\d+)%\s*OFF\b/i)
  if (titleMatch) {
    const pct = parseInt(titleMatch[1], 10)
    return { label: `${pct}% OFF`, percent: pct }
  }
  if (dealPrice && regularPrice) {
    const dVal = parseFloat(dealPrice.replace(/[^0-9.]/g, ''))
    const rVal = parseFloat(regularPrice.replace(/[^0-9.]/g, ''))
    if (!Number.isNaN(dVal) && !Number.isNaN(rVal) && rVal > dVal && rVal > 0) {
      const pct = Math.round(((rVal - dVal) / rVal) * 100)
      if (pct >= 5) return { label: `${pct}% OFF`, percent: pct }
    }
  }
  const badgeMatch = badge?.match(/(\d+)%/)
  if (badgeMatch) {
    const pct = parseInt(badgeMatch[1], 10)
    return { label: `${pct}% OFF`, percent: pct }
  }
  return { label: null, percent: 0 }
}

export async function selectWeeklyNewsletterDeals(limit = 15): Promise<WeeklyNewsletterDealItem[]> {
  if (!process.env.TURSO_DATABASE_URL?.trim()) return []
  const targetCount = Math.max(1, Math.min(Number(limit) || 15, 20))

  try {
    const client = getTursoClient()
    const res = await client.execute({
      sql: `
        SELECT id, slug, title, badge, category, cover_image, deal_price, deal_regular_price, source_name, source_url, excerpt, specs, published_at, created_at, content
        FROM news_articles
        WHERE deal_price IS NOT NULL
          AND TRIM(deal_price) != ''
          AND UPPER(TRIM(deal_price)) != 'FREE'
          AND TRIM(deal_price) != '$0'
          AND category = 'Deals & Sales'
          AND title NOT LIKE '%Roundup%'
          AND title NOT LIKE '%Weekly%'
        ORDER BY
          CASE WHEN LOWER(COALESCE(source_url, '')) LIKE '%pluginboutique.com%' THEN 0 ELSE 1 END ASC,
          is_featured DESC,
          published_at DESC,
          created_at DESC
        LIMIT 120
      `,
      args: [],
    })

    interface ScoredCandidate {
      item: WeeklyNewsletterDealItem
      brandKey: string
      isPluginBoutique: boolean
      hasImage: boolean
      score: number
    }

    const candidates: ScoredCandidate[] = []

    for (const row of res.rows || []) {
      const slug = String(row.slug || '').trim()
      const title = String(row.title || '').trim()
      if (!slug || !title) continue

      let specsObj: Record<string, any> | null = null
      if (row.specs && typeof row.specs === 'string') {
        try {
          specsObj = JSON.parse(row.specs)
        } catch {}
      }

      const excerpt = row.excerpt ? String(row.excerpt).trim() : ''
      const publishedAt = row.published_at ? String(row.published_at) : undefined
      if (isDealArticleExpired({ title, excerpt, specsObj, publishedAt })) continue

      const badge = String(row.badge || 'HOT DEAL').trim()
      const dealPrice = row.deal_price ? String(row.deal_price).trim() : null
      const regularPrice = row.deal_regular_price ? String(row.deal_regular_price).trim() : null
      const imageUrl = normalizeDealImageUrl(row.cover_image ? String(row.cover_image) : null)

      const offer = resolveNewsletterOfferLink({
        slug,
        sourceUrl: row.source_url ? String(row.source_url) : null,
        content: row.content ? String(row.content) : null,
      })

      const { label: discountLabel, percent: discountPercent } = computeDiscountLabel(
        title,
        dealPrice,
        regularPrice,
        specsObj,
        badge
      )

      const brandRaw =
        (typeof specsObj?.Brand === 'string' && specsObj.Brand.trim()) || title.split(/\s+/)[0] || slug
      const brandKey = brandRaw.toLowerCase().trim()

      let score = discountPercent
      if (offer.isPluginBoutique) score += 60
      if (imageUrl) score += 40
      if (
        /universal audio|uad|native instruments|solid state logic|ssl|waves|soundtoys|izotope|fabfilter|arturia|cableguys|tokyo dawn|softube|harrison|sonnox|scaler|aas/i.test(
          title.toLowerCase()
        )
      ) {
        score += 20
      }

      candidates.push({
        brandKey,
        isPluginBoutique: offer.isPluginBoutique,
        hasImage: Boolean(imageUrl),
        score,
        item: {
          title,
          slug,
          badge,
          dealPrice,
          regularPrice,
          discountLabel,
          excerpt: excerpt || `${title} — curated limited-time studio plugin deal.`,
          imageUrl,
          affiliateUrl: offer.url,
          newsUrl: `https://news.producertoy.com/news/${encodeURIComponent(slug)}`,
          merchantLabel: offer.merchantLabel,
        },
      })
    }

    candidates.sort((a, b) => b.score - a.score)

    // Pass 1: Enforce brand diversity + prefer deals with Turso images
    const picked: WeeklyNewsletterDealItem[] = []
    const seenSlugs = new Set<string>()
    const seenBrands = new Set<string>()

    for (const c of candidates) {
      if (picked.length >= targetCount) break
      if (!c.hasImage || seenBrands.has(c.brandKey)) continue
      picked.push(c.item)
      seenSlugs.add(c.item.slug)
      seenBrands.add(c.brandKey)
    }

    // Pass 2: Backfill remaining slots with top non-picked deals (even same brand) if < targetCount
    for (const c of candidates) {
      if (picked.length >= targetCount) break
      if (seenSlugs.has(c.item.slug)) continue
      picked.push(c.item)
      seenSlugs.add(c.item.slug)
    }

    return picked
  } catch (err) {
    console.warn('[WeeklyDealsSource Turso Note]:', err)
    return []
  }
}
