import { AdminHeader } from '@/components/layout/AdminHeader'
import { getNewsletterOverviewAction } from '@/actions/newsletterActions'
import { DEFAULT_WEEKLY_TEMPLATE_FIELDS } from '@/lib/cloudflare/newsletterD1'
import { NewsletterClient, type NewsletterTab } from './NewsletterClient'

export const revalidate = 0

const VALID_TABS = new Set<NewsletterTab>(['subscribers', 'compose', 'automation', 'setup'])

export default async function NewsletterPage({
  searchParams,
}: {
  searchParams?: Promise<{ tab?: string }>
}) {
  const resolvedParams = searchParams ? await searchParams : {}
  const rawTab = String(resolvedParams?.tab || 'subscribers').toLowerCase() as NewsletterTab
  const initialTab: NewsletterTab = VALID_TABS.has(rawTab) ? rawTab : 'subscribers'

  const res = await getNewsletterOverviewAction()

  return (
    <div className="flex-1 flex flex-col font-sans">
      <AdminHeader
        title="Newsletter Control Center"
        subtitle="Unified Cloudflare D1 Subscribers (Store, Blogs & News) • Manual & Automated AWS SES Blasts"
      />

      {!res.success && (
        <div className="mx-6 sm:mx-8 mt-6 p-4 rounded-xl bg-[#1a1a1a] border border-white/25 text-zinc-200 text-xs flex items-center justify-between gap-4">
          <span>{res.error || 'Authentication or session error loading newsletter panel.'}</span>
          <a
            href="/login"
            className="px-3 py-1.5 bg-white text-black font-bold rounded-lg shrink-0 hover:bg-zinc-200 transition-colors"
          >
            Sign In
          </a>
        </div>
      )}

      <main className="flex-1">
        <NewsletterClient
          initialData={
            res.data || {
              subscribers: [],
              stats: {
                total: 0,
                active: 0,
                unsubscribed: 0,
                bySite: { store: 0, blogs: 0, news: 0, admin: 0 },
              },
              settings: {
                weekly_deals_enabled: true,
                weekly_deals_day: 'friday',
                weekly_deals_hour_utc: 14,
                weekly_deals_last_sent_at: null,
                from_name: 'Producer Toy',
                from_email: 'newsletter@mail.producertoy.com',
                reply_to: 'support@producertoy.com',
                ...DEFAULT_WEEKLY_TEMPLATE_FIELDS,
              },
              sesEnv: {
                configured: false,
                region: 'us-east-1',
                fromEmail: 'newsletter@producertoy.com',
                replyTo: 'support@producertoy.com',
                missingVars: ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_SES_FROM_EMAIL'],
                hasCloudflareD1: false,
                missingCloudflareVars: ['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_D1_DATABASE_ID', 'CLOUDFLARE_STORAGE_TOKEN'],
              },
              d1Error: res.error || null,
              staffEmail: 'admin@producertoy.com',
            }
          }
          initialTab={initialTab}
        />
      </main>
    </div>
  )
}
