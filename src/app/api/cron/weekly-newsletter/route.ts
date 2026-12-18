import { NextRequest, NextResponse } from 'next/server'
import { selectWeeklyNewsletterDeals } from '@/lib/turso/weeklyDealsSource'
import {
  getAllSubscribersDedupedD1,
  getD1NewsletterConfig,
  getNewsletterSettingsD1,
  saveNewsletterSettingsD1,
} from '@/lib/cloudflare/newsletterD1'
import {
  buildUnsubscribeUrl,
  buildWeeklyNewsletterContent,
  getAwsSesEnvStatus,
  sendNewsletterBatchViaSes,
} from '@/lib/ses/awsSesClient'

export const dynamic = 'force-dynamic'

const WEEKDAYS_UTC = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const

function isAuthorizedCron(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET?.trim()
  if (!secret) return false

  const auth = req.headers.get('authorization')
  const bearer = auth?.startsWith('Bearer ') ? auth.slice(7).trim() : null
  const headerSecret = req.headers.get('x-cron-secret')?.trim()
  const querySecret = req.nextUrl.searchParams.get('secret')?.trim()

  return bearer === secret || headerSecret === secret || querySecret === secret
}

async function handleWeeklyCron(req: NextRequest) {
  if (!isAuthorizedCron(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const force = req.nextUrl.searchParams.get('force') === 'true'
  if (!force) {
    return NextResponse.json({
      skipped: true,
      reason: 'Automated ToyApp weekly digest is disabled (handled by Producer Toy News Worker).',
    })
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

  if (!force) {
    const nowDate = new Date()
    const currentDay = WEEKDAYS_UTC[nowDate.getUTCDay()]
    const currentHour = nowDate.getUTCHours()
    const scheduledDay = (settings.weekly_deals_day || 'friday').toLowerCase()
    const scheduledHour = Number(settings.weekly_deals_hour_utc ?? 14)

    if (currentDay !== scheduledDay || currentHour !== scheduledHour) {
      return NextResponse.json({
        skipped: true,
        reason: `Schedule check: current UTC slot is ${currentDay} ${currentHour}:00, waiting for ${scheduledDay} ${scheduledHour}:00 UTC.`,
      })
    }

    if (settings.weekly_deals_last_sent_at) {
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
  }

  const sesStatus = getAwsSesEnvStatus(settings.from_email)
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

  const deals = await selectWeeklyNewsletterDeals(settings.weekly_max_deals || 5)
  const samplePreview = buildWeeklyNewsletterContent({
    settings,
    deals,
    unsubscribeUrl: buildUnsubscribeUrl('subscriber@producertoy.com'),
  })

  const batchRes = await sendNewsletterBatchViaSes({
    recipients,
    subject: samplePreview.subject,
    headline: settings.weekly_headline,
    bodyText: settings.weekly_intro_text,
    deals,
    fromName: settings.from_name,
    fromEmail: sesStatus.fromEmail,
    renderEmail: (unsubUrl) =>
      buildWeeklyNewsletterContent({
        settings,
        deals,
        unsubscribeUrl: unsubUrl,
      }),
  })

  if (batchRes.sentCount > 0) {
    await saveNewsletterSettingsD1(cfg, { weekly_deals_last_sent_at: new Date().toISOString() })
  }

  return NextResponse.json({
    success: batchRes.sentCount > 0,
    totalRecipients: recipients.length,
    sentCount: batchRes.sentCount,
    failedCount: batchRes.failedCount,
    dealsIncluded: deals.length,
    errors: batchRes.errors,
  })
}

export async function GET(req: NextRequest) {
  return handleWeeklyCron(req)
}

export async function POST(req: NextRequest) {
  return handleWeeklyCron(req)
}
