import crypto from 'crypto'
import {
  SESv2Client,
  SendEmailCommand,
  GetAccountCommand,
  ListEmailIdentitiesCommand,
} from '@aws-sdk/client-sesv2'
import {
  DEFAULT_WEEKLY_TEMPLATE_FIELDS,
  type NewsletterSettings,
  type WeeklyLayoutStyle,
} from '@/lib/cloudflare/newsletterD1'
import type { WeeklyNewsletterDealItem } from '@/lib/turso/weeklyDealsSource'

export type NewsletterDealItem = WeeklyNewsletterDealItem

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

const PRODUCER_TOY_TOP_LOGO = 'https://imagizer.imageshack.com/a/img923/2206/2pwK36.png'
const PRODUCER_TOY_NEWS_LOGO = 'https://news.producertoy.com/news-bear-mascot.png'
const PRODUCER_TOY_FOOTER_LOGO = 'https://imagizer.imageshack.com/a/img922/171/nu2UgR.png'
const SUPPORT_MAIL_ICON = 'https://img.icons8.com/ios-filled/50/a1a1aa/mail.png'

const SOCIAL_LINKS = [
  {
    name: 'Instagram',
    href: 'https://instagram.com/producertoy',
    icon: 'https://img.icons8.com/?size=100&id=32292&format=png&color=ffffff',
  },
  {
    name: 'YouTube',
    href: 'https://youtube.com/@producertoy',
    icon: 'https://img.icons8.com/?size=100&id=37325&format=png&color=ffffff',
  },
  {
    name: 'X (Twitter)',
    href: 'https://x.com/producertoy',
    icon: 'https://img.icons8.com/?size=100&id=phOKFKYpe00C&format=png&color=ffffff',
  },
  {
    name: 'Facebook',
    href: 'https://facebook.com/producertoy',
    icon: 'https://img.icons8.com/?size=100&id=118467&format=png&color=ffffff',
  },
  {
    name: 'Producer Toy',
    href: 'https://producertoy.com',
    icon: 'https://img.icons8.com/?size=100&id=3685&format=png&color=ffffff',
  },
]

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
    fromEmail: fromEmail || 'newsletter@mail.producertoy.com',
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

export function formatWeekDateLabel(date = new Date()): string {
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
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

function renderProducerToyHeaderHtml(subLabel: string, bannerText?: string): string {
  const safeSub = escapeHtml(subLabel)
  const bannerRow = bannerText
    ? `
      <tr>
        <td align="center" style="background-color:#ffffff;padding:10px 20px;border-bottom:1px solid #222226;">
          <a href="https://news.producertoy.com" target="_blank" style="color:#0a0a0c;text-decoration:none;font-size:12px;font-weight:800;letter-spacing:0.04em;display:inline-block;">
            ${escapeHtml(bannerText)}
          </a>
        </td>
      </tr>`
    : ''

  return `
    <tr>
      <td align="center" style="padding:28px 24px 20px 24px;background-color:#0b0b0d;border-bottom:1px solid #1f1f24;">
        <a href="https://producertoy.com" target="_blank" draggable="false" style="text-decoration:none;display:inline-block;">
          <img
            src="${PRODUCER_TOY_TOP_LOGO}"
            alt="Producer Toy"
            width="162"
            draggable="false"
            style="display:block;margin:0 auto;border:0;outline:none;-webkit-user-drag:none;"
          />
        </a>
        <table role="presentation" border="0" cellspacing="0" cellpadding="0" align="center" style="margin:12px auto 0 auto;">
          <tr>
            <td style="background-color:#151519;border:1px solid #28282f;border-radius:9999px;padding:5px 12px;">
              <a href="https://news.producertoy.com" target="_blank" style="text-decoration:none;display:inline-block;">
                <table role="presentation" border="0" cellspacing="0" cellpadding="0">
                  <tr>
                    <td style="vertical-align:middle;padding-right:6px;">
                      <img src="${PRODUCER_TOY_NEWS_LOGO}" alt="Producer Toy News" width="16" height="18" style="display:block;border:0;outline:none;" />
                    </td>
                    <td style="vertical-align:middle;font-size:10px;font-weight:800;letter-spacing:0.12em;text-transform:uppercase;color:#d4d4d8;">
                      PRODUCER TOY NEWS &bull; ${safeSub}
                    </td>
                  </tr>
                </table>
              </a>
            </td>
          </tr>
        </table>
      </td>
    </tr>
    ${bannerRow}`
}

function renderProducerToyFooterHtml(params: {
  unsubscribeUrl: string
  replyTo?: string
  footerNote?: string
}): string {
  const supportEmail = escapeHtml(params.replyTo || 'support@producertoy.com')
  const footerNote = escapeHtml(
    params.footerNote ||
      'You received this email because you subscribed on Producer Toy (Store, Blogs, or News).'
  )
  const year = new Date().getUTCFullYear()

  const socialsHtml = SOCIAL_LINKS.map(
    (s) => `
      <td align="center" style="padding:0 10px;">
        <a href="${s.href}" target="_blank" draggable="false" title="${s.name}" style="text-decoration:none;display:inline-block;">
          <img
            src="${s.icon}"
            width="20"
            height="20"
            alt="${s.name}"
            draggable="false"
            style="display:block;width:20px;height:20px;border:0;outline:none;opacity:0.85;-webkit-user-drag:none;"
          />
        </a>
      </td>`
  ).join('')

  return `
    <tr>
      <td style="padding:34px 28px 30px 28px;background-color:#0b0b0d;border-top:1px solid #1f1f24;text-align:center;" class="mobile-p-20">
        <div style="margin-bottom:16px;">
          <a href="https://producertoy.com" target="_blank" draggable="false" style="text-decoration:none;display:inline-block;">
            <img
              src="${PRODUCER_TOY_FOOTER_LOGO}"
              alt="Producer Toy"
              width="156"
              height="55"
              draggable="false"
              style="display:block;margin:0 auto;border:0;outline:none;-webkit-user-drag:none;"
            />
          </a>
        </div>

        <div style="width:48px;height:1px;background-color:#26262c;margin:0 auto 18px auto;"></div>

        <!-- Support Contact -->
        <table role="presentation" border="0" cellspacing="0" cellpadding="0" align="center" style="margin:0 auto 20px auto;">
          <tr>
            <td style="vertical-align:middle;padding-right:6px;">
              <img src="${SUPPORT_MAIL_ICON}" width="14" height="14" alt="Support" style="display:block;border:0;outline:none;" />
            </td>
            <td style="vertical-align:middle;font-size:12px;">
              <span style="color:#71717a;margin-right:4px;">Looking for help?</span>
              <a href="mailto:${supportEmail}" style="color:#d4d4d8;text-decoration:none;font-weight:600;">${supportEmail}</a>
            </td>
          </tr>
        </table>

        <!-- Social Icons -->
        <table role="presentation" border="0" cellspacing="0" cellpadding="0" align="center" style="margin:0 auto 20px auto;">
          <tr>${socialsHtml}</tr>
        </table>

        <!-- Ecosystem Links -->
        <div style="font-size:11px;color:#71717a;margin-bottom:16px;line-height:1.8;">
          <a href="https://producertoy.com" target="_blank" style="color:#a1a1aa;text-decoration:none;font-weight:600;">Store</a>
          &nbsp;&bull;&nbsp;
          <a href="https://news.producertoy.com" target="_blank" style="color:#a1a1aa;text-decoration:none;font-weight:600;">News &amp; Deals</a>
          &nbsp;&bull;&nbsp;
          <a href="https://blog.producertoy.com" target="_blank" style="color:#a1a1aa;text-decoration:none;font-weight:600;">Blogs</a>
          &nbsp;&bull;&nbsp;
          <a href="https://producertoy.com/support" target="_blank" style="color:#a1a1aa;text-decoration:none;font-weight:600;">Support</a>
        </div>

        <!-- Legal & Unsubscribe -->
        <p style="margin:0 0 10px 0;font-size:11px;line-height:1.6;color:#71717a;max-width:460px;margin-left:auto;margin-right:auto;">
          ${footerNote}
        </p>

        <div style="font-size:11px;color:#71717a;margin-bottom:12px;">
          <a href="${params.unsubscribeUrl}" target="_blank" style="color:#d4d4d8;text-decoration:underline;font-weight:600;">Unsubscribe</a>
          &nbsp;|&nbsp;
          <a href="mailto:${supportEmail}" style="color:#a1a1aa;text-decoration:underline;">Contact Support</a>
          &nbsp;|&nbsp;
          <a href="https://producertoy.com/privacy" target="_blank" style="color:#a1a1aa;text-decoration:underline;">Privacy Policy</a>
          &nbsp;|&nbsp;
          <a href="https://producertoy.com/terms" target="_blank" style="color:#a1a1aa;text-decoration:underline;">Terms</a>
        </div>

        <div style="font-size:10.5px;color:#52525b;line-height:1.5;">
          &copy; ${year} Producer Toy. All rights reserved.
        </div>
      </td>
    </tr>`
}

function getDealTargetUrl(deal: NewsletterDealItem): string {
  return deal.affiliateUrl || deal.newsUrl || `https://news.producertoy.com/news/${encodeURIComponent(deal.slug)}`
}

function getDealNewsUrl(deal: NewsletterDealItem): string {
  return deal.newsUrl || `https://news.producertoy.com/news/${encodeURIComponent(deal.slug)}`
}

function renderPriceBadgeLine(deal: NewsletterDealItem): string {
  const tagText = escapeHtml(deal.discountLabel || deal.badge || 'HOT DEAL')
  const regPart = deal.regularPrice
    ? ` <span style="color:#71717a;text-decoration:line-through;font-weight:400;margin-left:4px;">${escapeHtml(deal.regularPrice)}</span>`
    : ''
  const pricePart = deal.dealPrice
    ? `<span style="color:#ffffff;font-weight:800;">${escapeHtml(deal.dealPrice)}</span>${regPart}`
    : ''

  return `
    <div style="margin-bottom:8px;">
      <span style="display:inline-block;background-color:#ffffff;color:#0a0a0c;font-size:10px;font-weight:800;letter-spacing:0.08em;text-transform:uppercase;padding:3px 8px;border-radius:4px;margin-right:8px;vertical-align:middle;">
        ${tagText}
      </span>
      ${pricePart ? `<span style="font-size:13px;vertical-align:middle;">${pricePart}</span>` : ''}
    </div>`
}

function renderHeroDealCard(deal: NewsletterDealItem, ctaLabel: string): string {
  const targetUrl = getDealTargetUrl(deal)
  const newsUrl = getDealNewsUrl(deal)
  const safeTitle = escapeHtml(deal.title)
  const safeExcerpt = escapeHtml((deal.excerpt || '').slice(0, 210))
  const safeCta = escapeHtml(ctaLabel || 'Get the Plugin')

  const imgBlock = deal.imageUrl
    ? `
      <a href="${targetUrl}" target="_blank" style="display:block;text-decoration:none;background-color:#09090b;">
        <img
          src="${escapeHtml(deal.imageUrl)}"
          alt="${safeTitle}"
          width="536"
          style="display:block;width:100%;max-width:536px;height:auto;max-height:290px;object-fit:cover;border:0;outline:none;"
        />
      </a>`
    : ''

  return `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#151519;border:1px solid #28282f;border-radius:14px;overflow:hidden;margin-bottom:20px;">
      ${imgBlock ? `<tr><td>${imgBlock}</td></tr>` : ''}
      <tr>
        <td style="padding:20px 22px 22px 22px;">
          ${renderPriceBadgeLine(deal)}
          <a href="${newsUrl}" target="_blank" style="display:block;font-size:18px;font-weight:800;line-height:1.35;color:#ffffff;text-decoration:none;margin-bottom:8px;">
            ${safeTitle}
          </a>
          ${safeExcerpt ? `<p style="margin:0 0 16px 0;font-size:13px;line-height:1.6;color:#a1a1aa;">${safeExcerpt}</p>` : ''}
          <table role="presentation" cellspacing="0" cellpadding="0" border="0">
            <tr>
              <td align="center" style="background-color:#ffffff;border-radius:8px;">
                <a href="${targetUrl}" target="_blank" style="display:inline-block;padding:11px 22px;font-size:12px;font-weight:800;letter-spacing:0.06em;text-transform:uppercase;color:#0a0a0c;text-decoration:none;">
                  ${safeCta} &rarr;
                </a>
              </td>
              <td style="padding-left:14px;vertical-align:middle;">
                <a href="${newsUrl}" target="_blank" style="font-size:12px;font-weight:600;color:#a1a1aa;text-decoration:underline;">
                  Deal Story
                </a>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>`
}

function renderCompactGridDealCard(deal: NewsletterDealItem, ctaLabel: string): string {
  const targetUrl = getDealTargetUrl(deal)
  const newsUrl = getDealNewsUrl(deal)
  const safeTitle = escapeHtml(deal.title)
  const safeExcerpt = escapeHtml((deal.excerpt || '').slice(0, 115))
  const safeCta = escapeHtml(ctaLabel || 'Get the Plugin')

  const imgBlock = deal.imageUrl
    ? `
      <a href="${targetUrl}" target="_blank" style="display:block;text-decoration:none;background-color:#09090b;">
        <img
          src="${escapeHtml(deal.imageUrl)}"
          alt="${safeTitle}"
          width="260"
          style="display:block;width:100%;height:142px;object-fit:cover;border:0;outline:none;"
        />
      </a>`
    : ''

  return `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#151519;border:1px solid #26262c;border-radius:12px;overflow:hidden;">
      ${imgBlock ? `<tr><td>${imgBlock}</td></tr>` : ''}
      <tr>
        <td style="padding:14px 15px 16px 15px;">
          ${renderPriceBadgeLine(deal)}
          <a href="${newsUrl}" target="_blank" style="display:block;font-size:14px;font-weight:700;line-height:1.35;color:#ffffff;text-decoration:none;margin-bottom:6px;">
            ${safeTitle}
          </a>
          ${safeExcerpt ? `<div style="font-size:12px;line-height:1.5;color:#9e9ea7;margin-bottom:12px;">${safeExcerpt}</div>` : ''}
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
            <tr>
              <td align="center" style="background-color:#ffffff;border-radius:7px;">
                <a href="${targetUrl}" target="_blank" style="display:block;padding:9px 12px;font-size:11px;font-weight:800;letter-spacing:0.06em;text-transform:uppercase;color:#0a0a0c;text-decoration:none;">
                  ${safeCta} &rarr;
                </a>
              </td>
            </tr>
          </table>
          <div style="text-align:center;margin-top:8px;">
            <a href="${newsUrl}" target="_blank" style="font-size:11px;color:#71717a;text-decoration:underline;">
              Full News Details
            </a>
          </div>
        </td>
      </tr>
    </table>`
}

export function renderWeeklyDealsSectionHtml(
  deals: NewsletterDealItem[],
  options?: { layoutStyle?: WeeklyLayoutStyle; ctaLabel?: string }
): { heroHtml: string; gridHtml: string } {
  const ctaLabel = options?.ctaLabel || 'Get the Plugin'
  const layoutStyle = options?.layoutStyle || 'hero_grid'

  if (!deals || deals.length === 0) {
    const emptyBlock = `
      <div style="padding:18px;border:1px solid #26262c;background-color:#151519;border-radius:12px;text-align:center;color:#a1a1aa;font-size:13px;">
        Explore today's live plugin discounts on <a href="https://news.producertoy.com" style="color:#ffffff;text-decoration:underline;font-weight:600;">news.producertoy.com</a>.
      </div>`
    return { heroHtml: emptyBlock, gridHtml: emptyBlock }
  }

  const heroDeal = deals[0]
  const heroHtml = renderHeroDealCard(heroDeal, ctaLabel)

  if (layoutStyle === 'magazine_list') {
    const restCards = deals.slice(1).map((d) => renderHeroDealCard(d, ctaLabel)).join('\n')
    return { heroHtml, gridHtml: `${heroHtml}\n${restCards}` }
  }

  const rest = deals.slice(1)
  const rows: string[] = []
  for (let i = 0; i < rest.length; i += 2) {
    const left = rest[i]
    const right = rest[i + 1]
    if (!right) {
      rows.push(renderHeroDealCard(left, ctaLabel))
    } else {
      rows.push(`
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-bottom:14px;">
          <tr>
            <td width="50%" valign="top" class="deal-col deal-col-left" style="padding-right:7px;">
              ${renderCompactGridDealCard(left, ctaLabel)}
            </td>
            <td width="50%" valign="top" class="deal-col deal-col-right" style="padding-left:7px;">
              ${renderCompactGridDealCard(right, ctaLabel)}
            </td>
          </tr>
        </table>`)
    }
  }

  return {
    heroHtml,
    gridHtml: `${heroHtml}\n${rows.join('\n')}`,
  }
}

export function getStarterCustomWeeklyHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{{HEADLINE}} | Producer Toy News</title>
  <style type="text/css">
    body, table, td, a { -webkit-text-size-adjust: 100%; -ms-text-size-adjust: 100%; }
    img { border: 0; height: auto; line-height: 100%; outline: none; text-decoration: none; }
    table { border-collapse: collapse !important; }
    @media only screen and (max-width: 600px) {
      .email-container { width: 100% !important; max-width: 100% !important; }
      .mobile-p-20 { padding: 20px 16px !important; }
      .deal-col { display: block !important; width: 100% !important; padding: 0 0 14px 0 !important; }
    }
  </style>
</head>
<body style="margin:0;padding:0;background-color:#050505;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;color:#ffffff;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#050505;width:100%;">
    <tr>
      <td align="center" style="padding:24px 12px 44px 12px;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" class="email-container" style="max-width:600px;background-color:#0f0f11;border:1px solid #222226;border-radius:16px;overflow:hidden;">
          ${renderProducerToyHeaderHtml('WEEKLY DEALS • {{WEEK_DATE}}', '{{BANNER_TEXT}}')}
          <tr>
            <td style="padding:28px 28px 16px 28px;" class="mobile-p-20">
              <div style="font-size:10px;font-weight:700;letter-spacing:0.14em;text-transform:uppercase;color:#71717a;margin-bottom:8px;">
                WEEKLY VST DEALS &amp; PLUGIN BOUTIQUE DROPS &bull; {{WEEK_DATE}}
              </div>
              <h1 style="margin:0 0 10px 0;font-size:24px;font-weight:800;line-height:1.25;color:#ffffff;">
                {{HEADLINE}}
              </h1>
              <p style="margin:0 0 22px 0;font-size:13.5px;line-height:1.65;color:#a1a1aa;">
                {{INTRO_TEXT}}
              </p>
              {{DEALS_HTML}}
            </td>
          </tr>
          ${renderProducerToyFooterHtml({
            unsubscribeUrl: '{{UNSUBSCRIBE_URL}}',
            replyTo: 'support@producertoy.com',
            footerNote: '{{FOOTER_NOTE}}',
          })}
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`
}

function applyTemplateTokens(str: string, tokens: Record<string, string>): string {
  let out = str
  for (const [k, v] of Object.entries(tokens)) {
    out = out.split(k).join(v)
  }
  return out
}

export function buildWeeklyNewsletterContent(params: {
  settings: NewsletterSettings
  deals: NewsletterDealItem[]
  unsubscribeUrl: string
  weekDateLabel?: string
}): { subject: string; html: string; text: string } {
  const weekDate = params.weekDateLabel || formatWeekDateLabel()
  const rawSubject = params.settings.weekly_subject_template || DEFAULT_WEEKLY_TEMPLATE_FIELDS.weekly_subject_template
  const subject = rawSubject.replace(/\{\{WEEK_DATE\}\}/g, weekDate)

  const previewText = (
    params.settings.weekly_preview_text || DEFAULT_WEEKLY_TEMPLATE_FIELDS.weekly_preview_text
  ).replace(/\{\{WEEK_DATE\}\}/g, weekDate)

  const bannerText = (
    params.settings.weekly_banner_text || DEFAULT_WEEKLY_TEMPLATE_FIELDS.weekly_banner_text
  ).replace(/\{\{WEEK_DATE\}\}/g, weekDate)

  const headline = (
    params.settings.weekly_headline || DEFAULT_WEEKLY_TEMPLATE_FIELDS.weekly_headline
  ).replace(/\{\{WEEK_DATE\}\}/g, weekDate)

  const introText = (
    params.settings.weekly_intro_text || DEFAULT_WEEKLY_TEMPLATE_FIELDS.weekly_intro_text
  ).replace(/\{\{WEEK_DATE\}\}/g, weekDate)

  const ctaLabel = params.settings.weekly_cta_label || DEFAULT_WEEKLY_TEMPLATE_FIELDS.weekly_cta_label
  const footerNote = params.settings.weekly_footer_note || DEFAULT_WEEKLY_TEMPLATE_FIELDS.weekly_footer_note

  const { heroHtml, gridHtml } = renderWeeklyDealsSectionHtml(params.deals, {
    layoutStyle: params.settings.weekly_layout_style,
    ctaLabel,
  })

  let html = ''
  if (params.settings.weekly_template_mode === 'custom_html' && params.settings.weekly_custom_html?.trim()) {
    let custom = applyTemplateTokens(params.settings.weekly_custom_html, {
      '{{WEEK_DATE}}': escapeHtml(weekDate),
      '{{SUBJECT}}': escapeHtml(subject),
      '{{PREVIEW_TEXT}}': escapeHtml(previewText),
      '{{BANNER_TEXT}}': escapeHtml(bannerText),
      '{{HEADLINE}}': escapeHtml(headline),
      '{{INTRO_TEXT}}': escapeHtml(introText),
      '{{CTA_LABEL}}': escapeHtml(ctaLabel),
      '{{FOOTER_NOTE}}': escapeHtml(footerNote),
      '{{SUPPORT_EMAIL}}': escapeHtml(params.settings.reply_to || 'support@producertoy.com'),
      '{{HERO_DEAL_HTML}}': heroHtml,
      '{{DEALS_HTML}}': gridHtml,
      '{{UNSUBSCRIBE_URL}}': params.unsubscribeUrl,
    })

    // Ensure RFC 8058 / CAN-SPAM unsubscribe link always exists if missing from custom markup
    if (!custom.includes(params.unsubscribeUrl)) {
      const unsubBar = `<div style="background:#0b0b0d;padding:16px;text-align:center;font-family:Arial,sans-serif;font-size:11px;color:#71717a;border-top:1px solid #202024;"><a href="${params.unsubscribeUrl}" style="color:#d4d4d8;text-decoration:underline;">Unsubscribe</a> &bull; <a href="mailto:${escapeHtml(params.settings.reply_to || 'support@producertoy.com')}" style="color:#a1a1aa;text-decoration:underline;">Support</a></div>`
      custom = custom.includes('</body>') ? custom.replace('</body>', `${unsubBar}</body>`) : `${custom}${unsubBar}`
    }
    html = custom
  } else {
    html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="X-UA-Compatible" content="IE=edge" />
  <title>${escapeHtml(subject)}</title>
  <!--[if mso]>
  <noscript>
    <xml>
      <o:OfficeDocumentSettings>
        <o:PixelsPerInch>96</o:PixelsPerInch>
      </o:OfficeDocumentSettings>
    </xml>
  </noscript>
  <![endif]-->
  <style type="text/css">
    body, table, td, a { -webkit-text-size-adjust: 100%; -ms-text-size-adjust: 100%; }
    table, td { mso-table-lspace: 0pt; mso-table-rspace: 0pt; }
    img { -ms-interpolation-mode: bicubic; border: 0; height: auto; line-height: 100%; outline: none; text-decoration: none; }
    table { border-collapse: collapse !important; }
    body { height: 100% !important; margin: 0 !important; padding: 0 !important; width: 100% !important; background-color: #050505; }
    @media only screen and (max-width: 600px) {
      .email-container { width: 100% !important; max-width: 100% !important; }
      .mobile-p-20 { padding: 20px 16px !important; }
      .deal-col { display: block !important; width: 100% !important; padding: 0 0 14px 0 !important; }
    }
  </style>
</head>
<body style="margin:0;padding:0;background-color:#050505;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;color:#ffffff;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:#050505;font-size:1px;">
    ${escapeHtml(previewText)}
    &#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;
  </div>

  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#050505;width:100%;">
    <tr>
      <td align="center" style="padding:24px 12px 44px 12px;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" class="email-container" style="max-width:600px;width:100%;background-color:#0f0f11;border:1px solid #222226;border-radius:16px;overflow:hidden;box-shadow:0 16px 48px rgba(0,0,0,0.75);">
          ${renderProducerToyHeaderHtml(`WEEKLY DEALS • ${weekDate}`, bannerText)}

          <tr>
            <td style="padding:28px 28px 18px 28px;" class="mobile-p-20">
              <div style="font-size:10px;font-weight:700;letter-spacing:0.14em;text-transform:uppercase;color:#71717a;margin-bottom:8px;">
                CURATED BY PRODUCER TOY NEWS &bull; ${escapeHtml(weekDate)}
              </div>
              <h1 style="margin:0 0 10px 0;font-size:24px;font-weight:800;line-height:1.25;letter-spacing:-0.02em;color:#ffffff;">
                ${escapeHtml(headline)}
              </h1>
              <p style="margin:0 0 22px 0;font-size:13.5px;line-height:1.65;color:#a1a1aa;">
                ${escapeHtml(introText)}
              </p>

              ${gridHtml}

              <!-- Ecosystem Action Strip -->
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-top:8px;background-color:#131317;border:1px solid #23232a;border-radius:12px;">
                <tr>
                  <td align="center" style="padding:18px 16px;">
                    <div style="font-size:12px;font-weight:700;color:#ffffff;margin-bottom:10px;">
                      Explore more free VSTs, deals &amp; Producer Toy plugins
                    </div>
                    <table role="presentation" cellspacing="0" cellpadding="0" border="0" align="center">
                      <tr>
                        <td align="center" style="padding:0 5px;">
                          <a href="https://news.producertoy.com" target="_blank" style="display:inline-block;padding:9px 18px;background-color:#ffffff;color:#0a0a0c;border-radius:8px;font-size:11px;font-weight:800;letter-spacing:0.06em;text-transform:uppercase;text-decoration:none;">
                            All Weekly Deals
                          </a>
                        </td>
                        <td align="center" style="padding:0 5px;">
                          <a href="https://producertoy.com" target="_blank" style="display:inline-block;padding:9px 18px;background-color:#1e1e24;border:1px solid #32323a;color:#ffffff;border-radius:8px;font-size:11px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;text-decoration:none;">
                            Visit Store
                          </a>
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          ${renderProducerToyFooterHtml({
            unsubscribeUrl: params.unsubscribeUrl,
            replyTo: params.settings.reply_to,
            footerNote,
          })}
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`
  }

  const dealsText =
    params.deals && params.deals.length > 0
      ? '\n\n--- WEEKLY DEALS ---\n' +
        params.deals
          .map(
            (d) =>
              `- ${d.title} (${d.discountLabel || d.badge}${d.dealPrice ? ` • ${d.dealPrice}` : ''})\n  ${ctaLabel}: ${getDealTargetUrl(d)}\n  Details: ${getDealNewsUrl(d)}`
          )
          .join('\n')
      : ''

  const text = `${headline} (${weekDate})\n\n${introText}${dealsText}\n\nStore: https://producertoy.com\nNews: https://news.producertoy.com\nSupport: ${params.settings.reply_to || 'support@producertoy.com'}\nUnsubscribe: ${params.unsubscribeUrl}`

  return { subject, html, text }
}

export function buildNewsletterEmailContent(params: {
  subject: string
  previewText?: string
  headline: string
  bodyText: string
  deals?: NewsletterDealItem[]
  unsubscribeUrl: string
  senderName?: string
  replyTo?: string
}): { html: string; text: string } {
  const safeHeadline = escapeHtml(params.headline || params.subject)
  const safePreview = escapeHtml(params.previewText || params.headline || params.subject)
  const bodyHtml = convertMarkdownBodyToHtml(params.bodyText || '')

  const dealsSection =
    params.deals && params.deals.length > 0
      ? `
        <div style="margin-top:20px;">
          <div style="font-size:10.5px;font-weight:800;text-transform:uppercase;letter-spacing:0.12em;color:#71717a;margin-bottom:12px;">
            Featured VST Deals &amp; Offers
          </div>
          ${renderWeeklyDealsSectionHtml(params.deals, { layoutStyle: 'hero_grid', ctaLabel: 'Get the Plugin' }).gridHtml}
        </div>`
      : ''

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(params.subject)}</title>
  <style type="text/css">
    body, table, td, a { -webkit-text-size-adjust: 100%; -ms-text-size-adjust: 100%; }
    img { border: 0; height: auto; line-height: 100%; outline: none; text-decoration: none; }
    table { border-collapse: collapse !important; }
    @media only screen and (max-width: 600px) {
      .email-container { width: 100% !important; max-width: 100% !important; }
      .mobile-p-20 { padding: 20px 16px !important; }
      .deal-col { display: block !important; width: 100% !important; padding: 0 0 14px 0 !important; }
    }
  </style>
</head>
<body style="margin:0;padding:0;background-color:#050505;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;color:#e4e4e7;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:#050505;font-size:1px;">${safePreview}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#050505;padding:24px 12px 44px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" class="email-container" style="max-width:600px;background-color:#0f0f11;border:1px solid #222226;border-radius:16px;overflow:hidden;" cellspacing="0" cellpadding="0">
          ${renderProducerToyHeaderHtml('DISPATCH')}
          <tr>
            <td style="padding:28px 28px 18px 28px;" class="mobile-p-20">
              <h1 style="margin:0 0 14px 0;font-size:22px;font-weight:800;line-height:1.3;color:#ffffff;">
                ${safeHeadline}
              </h1>
              ${bodyHtml}
              ${dealsSection}
            </td>
          </tr>
          ${renderProducerToyFooterHtml({
            unsubscribeUrl: params.unsubscribeUrl,
            replyTo: params.replyTo || 'support@producertoy.com',
          })}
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
              `- ${d.title} (${d.discountLabel || d.badge}${d.dealPrice ? ` • ${d.dealPrice}` : ''})\n  Get the Plugin: ${getDealTargetUrl(d)}\n  Story: ${getDealNewsUrl(d)}`
          )
          .join('\n')
      : ''

  const text = `${params.headline || params.subject}\n\n${params.bodyText || ''}${dealsText}\n\nVisit: https://producertoy.com\nSupport: ${params.replyTo || 'support@producertoy.com'}\nUnsubscribe: ${params.unsubscribeUrl}`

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
  renderEmail?: (unsubscribeUrl: string) => { html: string; text: string; subject?: string }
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
        const rendered: { html: string; text: string; subject?: string } = params.renderEmail
          ? params.renderEmail(unsubUrl)
          : buildNewsletterEmailContent({
              subject: params.subject,
              previewText: params.previewText,
              headline: params.headline,
              bodyText: params.bodyText,
              deals: params.deals,
              unsubscribeUrl: unsubUrl,
              senderName: params.fromName,
              replyTo: params.replyTo,
            })
        return sendSingleEmailViaSes({
          to: recipient,
          subject: rendered.subject || params.subject,
          html: rendered.html,
          text: rendered.text,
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
