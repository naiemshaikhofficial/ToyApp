import { NextResponse } from 'next/server'
import { requireAuthenticatedStaff } from '@/lib/auth'
import { getAllSubscribersDedupedD1, getD1NewsletterConfig } from '@/lib/cloudflare/newsletterD1'

export const dynamic = 'force-dynamic'

function csvEscape(val: string | null | undefined): string {
  const s = String(val ?? '')
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`
  }
  return s
}

export async function GET() {
  try {
    await requireAuthenticatedStaff('newsletter')
    const cfg = getD1NewsletterConfig()
    if (!cfg) {
      return NextResponse.json({ error: 'Cloudflare D1 not configured' }, { status: 500 })
    }

    const subscribers = await getAllSubscribersDedupedD1(cfg)
    const header = ['email', 'site', 'source', 'status', 'created_at', 'unsubscribed_at'].join(',')
    const rows = subscribers.map((s) =>
      [s.email, s.site, s.source, s.status, s.created_at, s.unsubscribed_at || '']
        .map(csvEscape)
        .join(',')
    )

    const csv = [header, ...rows].join('\n')
    const stamp = new Date().toISOString().split('T')[0]

    return new NextResponse(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="producertoy-newsletter-subscribers-${stamp}.csv"`,
        'Cache-Control': 'no-store',
      },
    })
  } catch (err: any) {
    const msg = err?.message || 'Unauthorized'
    const status = msg.startsWith('Unauthorized') ? 401 : msg.startsWith('Forbidden') ? 403 : 500
    return NextResponse.json({ error: msg }, { status })
  }
}
