import { NextRequest, NextResponse } from 'next/server'
import { getTursoClient } from '@/lib/turso/client'
import {
  getAllSubscribersDedupedD1,
  getD1NewsletterConfig,
  getNewsletterSettingsD1,
  recordCampaignD1,
  saveNewsletterSettingsD1,
} from '@/lib/cloudflare/newsletterD1'
import {
  buildNewsletterEmailContent,
  getAwsSesEnvStatus,
  sendNewsletterBatchViaSes,
  type NewsletterDealItem,
} from '@/lib/ses/awsSesClient'

export const dynamic = 'force-dynamic'

function isAuthorizedCron(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET?.trim()
  if (!secret) return false

  const auth = req.headers.get('authorization')
  const bearer = auth?.startsWith('Bearer ') ? auth.slice(7).trim() : null
  const headerSecret = req.headers.get('x-cron-secret')?.trim()
  const querySecret = req.nextUrl.searchParams.get('secret')?.trim()

  return bearer === secret || headerSecret === secret || querySecret === secret
}

async function fetchWeeklyDeals(limit = 5): Promise<NewsletterDealItem[]> {
  if (!process.env.TURSO_DATABASE_URL?.trim()) return []
  const client = getTursoClient()
  const res = await client.execute({
    sql: `
      SELECT title, slug, badge, deal_price, deal_regular_price, excerpt
      FROM news_articles
      ORDER BY is_featured DESC, published_at DESC, created_at DESC
      LIMIT ?
    `,
    args: [limit],
  })
  return (res.rows || []).map((row: any) => ({
    title: String(row.title || 'Studio Deal'),
    slug: String(row.slug || ''),
    badge: String(row.badge || 'HOT DEAL'),
    dealPrice: row.deal_price ? String(row.deal_price) : null,
    regularPrice: row.deal_regular_price ? String(row.deal_regular_price) : null,
    excerpt: row.excerpt ? String(row.excerpt) : null,
  }))
}

async function handleWeeklyCron(req: NextRequest) {
  if (!isAuthorizedCron(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const cfg = getD1NewsletterConfig()
  if (!cfg) {
    return NextResponse.json({ error: 'Cloudflare D1 not configured' }, { status: 500 })
  }

  const settings = await getNewsletterSettingsD1(cfg)
  if (!settings.weekly_deals_enabled) {
    return NextResponse.json({
      skipped: true,
      reason: 'Automated Weekly Deals newsletter is toggled OFF in ToyApp.',
    })
  }

  const force = req.nextUrl.searchParams.get('force') === 'true'
  if (!force && settings.weekly_deals_last_sent_at) {
    const lastMs = new Date(settings.weekly_deals_last_sent_at).getTime()
    const fiveDaysMs = 5 * 24 * 60 * 60 * 1000
    if (!Number.isNaN(lastMs) && Date.now() - lastMs < fiveDaysMs) {
      return NextResponse.json({
        skipped: true,
        reason: 'Weekly digest already sent within the last 5 days.',
        lastSentAt: settings.weekly_deals_last_sent_at,
      })
    }
  }

  const sesStatus = getAwsSesEnvStatus(settings.from_email, settings.reply_to)
  if (!sesStatus.configured) {
    return NextResponse.json(
      { error: `AWS SES not configured. Missing: ${sesStatus.missingVars.join(', ')}` },
      { status: 400 }
    )
  }

  const allSubs = await getAllSubscribersDedupedD1(cfg)
  const recipients = allSubs.filter((s) => s.status === 'subscribed').map((s) => s.email)
  if (recipients.length === 0) {
    return NextResponse.json({ skipped: true, reason: 'No active subscribers found.' })
  }

  const deals = await fetchWeeklyDeals(5)
  const todayLabel = new Date().toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })

  const subject = `This Week's Top VST Deals & Freebies (${todayLabel})`
  const previewText = 'Hand-picked plugin discounts, free VST drops, and studio guides from Producer Toy.'
  const headline = 'Weekly Audio Deals & Free VST Roundup'
  const bulletLines =
    deals.length > 0
      ? deals
          .map(
            (d) =>
              `- **${d.title}**${d.dealPrice ? ` — ${d.dealPrice}` : ''} ([View Deal](https://news.producertoy.com/news/${d.slug}))`
          )
          .join('\n')
      : '- Explore the newest VST plugins, freebies & studio tools on [ProducerToy](https://producertoy.com).'

  const bodyText = `Hey Producer,\n\nHere are this week's top hand-picked VST plugin deals and freebies curated for your studio:\n\n## Top Picks This Week\n${bulletLines}`

  const batchRes = await sendNewsletterBatchViaSes({
    recipients,
    subject,
    previewText,
    headline,
    bodyText,
    deals,
    fromName: settings.from_name,
    fromEmail: sesStatus.fromEmail,
    replyTo: sesStatus.replyTo,
  })

  const now = new Date().toISOString()
  const previewHtml = buildNewsletterEmailContent({
    subject,
    previewText,
    headline,
    bodyText,
    deals,
    unsubscribeUrl: 'https://news.producertoy.com/api/newsletter/unsubscribe',
    senderName: settings.from_name,
  }).html

  await recordCampaignD1(cfg, {
    subject,
    preview_text: previewText,
    body_html: previewHtml,
    campaign_type: 'weekly_deals',
    target_site: 'all',
    status: batchRes.sentCount > 0 ? 'sent' : 'failed',
    total_recipients: recipients.length,
    sent_count: batchRes.sentCount,
    failed_count: batchRes.failedCount,
    error_summary: batchRes.errors.length > 0 ? batchRes.errors.join(' | ') : null,
    created_by: 'cron_weekly_deals',
    created_at: now,
    sent_at: now,
  })

  if (batchRes.sentCount > 0) {
    await saveNewsletterSettingsD1(cfg, { weekly_deals_last_sent_at: now })
  }

  return NextResponse.json({
    success: batchRes.sentCount > 0,
    totalRecipients: recipients.length,
    sentCount: batchRes.sentCount,
    failedCount: batchRes.failedCount,
    errors: batchRes.errors,
  })
}

export async function GET(req: NextRequest) {
  return handleWeeklyCron(req)
}

export async function POST(req: NextRequest) {
  return handleWeeklyCron(req)
}
