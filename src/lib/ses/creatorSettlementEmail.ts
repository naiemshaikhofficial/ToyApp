import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2'

const TOP_LOGO = 'https://imagizer.imageshack.com/a/img923/2206/2pwK36.png'
const BOTTOM_LOGO = 'https://imagizer.imageshack.com/a/img922/171/nu2UgR.png'
const PAYOUT_ICON = 'https://img.icons8.com/ios-filled/100/ffffff/bank-building.png'
const SUPPORT_EMAIL = 'support@producertoy.com'

function esc(v: string): string {
  return String(v || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function getSesV2(): SESv2Client | null {
  const accessKeyId = process.env.AWS_ACCESS_KEY_ID?.trim()
  const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY?.trim()
  if (!accessKeyId || !secretAccessKey) return null
  const region = (process.env.AWS_SES_REGION || process.env.AWS_REGION || 'ap-south-1').trim()
  return new SESv2Client({ region, credentials: { accessKeyId, secretAccessKey } })
}

function wrapEmail(content: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <style>
    body, table, td, p, a { -webkit-text-size-adjust: 100%; -ms-text-size-adjust: 100%; }
    @media only screen and (max-width: 620px) {
      .pt-wrap { width: 100% !important; max-width: 100% !important; }
      .pt-pad { padding: 24px 16px !important; }
      .pt-h1 { font-size: 22px !important; }
      .pt-btn { display: block !important; width: 100% !important; box-sizing: border-box !important; text-align: center !important; }
    }
  </style>
</head>
<body style="margin:0; padding:0; background-color:#0b0b0b; font-family:-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif; color:#ffffff;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#0b0b0b;">
    <tr>
      <td align="center" class="pt-pad" style="padding:36px 20px;">
        <table role="presentation" class="pt-wrap" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:580px; margin:0 auto;">
          <tr>
            <td align="center" style="padding:0 0 28px 0;">
              <a href="https://producertoy.com" target="_blank" style="text-decoration:none;">
                <img src="${TOP_LOGO}" alt="Producer Toy" width="52" style="width:52px; height:auto; margin:0 auto;" />
              </a>
            </td>
          </tr>
          ${content}
          <tr>
            <td style="padding:32px 0 0 0; border-top:1px solid #1c1c1c;" align="center">
              <p style="margin:0 0 12px 0; font-size:12px; color:#777777;">
                Need help? <a href="mailto:${SUPPORT_EMAIL}" style="color:#a3a3a3; text-decoration:underline;">${SUPPORT_EMAIL}</a> &bull; <a href="https://creators.producertoy.com" style="color:#a3a3a3; text-decoration:underline;">Creator Portal</a>
              </p>
              <a href="https://producertoy.com" target="_blank" style="text-decoration:none;">
                <img src="${BOTTOM_LOGO}" alt="Producer Toy" width="84" style="width:84px; height:auto; margin:0 auto 10px auto;" />
              </a>
              <p style="margin:0; font-size:11px; color:#555555;">
                &copy; ${new Date().getFullYear()} Producer Toy &bull; <a href="https://producertoy.com" style="color:#666666; text-decoration:none;">producertoy.com</a>
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`
}

export async function sendRazorpayStyleSettlementEmail(params: {
  to: string
  brandName: string
  settlementId: string
  cycleLabel: string
  processedOn: string
  currency: 'INR' | 'USD'
  grossAmount: number
  platformFeePercent: number
  platformFeeAmount: number
  netSettledAmount: number
  utrOrRef: string
  accountLabel: string
}): Promise<{ success: boolean; messageId?: string; error?: string }> {
  try {
    const ses = getSesV2()
    if (!ses) return { success: false, error: 'AWS SES not configured' }
    const cleanTo = params.to.trim().toLowerCase()
    if (!cleanTo.includes('@')) return { success: false, error: 'Invalid recipient email' }

    const sym = params.currency === 'INR' ? '₹' : '$'
    const fmt = (n: number) => `${sym}${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    const creatorShare = 100 - params.platformFeePercent

    const html = wrapEmail(`
      <tr>
        <td align="center" style="padding:0 0 24px 0; text-align:center;">
          <img src="${PAYOUT_ICON}" alt="Settlement" width="44" height="44" style="width:44px; height:44px; margin:0 auto 16px auto;" />
          <p style="margin:0 0 8px 0; font-size:11px; font-weight:700; letter-spacing:1.4px; text-transform:uppercase; color:#a3a3a3;">SETTLEMENT REPORT</p>
          <h1 class="pt-h1" style="margin:0 0 12px 0; font-size:26px; font-weight:800; color:#ffffff;">
            Settlement of ${fmt(params.netSettledAmount)} processed
          </h1>
          <p style="margin:0 auto; max-width:480px; font-size:15px; line-height:1.6; color:#b3b3b3;">
            Settlement for <strong style="color:#ffffff;">${esc(params.brandName)}</strong> (${esc(params.cycleLabel)}) has been processed. It will be credited to your account within <strong style="color:#ffffff;">5 to 7 business days</strong>.
          </p>
        </td>
      </tr>
      <tr>
        <td style="padding:0 0 8px 0;">
          <p style="margin:0 0 10px 0; font-size:11px; font-weight:700; letter-spacing:1.2px; text-transform:uppercase; color:#888888;">SETTLEMENT DETAILS</p>
        </td>
      </tr>
      <tr>
        <td style="padding:10px 0 22px 0; border-top:1px solid #1c1c1c; border-bottom:1px solid #1c1c1c;">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
            <tr>
              <td style="font-size:13px; color:#888888; padding:6px 0;">Settlement ID</td>
              <td align="right" style="font-size:13px; font-weight:600; color:#ffffff; padding:6px 0;">${esc(params.settlementId)}</td>
            </tr>
            <tr>
              <td style="font-size:13px; color:#888888; padding:6px 0;">Cycle Period</td>
              <td align="right" style="font-size:13px; color:#ffffff; padding:6px 0;">${esc(params.cycleLabel)}</td>
            </tr>
            <tr>
              <td style="font-size:13px; color:#888888; padding:6px 0;">Processed On</td>
              <td align="right" style="font-size:13px; color:#ffffff; padding:6px 0;">${esc(params.processedOn)}</td>
            </tr>
            <tr>
              <td style="font-size:13px; color:#888888; padding:6px 0;">Amount Settled</td>
              <td align="right" style="font-size:14px; font-weight:800; color:#ffffff; padding:6px 0;">${fmt(params.netSettledAmount)}</td>
            </tr>
            <tr>
              <td style="font-size:13px; color:#888888; padding:6px 0;">UTR / Reference</td>
              <td align="right" style="font-size:13px; color:#ffffff; padding:6px 0;">${esc(params.utrOrRef)}</td>
            </tr>
            <tr>
              <td style="font-size:13px; color:#888888; padding:6px 0;">Account / Method</td>
              <td align="right" style="font-size:13px; color:#ffffff; padding:6px 0;">${esc(params.accountLabel)}</td>
            </tr>
          </table>
        </td>
      </tr>
      <tr>
        <td style="padding:22px 0 8px 0;">
          <p style="margin:0 0 10px 0; font-size:11px; font-weight:700; letter-spacing:1.2px; text-transform:uppercase; color:#888888;">BREAKUP FOR SETTLEMENT</p>
        </td>
      </tr>
      <tr>
        <td style="padding:10px 0 22px 0; border-top:1px solid #1c1c1c; border-bottom:1px solid #1c1c1c;">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
            <tr>
              <td style="font-size:11px; color:#666666; text-transform:uppercase; padding:4px 0 8px 0;">Component</td>
              <td align="center" style="font-size:11px; color:#666666; text-transform:uppercase; padding:4px 0 8px 0;">Type</td>
              <td align="right" style="font-size:11px; color:#666666; text-transform:uppercase; padding:4px 0 8px 0;">Amount</td>
            </tr>
            <tr>
              <td style="font-size:13px; color:#e5e5e5; padding:6px 0;">Gross Sales (${esc(params.cycleLabel)})</td>
              <td align="center" style="font-size:12px; color:#a3a3a3; padding:6px 0;">Credit</td>
              <td align="right" style="font-size:13px; color:#ffffff; padding:6px 0;">${fmt(params.grossAmount)}</td>
            </tr>
            <tr>
              <td style="font-size:13px; color:#e5e5e5; padding:6px 0;">Producer Toy Platform Fee (${params.platformFeePercent}%)</td>
              <td align="center" style="font-size:12px; color:#a3a3a3; padding:6px 0;">Deduction</td>
              <td align="right" style="font-size:13px; color:#a3a3a3; padding:6px 0;">&minus;${fmt(params.platformFeeAmount)}</td>
            </tr>
            <tr>
              <td style="font-size:14px; font-weight:800; color:#ffffff; padding:10px 0 4px 0; border-top:1px solid #1c1c1c;">Total Settled Amount (${creatorShare}%)</td>
              <td align="center" style="font-size:12px; color:#a3a3a3; padding:10px 0 4px 0; border-top:1px solid #1c1c1c;">Net Payout</td>
              <td align="right" style="font-size:16px; font-weight:800; color:#ffffff; padding:10px 0 4px 0; border-top:1px solid #1c1c1c;">${fmt(params.netSettledAmount)}</td>
            </tr>
          </table>
        </td>
      </tr>
      <tr>
        <td align="center" style="padding:26px 0 32px 0; text-align:center;">
          <a href="https://creators.producertoy.com/dashboard/payouts" target="_blank" class="pt-btn" style="display:inline-block; background-color:#ffffff; color:#0b0b0b; font-size:13px; font-weight:700; text-decoration:none; padding:13px 28px; border-radius:6px;">
            View Settlement on Dashboard &rarr;
          </a>
        </td>
      </tr>
    `)

    const res = await ses.send(
      new SendEmailCommand({
        FromEmailAddress: process.env.AWS_SES_PAYOUTS_FROM_EMAIL?.trim() || 'Producer Toy Payouts <payouts@producertoy.com>',
        ReplyToAddresses: [SUPPORT_EMAIL],
        Destination: { ToAddresses: [cleanTo] },
        Content: {
          Simple: {
            Subject: {
              Data: `Settlement Processed: ${fmt(params.netSettledAmount)} for ${params.brandName} (#${params.settlementId})`,
              Charset: 'UTF-8',
            },
            Body: { Html: { Data: html, Charset: 'UTF-8' } },
          },
        },
      })
    )
    return { success: true, messageId: res.MessageId }
  } catch (err: any) {
    console.warn('[TOYAPP_SETTLEMENT_EMAIL_ERROR]', err?.message || err)
    return { success: false, error: err?.message || 'Settlement email failed' }
  }
}

export async function sendBrandVerificationEmail(params: {
  to: string
  brandName: string
}): Promise<void> {
  try {
    const ses = getSesV2()
    if (!ses) return
    const cleanTo = params.to.trim().toLowerCase()
    if (!cleanTo.includes('@')) return

    await ses.send(
      new SendEmailCommand({
        FromEmailAddress: process.env.AWS_SES_CREATORS_FROM_EMAIL?.trim() || 'Producer Toy Creators <creators@producertoy.com>',
        ReplyToAddresses: [SUPPORT_EMAIL],
        Destination: { ToAddresses: [cleanTo] },
        Content: {
          Simple: {
            Subject: { Data: `Approved: ${params.brandName} is now verified on Producer Toy`, Charset: 'UTF-8' },
            Body: {
              Html: {
                Data: wrapEmail(`
                  <tr>
                    <td align="center" style="padding:0 0 24px 0; text-align:center;">
                      <p style="margin:0 0 8px 0; font-size:11px; font-weight:700; letter-spacing:1.4px; text-transform:uppercase; color:#a3a3a3;">BRAND VERIFIED</p>
                      <h1 class="pt-h1" style="margin:0 0 12px 0; font-size:26px; font-weight:800; color:#ffffff;">Welcome to Producer Toy, ${esc(params.brandName)}</h1>
                      <p style="margin:0 auto; max-width:460px; font-size:15px; line-height:1.6; color:#b3b3b3;">
                        Your brand verification is approved. You can now publish products on Producer Toy with automatic 70/30 revenue splits settled on our 15th-to-15th monthly payout cycle.
                      </p>
                    </td>
                  </tr>
                  <tr>
                    <td align="center" style="padding:0 0 28px 0; text-align:center;">
                      <a href="https://creators.producertoy.com/dashboard" target="_blank" class="pt-btn" style="display:inline-block; background-color:#ffffff; color:#0b0b0b; font-size:13px; font-weight:700; text-decoration:none; padding:13px 28px; border-radius:6px;">
                        Open Creator Portal &rarr;
                      </a>
                    </td>
                  </tr>
                `),
                Charset: 'UTF-8',
              },
            },
          },
        },
      })
    )
  } catch (err) {
    console.warn('[TOYAPP_BRAND_VERIFY_EMAIL]', err)
  }
}

export async function sendProductPublishedEmail(params: {
  to: string
  brandName: string
  productName: string
  productSlug: string
}): Promise<void> {
  try {
    const ses = getSesV2()
    if (!ses) return
    const cleanTo = params.to.trim().toLowerCase()
    if (!cleanTo.includes('@')) return

    await ses.send(
      new SendEmailCommand({
        FromEmailAddress: process.env.AWS_SES_CREATORS_FROM_EMAIL?.trim() || 'Producer Toy Creators <creators@producertoy.com>',
        ReplyToAddresses: [SUPPORT_EMAIL],
        Destination: { ToAddresses: [cleanTo] },
        Content: {
          Simple: {
            Subject: { Data: `Live on Store: ${params.productName} is now published`, Charset: 'UTF-8' },
            Body: {
              Html: {
                Data: wrapEmail(`
                  <tr>
                    <td align="center" style="padding:0 0 24px 0; text-align:center;">
                      <p style="margin:0 0 8px 0; font-size:11px; font-weight:700; letter-spacing:1.4px; text-transform:uppercase; color:#a3a3a3;">PRODUCT PUBLISHED</p>
                      <h1 class="pt-h1" style="margin:0 0 12px 0; font-size:26px; font-weight:800; color:#ffffff;">${esc(params.productName)}</h1>
                      <p style="margin:0 auto; max-width:460px; font-size:15px; line-height:1.6; color:#b3b3b3;">
                        Your release for <strong style="color:#ffffff;">${esc(params.brandName)}</strong> is now live on the Producer Toy store.
                      </p>
                    </td>
                  </tr>
                  <tr>
                    <td align="center" style="padding:0 0 28px 0; text-align:center;">
                      <a href="https://producertoy.com/product/${esc(params.productSlug)}" target="_blank" class="pt-btn" style="display:inline-block; background-color:#ffffff; color:#0b0b0b; font-size:13px; font-weight:700; text-decoration:none; padding:13px 28px; border-radius:6px;">
                        View on Store &rarr;
                      </a>
                    </td>
                  </tr>
                `),
                Charset: 'UTF-8',
              },
            },
          },
        },
      })
    )
  } catch (err) {
    console.warn('[TOYAPP_PRODUCT_LIVE_EMAIL]', err)
  }
}
