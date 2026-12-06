'use server'

import { revalidatePath } from 'next/cache'
import { requireAuthenticatedStaff } from '@/lib/auth'
import { logAdminActivity } from '@/lib/audit'
import { selectWeeklyNewsletterDeals } from '@/lib/turso/weeklyDealsSource'
import {
  DEFAULT_WEEKLY_TEMPLATE_FIELDS,
  computeSubscriberStats,
  deleteSubscriberD1,
  getAllSubscribersDedupedD1,
  getD1NewsletterConfig,
  getNewsletterSettingsD1,
  normalizeEmail,
  resetWeeklyTemplateSettingsD1,
  saveNewsletterSettingsD1,
  updateSubscriberStatusD1,
  upsertSubscriberD1,
  type NewsletterSettings,
  type NewsletterSite,
  type NewsletterStats,
  type NewsletterSubscriber,
  type SubscriberStatus,
} from '@/lib/cloudflare/newsletterD1'
import {
  buildNewsletterEmailContent,
  buildUnsubscribeUrl,
  buildWeeklyNewsletterContent,
  getAwsSesEnvStatus,
  getStarterCustomWeeklyHtml,
  inspectAwsSesAccount,
  sendNewsletterBatchViaSes,
  sendSingleEmailViaSes,
  type AwsSesDiagnostic,
  type AwsSesEnvStatus,
  type NewsletterDealItem,
} from '@/lib/ses/awsSesClient'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

export interface NewsletterDashboardPayload {
  subscribers: NewsletterSubscriber[]
  stats: NewsletterStats
  settings: NewsletterSettings
  sesEnv: AwsSesEnvStatus
  d1Error?: string | null
  staffEmail: string
}

export async function getNewsletterOverviewAction(): Promise<{
  success: boolean
  data?: NewsletterDashboardPayload
  error?: string
}> {
  try {
    const staff = await requireAuthenticatedStaff('newsletter')
    const cfg = getD1NewsletterConfig()

    const defaultSettings: NewsletterSettings = {
      weekly_deals_enabled: true,
      weekly_deals_day: 'friday',
      weekly_deals_hour_utc: 14,
      weekly_deals_last_sent_at: null,
      from_name: 'Producer Toy',
      from_email: process.env.AWS_SES_FROM_EMAIL?.trim() || 'newsletter@mail.producertoy.com',
      reply_to: process.env.AWS_SES_REPLY_TO?.trim() || 'support@producertoy.com',
      ...DEFAULT_WEEKLY_TEMPLATE_FIELDS,
    }

    if (!cfg) {
      return {
        success: true,
        data: {
          subscribers: [],
          stats: {
            total: 0,
            active: 0,
            unsubscribed: 0,
            bySite: { store: 0, blogs: 0, news: 0, admin: 0 },
          },
          settings: defaultSettings,
          sesEnv: getAwsSesEnvStatus(),
          d1Error:
            'Cloudflare D1 env variables (CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_D1_DATABASE_ID, CLOUDFLARE_STORAGE_TOKEN) are missing in ToyApp environment.',
          staffEmail: staff.email,
        },
      }
    }

    const [subscribers, settings] = await Promise.all([
      getAllSubscribersDedupedD1(cfg),
      getNewsletterSettingsD1(cfg),
    ])

    return {
      success: true,
      data: {
        subscribers,
        stats: computeSubscriberStats(subscribers),
        settings,
        sesEnv: getAwsSesEnvStatus(settings.from_email, settings.reply_to),
        d1Error: null,
        staffEmail: staff.email,
      },
    }
  } catch (err: any) {
    console.error('getNewsletterOverviewAction error:', err)
    return {
      success: false,
      error: err?.message || 'Unable to load newsletter dashboard.',
    }
  }
}

export async function addNewsletterSubscriberAction(params: {
  email: string
  site?: NewsletterSite
  source?: string
}) {
  try {
    const staff = await requireAuthenticatedStaff('newsletter')
    const cfg = getD1NewsletterConfig()
    if (!cfg) {
      return { success: false, error: 'Cloudflare D1 credentials are not configured in ToyApp.' }
    }

    const email = normalizeEmail(params.email)
    if (!email || !EMAIL_RE.test(email)) {
      return { success: false, error: 'Please enter a valid email address.' }
    }

    const result = await upsertSubscriberD1(cfg, {
      email,
      site: params.site || 'admin',
      source: params.source || 'admin_manual',
    })

    await logAdminActivity({
      staff_email: staff.email,
      action: 'NEWSLETTER_SUBSCRIBER_ADDED',
      target_type: 'system',
      target_id: email,
      details: { alreadySubscribed: result.alreadySubscribed, reactivated: result.reactivated },
    })

    revalidatePath('/newsletter')

    return {
      success: true,
      alreadySubscribed: result.alreadySubscribed,
      message: result.alreadySubscribed
        ? `${email} already exists in Cloudflare D1 (duplicate prevented).`
        : result.reactivated
          ? `${email} was re-subscribed cleanly.`
          : `${email} added to Cloudflare D1.`,
    }
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to add subscriber.' }
  }
}

export async function updateNewsletterSubscriberStatusAction(
  email: string,
  status: SubscriberStatus
) {
  try {
    const staff = await requireAuthenticatedStaff('newsletter')
    const cfg = getD1NewsletterConfig()
    if (!cfg) {
      return { success: false, error: 'Cloudflare D1 credentials are not configured.' }
    }

    await updateSubscriberStatusD1(cfg, email, status)
    await logAdminActivity({
      staff_email: staff.email,
      action: 'NEWSLETTER_SUBSCRIBER_STATUS',
      target_type: 'system',
      target_id: email,
      details: { status },
    })
    revalidatePath('/newsletter')
    return { success: true }
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to update status.' }
  }
}

export async function deleteNewsletterSubscriberAction(email: string) {
  try {
    const staff = await requireAuthenticatedStaff('newsletter')
    const cfg = getD1NewsletterConfig()
    if (!cfg) {
      return { success: false, error: 'Cloudflare D1 credentials are not configured.' }
    }

    await deleteSubscriberD1(cfg, email)
    await logAdminActivity({
      staff_email: staff.email,
      action: 'NEWSLETTER_SUBSCRIBER_DELETED',
      target_type: 'system',
      target_id: email,
    })
    revalidatePath('/newsletter')
    return { success: true }
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to remove subscriber.' }
  }
}

export async function saveNewsletterSettingsAction(updates: Partial<NewsletterSettings>) {
  try {
    const staff = await requireAuthenticatedStaff('newsletter')
    const cfg = getD1NewsletterConfig()
    if (!cfg) {
      return { success: false, error: 'Cloudflare D1 credentials are not configured.' }
    }

    const updated = await saveNewsletterSettingsD1(cfg, updates)
    await logAdminActivity({
      staff_email: staff.email,
      action: 'NEWSLETTER_SETTINGS_UPDATED',
      target_type: 'system',
      details: updates,
    })
    revalidatePath('/newsletter')
    return { success: true, settings: updated }
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to save newsletter settings.' }
  }
}

export async function testAwsSesAction(): Promise<{
  success: boolean
  diagnostic?: AwsSesDiagnostic
  envStatus: AwsSesEnvStatus
}> {
  await requireAuthenticatedStaff('newsletter')
  const envStatus = getAwsSesEnvStatus()
  if (!envStatus.configured) {
    return {
      success: false,
      envStatus,
      diagnostic: {
        ok: false,
        error: `Missing AWS SES env vars: ${envStatus.missingVars.join(', ')}`,
      },
    }
  }
  const diagnostic = await inspectAwsSesAccount()
  return {
    success: diagnostic.ok,
    diagnostic,
    envStatus,
  }
}

export async function generateWeeklyDealsDraftAction(): Promise<{
  success: boolean
  draft?: {
    subject: string
    previewText: string
    headline: string
    bodyText: string
    deals: NewsletterDealItem[]
  }
  error?: string
}> {
  try {
    await requireAuthenticatedStaff('newsletter')
    const deals = await selectWeeklyNewsletterDeals(5)
    const todayLabel = new Date().toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    })

    const bulletLines =
      deals.length > 0
        ? deals
            .map(
              (d) =>
                `- **${d.title}**${d.dealPrice ? ` — ${d.dealPrice}` : ''} ([View Deal](https://news.producertoy.com/news/${d.slug}))`
            )
            .join('\n')
        : '- Explore the newest VST plugins, freebies & studio tools on [ProducerToy](https://producertoy.com) and [Producer Toy News](https://news.producertoy.com).'

    return {
      success: true,
      draft: {
        subject: `This Week's Top VST Deals & Freebies (${todayLabel})`,
        previewText: 'Hand-picked plugin discounts, free VST drops, and studio guides from Producer Toy.',
        headline: 'Weekly Audio Deals & Free VST Roundup',
        bodyText: `Hey Producer,\n\nHere are this week's top hand-picked VST plugin deals, free studio tools, and production drops curated by the Producer Toy team:\n\n## Top Picks This Week\n${bulletLines}\n\nGrab these before the timers run out, and check [producertoy.com](https://producertoy.com) for upcoming original plugin launches.`,
        deals,
      },
    }
  } catch (err: any) {
    return { success: false, error: err?.message || 'Unable to generate Weekly Deals draft.' }
  }
}

export async function sendTestNewsletterAction(params: {
  testEmail: string
  subject: string
  previewText?: string
  headline: string
  bodyText: string
  includeDeals?: boolean
}) {
  try {
    const staff = await requireAuthenticatedStaff('newsletter')
    const testEmail = normalizeEmail(params.testEmail)
    if (!testEmail || !EMAIL_RE.test(testEmail)) {
      return { success: false, error: 'Enter a valid test recipient email.' }
    }

    const cfg = getD1NewsletterConfig()
    const settings = cfg ? await getNewsletterSettingsD1(cfg) : null
    const fromEmail = settings?.from_email || process.env.AWS_SES_FROM_EMAIL?.trim() || ''
    const fromName = settings?.from_name || 'Producer Toy'
    const replyTo = settings?.reply_to || process.env.AWS_SES_REPLY_TO?.trim() || 'support@producertoy.com'

    if (!process.env.AWS_ACCESS_KEY_ID || !process.env.AWS_SECRET_ACCESS_KEY || !fromEmail) {
      return {
        success: false,
        error: 'AWS SES credentials or From Email are missing. Configure AWS SES in .env first.',
      }
    }

    const deals = params.includeDeals ? await selectWeeklyNewsletterDeals(settings?.weekly_max_deals || 5) : []
    const unsubUrl = buildUnsubscribeUrl(testEmail)
    const { html, text } = buildNewsletterEmailContent({
      subject: `[TEST] ${params.subject}`,
      previewText: params.previewText,
      headline: params.headline,
      bodyText: params.bodyText,
      deals,
      unsubscribeUrl: unsubUrl,
      senderName: fromName,
      replyTo,
    })

    const fromAddress = fromEmail.includes('<') ? fromEmail : `${fromName} <${fromEmail}>`
    const sendRes = await sendSingleEmailViaSes({
      to: testEmail,
      subject: `[TEST] ${params.subject}`,
      html,
      text,
      fromAddress,
      replyTo,
      unsubscribeUrl: unsubUrl,
    })

    if (!sendRes.success) {
      return { success: false, error: sendRes.error || 'SES test send failed.' }
    }

    await logAdminActivity({
      staff_email: staff.email,
      action: 'NEWSLETTER_TEST_SENT',
      target_type: 'system',
      target_id: testEmail,
      details: { subject: params.subject, messageId: sendRes.messageId },
    })

    return {
      success: true,
      message: `Test email sent cleanly to ${testEmail} (MessageId: ${sendRes.messageId || 'ok'}).`,
    }
  } catch (err: any) {
    return { success: false, error: err?.message || 'Test email failed.' }
  }
}

export async function sendNewsletterCampaignAction(params: {
  subject: string
  previewText?: string
  headline: string
  bodyText: string
  targetSite: 'all' | NewsletterSite
  includeDeals?: boolean
  campaignType?: 'manual' | 'weekly_deals'
}) {
  try {
    const staff = await requireAuthenticatedStaff('newsletter')
    const cfg = getD1NewsletterConfig()
    if (!cfg) {
      return { success: false, error: 'Cloudflare D1 credentials are not configured.' }
    }

    const subject = params.subject.trim()
    const headline = params.headline.trim()
    const bodyText = params.bodyText.trim()
    if (!subject || !headline || !bodyText) {
      return { success: false, error: 'Subject, headline, and newsletter body are required.' }
    }

    const settings = await getNewsletterSettingsD1(cfg)
    const sesStatus = getAwsSesEnvStatus(settings.from_email, settings.reply_to)
    if (!sesStatus.configured) {
      return {
        success: false,
        error: `AWS SES is not ready yet. Missing: ${sesStatus.missingVars.join(', ')}`,
      }
    }

    const allSubs = await getAllSubscribersDedupedD1(cfg)
    const recipients = allSubs
      .filter((s) => s.status === 'subscribed')
      .filter((s) => params.targetSite === 'all' || s.site === params.targetSite)
      .map((s) => s.email)

    if (recipients.length === 0) {
      return {
        success: false,
        error: 'No active subscribed emails match this audience filter.',
      }
    }

    const deals = params.includeDeals ? await selectWeeklyNewsletterDeals(settings.weekly_max_deals || 5) : []
    const batchRes = await sendNewsletterBatchViaSes({
      recipients,
      subject,
      previewText: params.previewText,
      headline,
      bodyText,
      deals,
      fromName: settings.from_name,
      fromEmail: sesStatus.fromEmail,
      replyTo: sesStatus.replyTo,
    })

    if (params.campaignType === 'weekly_deals' && batchRes.sentCount > 0) {
      await saveNewsletterSettingsD1(cfg, { weekly_deals_last_sent_at: new Date().toISOString() })
    }

    await logAdminActivity({
      staff_email: staff.email,
      action: 'NEWSLETTER_CAMPAIGN_SENT',
      target_type: 'system',
      details: {
        subject,
        targetSite: params.targetSite,
        total: recipients.length,
        sent: batchRes.sentCount,
        failed: batchRes.failedCount,
      },
    })

    revalidatePath('/newsletter')

    if (batchRes.sentCount === 0 && batchRes.failedCount > 0) {
      return {
        success: false,
        error: `AWS SES failed for all ${batchRes.failedCount} recipient(s): ${batchRes.errors[0] || 'Check SES Sandbox / verified domain.'}`,
      }
    }

    return {
      success: true,
      sentCount: batchRes.sentCount,
      failedCount: batchRes.failedCount,
      message: `Broadcast delivered to ${batchRes.sentCount}/${recipients.length} subscriber(s) via AWS SES.${batchRes.failedCount > 0 ? ` (${batchRes.failedCount} failed)` : ''}`,
    }
  } catch (err: any) {
    console.error('sendNewsletterCampaignAction error:', err)
    return { success: false, error: err?.message || 'Broadcast failed.' }
  }
}

export async function previewWeeklyNewsletterTemplateAction(
  draftOverrides?: Partial<NewsletterSettings>
): Promise<{
  success: boolean
  subject?: string
  html?: string
  starterHtml?: string
  dealsCount?: number
  error?: string
}> {
  try {
    await requireAuthenticatedStaff('newsletter')
    const cfg = getD1NewsletterConfig()
    const baseSettings: NewsletterSettings = cfg
      ? await getNewsletterSettingsD1(cfg)
      : {
          weekly_deals_enabled: true,
          weekly_deals_day: 'friday',
          weekly_deals_hour_utc: 14,
          weekly_deals_last_sent_at: null,
          from_name: 'Producer Toy',
          from_email: process.env.AWS_SES_FROM_EMAIL?.trim() || 'newsletter@mail.producertoy.com',
          reply_to: process.env.AWS_SES_REPLY_TO?.trim() || 'support@producertoy.com',
          ...DEFAULT_WEEKLY_TEMPLATE_FIELDS,
        }

    const effective: NewsletterSettings = {
      ...baseSettings,
      ...(draftOverrides || {}),
    }

    const deals = await selectWeeklyNewsletterDeals(effective.weekly_max_deals || 5)
    const preview = buildWeeklyNewsletterContent({
      settings: effective,
      deals,
      unsubscribeUrl: buildUnsubscribeUrl('preview@producertoy.com'),
    })

    return {
      success: true,
      subject: preview.subject,
      html: preview.html,
      starterHtml: getStarterCustomWeeklyHtml(),
      dealsCount: deals.length,
    }
  } catch (err: any) {
    return { success: false, error: err?.message || 'Unable to render weekly template preview.' }
  }
}

export async function resetWeeklyNewsletterTemplateAction(): Promise<{
  success: boolean
  settings?: NewsletterSettings
  error?: string
}> {
  try {
    const staff = await requireAuthenticatedStaff('newsletter')
    const cfg = getD1NewsletterConfig()
    if (!cfg) {
      return { success: false, error: 'Cloudflare D1 credentials are not configured.' }
    }
    const settings = await resetWeeklyTemplateSettingsD1(cfg)
    await logAdminActivity({
      staff_email: staff.email,
      action: 'NEWSLETTER_WEEKLY_TEMPLATE_RESET',
      target_type: 'system',
    })
    revalidatePath('/newsletter')
    return { success: true, settings }
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to reset weekly template.' }
  }
}

export async function sendWeeklyTemplateTestAction(params: {
  testEmail: string
  templateOverrides?: Partial<NewsletterSettings>
}): Promise<{ success: boolean; message?: string; error?: string }> {
  try {
    const staff = await requireAuthenticatedStaff('newsletter')
    const testEmail = normalizeEmail(params.testEmail)
    if (!testEmail || !EMAIL_RE.test(testEmail)) {
      return { success: false, error: 'Enter a valid test recipient email.' }
    }

    const cfg = getD1NewsletterConfig()
    if (!cfg) {
      return { success: false, error: 'Cloudflare D1 credentials are not configured.' }
    }
    const baseSettings = await getNewsletterSettingsD1(cfg)
    const effective: NewsletterSettings = {
      ...baseSettings,
      ...(params.templateOverrides || {}),
    }

    const sesStatus = getAwsSesEnvStatus(effective.from_email, effective.reply_to)
    if (!sesStatus.configured) {
      return {
        success: false,
        error: `AWS SES is not ready yet. Missing: ${sesStatus.missingVars.join(', ')}`,
      }
    }

    const deals = await selectWeeklyNewsletterDeals(effective.weekly_max_deals || 5)
    const unsubUrl = buildUnsubscribeUrl(testEmail)
    const rendered = buildWeeklyNewsletterContent({
      settings: effective,
      deals,
      unsubscribeUrl: unsubUrl,
    })

    const fromAddress = sesStatus.fromEmail.includes('<')
      ? sesStatus.fromEmail
      : `${effective.from_name || 'Producer Toy'} <${sesStatus.fromEmail}>`

    const sendRes = await sendSingleEmailViaSes({
      to: testEmail,
      subject: `[WEEKLY TEST] ${rendered.subject}`,
      html: rendered.html,
      text: rendered.text,
      fromAddress,
      replyTo: sesStatus.replyTo,
      unsubscribeUrl: unsubUrl,
    })

    if (!sendRes.success) {
      return { success: false, error: sendRes.error || 'AWS SES test send failed.' }
    }

    await logAdminActivity({
      staff_email: staff.email,
      action: 'NEWSLETTER_WEEKLY_TEST_SENT',
      target_type: 'system',
      target_id: testEmail,
      details: { subject: rendered.subject, dealsCount: deals.length, messageId: sendRes.messageId },
    })

    return {
      success: true,
      message: `Weekly template test sent cleanly to ${testEmail} (${deals.length} Turso deals, MessageId: ${sendRes.messageId || 'ok'}).`,
    }
  } catch (err: any) {
    return { success: false, error: err?.message || 'Weekly test send failed.' }
  }
}

export async function runWeeklyDealsNowAction(forceOverride = true) {
  try {
    const staff = await requireAuthenticatedStaff('newsletter')
    const cfg = getD1NewsletterConfig()
    if (!cfg) {
      return { success: false, error: 'Cloudflare D1 credentials missing.' }
    }
    const settings = await getNewsletterSettingsD1(cfg)
    if (!forceOverride && !settings.weekly_deals_enabled) {
      return { success: false, error: 'Weekly Deals automation is toggled OFF.' }
    }

    const sesStatus = getAwsSesEnvStatus(settings.from_email, settings.reply_to)
    if (!sesStatus.configured) {
      return {
        success: false,
        error: `AWS SES is not ready yet. Missing: ${sesStatus.missingVars.join(', ')}`,
      }
    }

    const allSubs = await getAllSubscribersDedupedD1(cfg)
    const recipients = allSubs.filter((s) => s.status === 'subscribed').map((s) => s.email)
    if (recipients.length === 0) {
      return { success: false, error: 'No active subscribed emails found in Cloudflare D1.' }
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
      replyTo: sesStatus.replyTo,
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

    await logAdminActivity({
      staff_email: staff.email,
      action: 'NEWSLETTER_WEEKLY_DEALS_TRIGGERED',
      target_type: 'system',
      details: {
        forceOverride,
        total: recipients.length,
        sent: batchRes.sentCount,
        failed: batchRes.failedCount,
        dealsCount: deals.length,
      },
    })

    revalidatePath('/newsletter')

    if (batchRes.sentCount === 0 && batchRes.failedCount > 0) {
      return {
        success: false,
        error: `AWS SES failed for all ${batchRes.failedCount} recipient(s): ${batchRes.errors[0] || 'Check SES Sandbox / verified domain.'}`,
      }
    }

    return {
      success: true,
      sentCount: batchRes.sentCount,
      failedCount: batchRes.failedCount,
      message: `Weekly digest delivered to ${batchRes.sentCount}/${recipients.length} subscriber(s) with ${deals.length} live deals via AWS SES.${batchRes.failedCount > 0 ? ` (${batchRes.failedCount} failed)` : ''}`,
    }
  } catch (err: any) {
    return { success: false, error: err?.message || 'Weekly deals send failed.' }
  }
}
