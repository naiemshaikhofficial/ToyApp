import crypto from 'crypto'
import {
  SESv2Client,
  SendEmailCommand,
  GetAccountCommand,
  ListEmailIdentitiesCommand,
} from '@aws-sdk/client-sesv2'

export interface AwsSesEnvStatus {
  configured: boolean
  region: string
  fromEmail: string
  replyTo: string
  missingVars: string[]
  hasCloudflareD1: boolean
  missingCloudflareVars: string[]
}

export interface AwsSesDiagnostic {
  ok: boolean
  productionAccessEnabled?: boolean
  sendingEnabled?: boolean
  max24HourSend?: number
  sentLast24Hours?: number
  maxSendRate?: number
  identities?: Array<{ name: string; type: string; sendingEnabled: boolean }>
  error?: string
}

export interface NewsletterDealItem {
  title: string
  slug: string
  badge: string
  dealPrice?: string | null
  regularPrice?: string | null
  excerpt?: string | null
}

export function getAwsSesEnvStatus(overrideFrom?: string, overrideReplyTo?: string): AwsSesEnvStatus {
  const region = (process.env.AWS_SES_REGION || process.env.AWS_REGION || 'us-east-1').trim()
  const accessKeyId = process.env.AWS_ACCESS_KEY_ID?.trim()
  const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY?.trim()
  const fromEmail = (overrideFrom || process.env.AWS_SES_FROM_EMAIL || '').trim()
  const replyTo = (overrideReplyTo || process.env.AWS_SES_REPLY_TO || 'support@producertoy.com').trim()

  const missingVars: string[] = []
  if (!accessKeyId) missingVars.push('AWS_ACCESS_KEY_ID')
  if (!secretAccessKey) missingVars.push('AWS_SECRET_ACCESS_KEY')
  if (!process.env.AWS_SES_REGION && !process.env.AWS_REGION) missingVars.push('AWS_SES_REGION')
  if (!fromEmail) missingVars.push('AWS_SES_FROM_EMAIL')

  const missingCloudflareVars: string[] = []
  if (!process.env.CLOUDFLARE_ACCOUNT_ID?.trim()) missingCloudflareVars.push('CLOUDFLARE_ACCOUNT_ID')
  if (!process.env.CLOUDFLARE_D1_DATABASE_ID?.trim()) missingCloudflareVars.push('CLOUDFLARE_D1_DATABASE_ID')
  if (!(process.env.CLOUDFLARE_STORAGE_TOKEN || process.env.CLOUDFLARE_API_TOKEN)?.trim()) {
    missingCloudflareVars.push('CLOUDFLARE_STORAGE_TOKEN')
  }

  return {
    configured: Boolean(accessKeyId && secretAccessKey && fromEmail),
    region,
    fromEmail: fromEmail || 'newsletter@producertoy.com',
    replyTo,
    missingVars,
    hasCloudflareD1: missingCloudflareVars.length === 0,
    missingCloudflareVars,
  }
}

function createSesClient(): SESv2Client {
  const region = (process.env.AWS_SES_REGION || process.env.AWS_REGION || 'us-east-1').trim()
  const accessKeyId = process.env.AWS_ACCESS_KEY_ID?.trim()
  const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY?.trim()

  if (!accessKeyId || !secretAccessKey) {
    throw new Error('AWS SES credentials (AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY) are not configured.')
  }

  return new SESv2Client({
    region,
    credentials: { accessKeyId, secretAccessKey },
  })
}

export function buildUnsubscribeUrl(email: string): string {
  const clean = email.trim().toLowerCase()
  const secret =
    process.env.NEWSLETTER_UNSUBSCRIBE_SECRET?.trim() ||
    process.env.CLOUDFLARE_STORAGE_TOKEN?.trim() ||
    process.env.CRON_SECRET?.trim() ||
    'producertoy-newsletter-unsub-v1'
  const token = crypto.createHmac('sha256', secret).update(clean).digest('hex').slice(0, 32)
  const base = (process.env.NEXT_PUBLIC_NEWS_SITE_URL || 'https://news.producertoy.com').replace(/\/$/, '')
  return `${base}/api/newsletter/unsubscribe?email=${encodeURIComponent(clean)}&token=${token}`
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function formatInlineMarkdownToHtml(line: string): string {
  const escaped = escapeHtml(line)
  return escaped
    .replace(/\*\*([^*]+)\*\*/g, '<strong style="color:#ffffff;">$1</strong>')
    .replace(
      /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
      '<a href="$2" style="color:#ffffff;text-decoration:underline;font-weight:600;">$1</a>'
    )
}

export function convertMarkdownBodyToHtml(bodyText: string): string {
  const lines = bodyText.replace(/\r\n/g, '\n').split('\n')
  const blocks: string[] = []
  let inList = false

  const closeList = () => {
    if (inList) {
      blocks.push('</ul>')
      inList = false
    }
  }

  for (const rawLine of lines) {
    const trimmed = rawLine.trim()
    if (!trimmed) {
      closeList()
      continue
    }

    if (trimmed.startsWith('## ')) {
      closeList()
      blocks.push(
        `<h2 style="margin:22px 0 10px 0;font-size:17px;font-weight:700;color:#ffffff;letter-spacing:-0.01em;">${formatInlineMarkdownToHtml(trimmed.slice(3))}</h2>`
      )
      continue
    }

    if (trimmed.startsWith('# ')) {
      closeList()
      blocks.push(
        `<h2 style="margin:24px 0 10px 0;font-size:19px;font-weight:800;color:#ffffff;">${formatInlineMarkdownToHtml(trimmed.slice(2))}</h2>`
      )
      continue
    }

    if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
      if (!inList) {
        blocks.push('<ul style="margin:12px 0;padding-left:20px;color:#d4d4d8;">')
        inList = true
      }
      blocks.push(
        `<li style="margin:6px 0;font-size:14px;line-height:1.6;">${formatInlineMarkdownToHtml(trimmed.slice(2))}</li>`
      )
      continue
    }

    closeList()
    blocks.push(
      `<p style="margin:12px 0;font-size:14px;line-height:1.7;color:#d4d4d8;">${formatInlineMarkdownToHtml(trimmed)}</p>`
    )
  }

  closeList()
  return blocks.join('\n')
}

export function buildNewsletterEmailContent(params: {
  subject: string
  previewText?: string
  headline: string
  bodyText: string
  deals?: NewsletterDealItem[]
  unsubscribeUrl: string
  senderName?: string
}): { html: string; text: string } {
  const safeHeadline = escapeHtml(params.headline || params.subject)
  const safePreview = escapeHtml(params.previewText || params.headline || params.subject)
  const bodyHtml = convertMarkdownBodyToHtml(params.bodyText || '')

  const dealsHtml =
    params.deals && params.deals.length > 0
      ? `
      <tr>
        <td style="padding:8px 32px 24px 32px;">
          <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.12em;color:#a1a1aa;margin-bottom:12px;">
            Curated Weekly VST Deals &amp; Freebies
          </div>
          ${params.deals
            .map((deal) => {
              const url = `https://news.producertoy.com/news/${encodeURIComponent(deal.slug)}`
              const priceLine = deal.dealPrice
                ? `${escapeHtml(deal.dealPrice)}${deal.regularPrice ? ` <span style="color:#71717a;text-decoration:line-through;font-weight:400;">${escapeHtml(deal.regularPrice)}</span>` : ''}`
                : ''
              return `
              <div style="margin-bottom:12px;padding:14px 16px;background:#1a1a1a;border:1px solid #2b2b2b;border-radius:10px;">
                <div style="font-size:10px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#a1a1aa;margin-bottom:4px;">
                  ${escapeHtml(deal.badge || 'DEAL')}${priceLine ? ` • <span style="color:#ffffff;">${priceLine}</span>` : ''}
                </div>
                <a href="${url}" style="display:block;font-size:15px;font-weight:700;color:#ffffff;text-decoration:none;margin-bottom:6px;">
                  ${escapeHtml(deal.title)}
                </a>
                ${deal.excerpt ? `<div style="font-size:12px;line-height:1.5;color:#a1a1aa;margin-bottom:8px;">${escapeHtml(deal.excerpt.slice(0, 140))}</div>` : ''}
                <a href="${url}" style="font-size:12px;font-weight:600;color:#ffffff;text-decoration:underline;">View Deal →</a>
              </div>`
            })
            .join('')}
        </td>
      </tr>`
      : ''

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(params.subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#0d0d0d;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;color:#e4e4e7;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${safePreview}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#0d0d0d;padding:32px 14px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" style="max-width:600px;background-color:#141414;border:1px solid #262626;border-radius:12px;overflow:hidden;" cellspacing="0" cellpadding="0">
          <tr><td style="height:3px;background-color:#ffffff;"></td></tr>
          <tr>
            <td style="padding:28px 32px 18px 32px;border-bottom:1px solid #202020;">
              <div style="font-size:11px;font-weight:700;letter-spacing:0.16em;text-transform:uppercase;color:#a1a1aa;">
                ${escapeHtml(params.senderName || 'PRODUCER TOY')} • DISPATCH
              </div>
              <h1 style="margin:10px 0 0 0;font-size:22px;font-weight:800;line-height:1.3;color:#ffffff;">
                ${safeHeadline}
              </h1>
            </td>
          </tr>
          <tr>
            <td style="padding:20px 32px 16px 32px;">
              ${bodyHtml}
            </td>
          </tr>
          ${dealsHtml}
          <tr>
            <td style="padding:18px 32px 26px 32px;border-top:1px solid #202020;text-align:center;">
              <div style="margin-bottom:14px;">
                <a href="https://producertoy.com" style="display:inline-block;padding:10px 22px;background:#ffffff;color:#000000;border-radius:8px;font-size:12px;font-weight:800;text-decoration:none;text-transform:uppercase;letter-spacing:0.08em;margin-right:8px;">Visit Store</a>
                <a href="https://news.producertoy.com" style="display:inline-block;padding:10px 18px;background:#242424;color:#ffffff;border:1px solid #34363d;border-radius:8px;font-size:12px;font-weight:700;text-decoration:none;text-transform:uppercase;letter-spacing:0.06em;">Latest Deals</a>
              </div>
              <p style="margin:0;font-size:11px;line-height:1.6;color:#71717a;">
                You received this email because you subscribed on Producer Toy (Store, Blogs, or News).<br/>
                <a href="${params.unsubscribeUrl}" style="color:#a1a1aa;text-decoration:underline;">Unsubscribe with one click</a>
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`

  const dealsText =
    params.deals && params.deals.length > 0
      ? '\n\n--- WEEKLY DEALS ---\n' +
        params.deals
          .map(
            (d) =>
              `- ${d.title} (${d.badge}${d.dealPrice ? ` • ${d.dealPrice}` : ''})\n  https://news.producertoy.com/news/${d.slug}`
          )
          .join('\n')
      : ''

  const text = `${params.headline || params.subject}\n\n${params.bodyText || ''}${dealsText}\n\nVisit: https://producertoy.com\nUnsubscribe: ${params.unsubscribeUrl}`

  return { html, text }
}

export async function inspectAwsSesAccount(): Promise<AwsSesDiagnostic> {
  try {
    const client = createSesClient()
    const [account, identities] = await Promise.all([
      client.send(new GetAccountCommand({})),
      client.send(new ListEmailIdentitiesCommand({ PageSize: 20 })),
    ])

    return {
      ok: true,
      productionAccessEnabled: Boolean(account.ProductionAccessEnabled),
      sendingEnabled: Boolean(account.SendingEnabled),
      max24HourSend: Number(account.SendQuota?.Max24HourSend || 0),
      sentLast24Hours: Number(account.SendQuota?.SentLast24Hours || 0),
      maxSendRate: Number(account.SendQuota?.MaxSendRate || 1),
      identities: (identities.EmailIdentities || []).map((id) => ({
        name: String(id.IdentityName || ''),
        type: String(id.IdentityType || ''),
        sendingEnabled: Boolean(id.SendingEnabled),
      })),
    }
  } catch (err: any) {
    return {
      ok: false,
      error: err?.message || 'Unable to connect to AWS SES v2 API.',
    }
  }
}

export async function sendSingleEmailViaSes(params: {
  to: string
  subject: string
  html: string
  text: string
  fromAddress: string
  replyTo?: string
  unsubscribeUrl: string
}): Promise<{ success: boolean; messageId?: string; error?: string }> {
  try {
    const client = createSesClient()
    const res = await client.send(
      new SendEmailCommand({
        FromEmailAddress: params.fromAddress,
        ReplyToAddresses: params.replyTo ? [params.replyTo] : undefined,
        Destination: { ToAddresses: [params.to] },
        Content: {
          Simple: {
            Subject: { Data: params.subject, Charset: 'UTF-8' },
            Body: {
              Html: { Data: params.html, Charset: 'UTF-8' },
              Text: { Data: params.text, Charset: 'UTF-8' },
            },
            Headers: [
              { Name: 'List-Unsubscribe', Value: `<${params.unsubscribeUrl}>` },
              { Name: 'List-Unsubscribe-Post', Value: 'List-Unsubscribe=One-Click' },
            ],
          },
        },
      })
    )
    return { success: true, messageId: res.MessageId }
  } catch (err: any) {
    return { success: false, error: err?.message || 'SES send failed' }
  }
}

export async function sendNewsletterBatchViaSes(params: {
  recipients: string[]
  subject: string
  previewText?: string
  headline: string
  bodyText: string
  deals?: NewsletterDealItem[]
  fromName: string
  fromEmail: string
  replyTo?: string
}): Promise<{ sentCount: number; failedCount: number; errors: string[] }> {
  const cleanRecipients = Array.from(
    new Set(params.recipients.map((e) => e.trim().toLowerCase()).filter(Boolean))
  )

  const fromAddress = params.fromEmail.includes('<')
    ? params.fromEmail
    : `${params.fromName || 'Producer Toy'} <${params.fromEmail}>`

  let sentCount = 0
  let failedCount = 0
  const errors: string[] = []

  // Send sequentially in small paced batches to stay safely inside SES per-second rate limits
  const BATCH_SIZE = 5
  for (let i = 0; i < cleanRecipients.length; i += BATCH_SIZE) {
    const chunk = cleanRecipients.slice(i, i + BATCH_SIZE)
    const results = await Promise.all(
      chunk.map(async (recipient) => {
        const unsubUrl = buildUnsubscribeUrl(recipient)
        const { html, text } = buildNewsletterEmailContent({
          subject: params.subject,
          previewText: params.previewText,
          headline: params.headline,
          bodyText: params.bodyText,
          deals: params.deals,
          unsubscribeUrl: unsubUrl,
          senderName: params.fromName,
        })
        return sendSingleEmailViaSes({
          to: recipient,
          subject: params.subject,
          html,
          text,
          fromAddress,
          replyTo: params.replyTo,
          unsubscribeUrl: unsubUrl,
        })
      })
    )

    for (const r of results) {
      if (r.success) {
        sentCount += 1
      } else {
        failedCount += 1
        if (r.error && errors.length < 5) errors.push(r.error)
      }
    }

    if (i + BATCH_SIZE < cleanRecipients.length) {
      await new Promise((resolve) => setTimeout(resolve, 450))
    }
  }

  return { sentCount, failedCount, errors }
}
