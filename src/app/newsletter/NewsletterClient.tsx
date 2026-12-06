'use client'

import React, { useState, useMemo, useEffect, useTransition } from 'react'
import {
  Mail,
  Users,
  Send,
  Sparkles,
  ShieldCheck,
  Search,
  Download,
  Plus,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Eye,
  Clock,
  Globe,
  Check,
  X,
  Copy,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react'
import {
  addNewsletterSubscriberAction,
  deleteNewsletterSubscriberAction,
  generateWeeklyDealsDraftAction,
  getNewsletterOverviewAction,
  previewWeeklyNewsletterTemplateAction,
  resetWeeklyNewsletterTemplateAction,
  runWeeklyDealsNowAction,
  saveNewsletterSettingsAction,
  sendNewsletterCampaignAction,
  sendTestNewsletterAction,
  sendWeeklyTemplateTestAction,
  testAwsSesAction,
  updateNewsletterSubscriberStatusAction,
  type NewsletterDashboardPayload,
} from '@/actions/newsletterActions'
import {
  DEFAULT_WEEKLY_TEMPLATE_FIELDS,
  type NewsletterSite,
  type NewsletterSubscriber,
  type WeeklyLayoutStyle,
  type WeeklyTemplateMode,
} from '@/lib/cloudflare/newsletterD1'
import type { AwsSesDiagnostic } from '@/lib/ses/awsSesClient'

export type NewsletterTab = 'subscribers' | 'compose' | 'automation' | 'setup'

interface NewsletterClientProps {
  initialData: NewsletterDashboardPayload
  initialTab?: NewsletterTab
}

const SITE_LABELS: Record<NewsletterSite, { label: string; domain: string }> = {
  store: { label: 'Store', domain: 'producertoy.com' },
  blogs: { label: 'Blogs', domain: 'blog.producertoy.com' },
  news: { label: 'News', domain: 'news.producertoy.com' },
  admin: { label: 'Admin', domain: 'toyapp' },
}

export function NewsletterClient({ initialData, initialTab = 'subscribers' }: NewsletterClientProps) {
  const [data, setData] = useState<NewsletterDashboardPayload>(initialData)
  const [activeTab, setActiveTab] = useState<NewsletterTab>(initialTab)
  const [isPending, startTransition] = useTransition()
  const [notice, setNotice] = useState<{ text: string; type: 'success' | 'error' } | null>(null)

  // Subscriber Filters & Add Form
  const [searchQuery, setSearchQuery] = useState('')
  const [siteFilter, setSiteFilter] = useState<'all' | NewsletterSite>('all')
  const [statusFilter, setStatusFilter] = useState<'all' | 'subscribed' | 'unsubscribed'>('all')
  const [currentPage, setCurrentPage] = useState(1)
  const [pageSize, setPageSize] = useState(15)
  const [newEmail, setNewEmail] = useState('')
  const [addingEmail, setAddingEmail] = useState(false)

  // Composer State
  const [subject, setSubject] = useState('')
  const [previewText, setPreviewText] = useState('')
  const [headline, setHeadline] = useState('')
  const [bodyText, setBodyText] = useState('')
  const [targetSite, setTargetSite] = useState<'all' | NewsletterSite>('all')
  const [includeDeals, setIncludeDeals] = useState(false)
  const [showPreview, setShowPreview] = useState(true)
  const [testEmail, setTestEmail] = useState(initialData.staffEmail || '')
  const [confirmBroadcast, setConfirmBroadcast] = useState(false)
  const [composerBusy, setComposerBusy] = useState<'draft' | 'test' | 'send' | null>(null)

  // Automation / Permanent Weekly Template State
  const [weeklyEnabled, setWeeklyEnabled] = useState(initialData.settings.weekly_deals_enabled)
  const [weeklyDay, setWeeklyDay] = useState(initialData.settings.weekly_deals_day)
  const [weeklyHourUtc, setWeeklyHourUtc] = useState(initialData.settings.weekly_deals_hour_utc)
  const [fromName, setFromName] = useState(initialData.settings.from_name)
  const [fromEmail, setFromEmail] = useState(initialData.settings.from_email)
  const [replyTo, setReplyTo] = useState(initialData.settings.reply_to)
  const [weeklyTemplateMode, setWeeklyTemplateMode] = useState<WeeklyTemplateMode>(
    initialData.settings.weekly_template_mode || 'default_builder'
  )
  const [weeklyLayoutStyle, setWeeklyLayoutStyle] = useState<WeeklyLayoutStyle>(
    initialData.settings.weekly_layout_style || 'hero_grid'
  )
  const [weeklySubjectTemplate, setWeeklySubjectTemplate] = useState(
    initialData.settings.weekly_subject_template || DEFAULT_WEEKLY_TEMPLATE_FIELDS.weekly_subject_template
  )
  const [weeklyPreviewText, setWeeklyPreviewText] = useState(
    initialData.settings.weekly_preview_text || DEFAULT_WEEKLY_TEMPLATE_FIELDS.weekly_preview_text
  )
  const [weeklyBannerText, setWeeklyBannerText] = useState(
    initialData.settings.weekly_banner_text || DEFAULT_WEEKLY_TEMPLATE_FIELDS.weekly_banner_text
  )
  const [weeklyHeadline, setWeeklyHeadline] = useState(
    initialData.settings.weekly_headline || DEFAULT_WEEKLY_TEMPLATE_FIELDS.weekly_headline
  )
  const [weeklyIntroText, setWeeklyIntroText] = useState(
    initialData.settings.weekly_intro_text || DEFAULT_WEEKLY_TEMPLATE_FIELDS.weekly_intro_text
  )
  const [weeklyCtaLabel, setWeeklyCtaLabel] = useState(
    initialData.settings.weekly_cta_label || DEFAULT_WEEKLY_TEMPLATE_FIELDS.weekly_cta_label
  )
  const [weeklyMaxDeals, setWeeklyMaxDeals] = useState(
    initialData.settings.weekly_max_deals || DEFAULT_WEEKLY_TEMPLATE_FIELDS.weekly_max_deals
  )
  const [weeklyFooterNote, setWeeklyFooterNote] = useState(
    initialData.settings.weekly_footer_note || DEFAULT_WEEKLY_TEMPLATE_FIELDS.weekly_footer_note
  )
  const [weeklyCustomHtml, setWeeklyCustomHtml] = useState(initialData.settings.weekly_custom_html || '')
  const [weeklyStarterHtml, setWeeklyStarterHtml] = useState('')
  const [weeklyPreviewHtml, setWeeklyPreviewHtml] = useState('')
  const [weeklyPreviewSubject, setWeeklyPreviewSubject] = useState('')
  const [weeklyPreviewDealsCount, setWeeklyPreviewDealsCount] = useState(0)
  const [weeklyPreviewDevice, setWeeklyPreviewDevice] = useState<'desktop' | 'mobile'>('desktop')
  const [loadingWeeklyPreview, setLoadingWeeklyPreview] = useState(false)
  const [testingWeeklyEmail, setTestingWeeklyEmail] = useState(false)
  const [weeklyTestRecipient, setWeeklyTestRecipient] = useState(initialData.staffEmail || '')
  const [confirmSendWeeklyAll, setConfirmSendWeeklyAll] = useState(false)
  const [savingSettings, setSavingSettings] = useState(false)
  const [runningWeeklyNow, setRunningWeeklyNow] = useState(false)

  // AWS SES Live Diagnostic State
  const [sesDiag, setSesDiag] = useState<AwsSesDiagnostic | null>(null)
  const [testingSes, setTestingSes] = useState(false)
  const [copiedKey, setCopiedKey] = useState<string | null>(null)

  useEffect(() => {
    setActiveTab(initialTab)
  }, [initialTab])

  const showToast = (text: string, type: 'success' | 'error') => {
    setNotice({ text, type })
    setTimeout(() => {
      setNotice((prev) => (prev?.text === text ? null : prev))
    }, 6000)
  }

  const applySettingsState = (s: NewsletterDashboardPayload['settings']) => {
    setWeeklyEnabled(s.weekly_deals_enabled)
    setWeeklyDay(s.weekly_deals_day)
    setWeeklyHourUtc(s.weekly_deals_hour_utc)
    setFromName(s.from_name)
    setFromEmail(s.from_email)
    setReplyTo(s.reply_to)
    setWeeklyTemplateMode(s.weekly_template_mode || 'default_builder')
    setWeeklyLayoutStyle(s.weekly_layout_style || 'hero_grid')
    setWeeklySubjectTemplate(s.weekly_subject_template || DEFAULT_WEEKLY_TEMPLATE_FIELDS.weekly_subject_template)
    setWeeklyPreviewText(s.weekly_preview_text || DEFAULT_WEEKLY_TEMPLATE_FIELDS.weekly_preview_text)
    setWeeklyBannerText(s.weekly_banner_text || DEFAULT_WEEKLY_TEMPLATE_FIELDS.weekly_banner_text)
    setWeeklyHeadline(s.weekly_headline || DEFAULT_WEEKLY_TEMPLATE_FIELDS.weekly_headline)
    setWeeklyIntroText(s.weekly_intro_text || DEFAULT_WEEKLY_TEMPLATE_FIELDS.weekly_intro_text)
    setWeeklyCtaLabel(s.weekly_cta_label || DEFAULT_WEEKLY_TEMPLATE_FIELDS.weekly_cta_label)
    setWeeklyMaxDeals(s.weekly_max_deals || DEFAULT_WEEKLY_TEMPLATE_FIELDS.weekly_max_deals)
    setWeeklyFooterNote(s.weekly_footer_note || DEFAULT_WEEKLY_TEMPLATE_FIELDS.weekly_footer_note)
    setWeeklyCustomHtml(s.weekly_custom_html || '')
  }

  const refreshData = () => {
    startTransition(async () => {
      const res = await getNewsletterOverviewAction()
      if (res.success && res.data) {
        setData(res.data)
        applySettingsState(res.data.settings)
      } else if (res.error) {
        showToast(res.error, 'error')
      }
    })
  }

  const getWeeklyTemplateDraftPayload = () => ({
    weekly_deals_enabled: weeklyEnabled,
    weekly_deals_day: weeklyDay,
    weekly_deals_hour_utc: weeklyHourUtc,
    from_name: fromName,
    from_email: fromEmail,
    reply_to: replyTo,
    weekly_template_mode: weeklyTemplateMode,
    weekly_layout_style: weeklyLayoutStyle,
    weekly_subject_template: weeklySubjectTemplate,
    weekly_preview_text: weeklyPreviewText,
    weekly_banner_text: weeklyBannerText,
    weekly_headline: weeklyHeadline,
    weekly_intro_text: weeklyIntroText,
    weekly_cta_label: weeklyCtaLabel,
    weekly_max_deals: weeklyMaxDeals,
    weekly_footer_note: weeklyFooterNote,
    weekly_custom_html: weeklyCustomHtml,
  })

  const refreshWeeklyPreview = async () => {
    setLoadingWeeklyPreview(true)
    const res = await previewWeeklyNewsletterTemplateAction(getWeeklyTemplateDraftPayload())
    setLoadingWeeklyPreview(false)
    if (res.success && res.html) {
      setWeeklyPreviewHtml(res.html)
      setWeeklyPreviewSubject(res.subject || '')
      setWeeklyPreviewDealsCount(res.dealsCount || 0)
      if (res.starterHtml) setWeeklyStarterHtml(res.starterHtml)
    }
  }

  useEffect(() => {
    if (activeTab !== 'automation') return
    const timer = setTimeout(() => {
      void refreshWeeklyPreview()
    }, 350)
    return () => clearTimeout(timer)
  }, [
    activeTab,
    weeklyTemplateMode,
    weeklyLayoutStyle,
    weeklySubjectTemplate,
    weeklyPreviewText,
    weeklyBannerText,
    weeklyHeadline,
    weeklyIntroText,
    weeklyCtaLabel,
    weeklyMaxDeals,
    weeklyFooterNote,
    weeklyCustomHtml,
    replyTo,
  ])

  const filteredSubscribers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return data.subscribers.filter((sub: NewsletterSubscriber) => {
      if (siteFilter !== 'all' && sub.site !== siteFilter) return false
      if (statusFilter !== 'all' && sub.status !== statusFilter) return false
      if (q && !sub.email.includes(q) && !sub.source.toLowerCase().includes(q)) return false
      return true
    })
  }, [data.subscribers, searchQuery, siteFilter, statusFilter])

  const totalPages = Math.max(1, Math.ceil(filteredSubscribers.length / pageSize))
  const safePage = Math.min(currentPage, totalPages)
  const pagedSubscribers = useMemo(() => {
    const start = (safePage - 1) * pageSize
    return filteredSubscribers.slice(start, start + pageSize)
  }, [filteredSubscribers, safePage, pageSize])

  useEffect(() => {
    setCurrentPage(1)
  }, [searchQuery, siteFilter, statusFilter, pageSize])

  const recipientTargetCount = useMemo(() => {
    return data.subscribers.filter(
      (s) => s.status === 'subscribed' && (targetSite === 'all' || s.site === targetSite)
    ).length
  }, [data.subscribers, targetSite])

  const handleAddSubscriber = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newEmail.trim() || addingEmail) return
    setAddingEmail(true)
    const res = await addNewsletterSubscriberAction({
      email: newEmail.trim(),
      site: 'admin',
      source: 'toyapp_manual',
    })
    setAddingEmail(false)
    if (res.success) {
      showToast(res.message || 'Subscriber saved.', 'success')
      setNewEmail('')
      refreshData()
    } else {
      showToast(res.error || 'Could not add subscriber.', 'error')
    }
  }

  const handleToggleSubStatus = async (sub: NewsletterSubscriber) => {
    const nextStatus = sub.status === 'subscribed' ? 'unsubscribed' : 'subscribed'
    const res = await updateNewsletterSubscriberStatusAction(sub.email, nextStatus)
    if (res.success) {
      showToast(`${sub.email} marked as ${nextStatus}.`, 'success')
      refreshData()
    } else {
      showToast(res.error || 'Failed to update subscriber.', 'error')
    }
  }

  const handleDeleteSub = async (email: string) => {
    const res = await deleteNewsletterSubscriberAction(email)
    if (res.success) {
      showToast(`Removed ${email} from Cloudflare D1.`, 'success')
      refreshData()
    } else {
      showToast(res.error || 'Failed to delete subscriber.', 'error')
    }
  }

  const handleLoadWeeklyDraft = async () => {
    setComposerBusy('draft')
    const res = await generateWeeklyDealsDraftAction()
    setComposerBusy(null)
    if (res.success && res.draft) {
      setSubject(res.draft.subject)
      setPreviewText(res.draft.previewText)
      setHeadline(res.draft.headline)
      setBodyText(res.draft.bodyText)
      setIncludeDeals(true)
      showToast('Loaded top Weekly Deals draft from Producer Toy News DB.', 'success')
    } else {
      showToast(res.error || 'Could not generate weekly deals draft.', 'error')
    }
  }

  const handleSendTest = async () => {
    if (!subject.trim() || !headline.trim() || !bodyText.trim()) {
      showToast('Please enter Subject, Headline, and Message Body before testing.', 'error')
      return
    }
    setComposerBusy('test')
    const res = await sendTestNewsletterAction({
      testEmail,
      subject,
      previewText,
      headline,
      bodyText,
      includeDeals,
    })
    setComposerBusy(null)
    if (res.success) {
      showToast(res.message || 'Test email sent!', 'success')
    } else {
      showToast(res.error || 'Test email failed.', 'error')
    }
  }

  const handleSendBroadcast = async () => {
    if (!subject.trim() || !headline.trim() || !bodyText.trim()) {
      showToast('Subject, Headline, and Message Body are required.', 'error')
      return
    }
    if (!confirmBroadcast) {
      setConfirmBroadcast(true)
      return
    }
    setComposerBusy('send')
    const res = await sendNewsletterCampaignAction({
      subject,
      previewText,
      headline,
      bodyText,
      targetSite,
      includeDeals,
      campaignType: 'manual',
    })
    setComposerBusy(null)
    setConfirmBroadcast(false)
    if (res.success) {
      showToast(res.message || 'Broadcast sent!', 'success')
      refreshData()
    } else {
      showToast(res.error || 'Broadcast failed.', 'error')
    }
  }

  const handleToggleAutomationQuick = async () => {
    const nextVal = !weeklyEnabled
    setWeeklyEnabled(nextVal)
    setSavingSettings(true)
    const res = await saveNewsletterSettingsAction({ weekly_deals_enabled: nextVal })
    setSavingSettings(false)
    if (res.success) {
      showToast(
        `Automated Weekly Deals Newsletter turned ${nextVal ? 'ON' : 'OFF'}.`,
        'success'
      )
      refreshData()
    } else {
      setWeeklyEnabled(!nextVal)
      showToast(res.error || 'Failed to save toggle.', 'error')
    }
  }

  const handleSaveAutomationSettings = async (e: React.FormEvent) => {
    e.preventDefault()
    setSavingSettings(true)
    const res = await saveNewsletterSettingsAction(getWeeklyTemplateDraftPayload())
    setSavingSettings(false)
    if (res.success) {
      showToast('Weekly template & schedule saved permanently in Cloudflare D1.', 'success')
      refreshData()
      void refreshWeeklyPreview()
    } else {
      showToast(res.error || 'Failed to save settings.', 'error')
    }
  }

  const handleResetWeeklyTemplate = async () => {
    setSavingSettings(true)
    const res = await resetWeeklyNewsletterTemplateAction()
    setSavingSettings(false)
    if (res.success && res.settings) {
      applySettingsState(res.settings)
      showToast('Restored permanent Producer Toy Official Weekly Template.', 'success')
      void refreshWeeklyPreview()
    } else {
      showToast(res.error || 'Could not reset template.', 'error')
    }
  }

  const handleLoadStarterHtml = async () => {
    if (weeklyStarterHtml) {
      setWeeklyCustomHtml(weeklyStarterHtml)
      setWeeklyTemplateMode('custom_html')
      showToast('Loaded Producer Toy Official Weekly HTML into Custom Editor.', 'success')
      return
    }
    setLoadingWeeklyPreview(true)
    const res = await previewWeeklyNewsletterTemplateAction(getWeeklyTemplateDraftPayload())
    setLoadingWeeklyPreview(false)
    if (res.success && res.starterHtml) {
      setWeeklyStarterHtml(res.starterHtml)
      setWeeklyCustomHtml(res.starterHtml)
      setWeeklyTemplateMode('custom_html')
      showToast('Loaded Producer Toy Official Weekly HTML into Custom Editor.', 'success')
    }
  }

  const handleSendWeeklyTestEmail = async () => {
    if (!weeklyTestRecipient.trim()) {
      showToast('Enter a valid email address for Weekly Test Preview.', 'error')
      return
    }
    setTestingWeeklyEmail(true)
    const res = await sendWeeklyTemplateTestAction({
      testEmail: weeklyTestRecipient,
      templateOverrides: getWeeklyTemplateDraftPayload(),
    })
    setTestingWeeklyEmail(false)
    if (res.success) {
      showToast(res.message || 'Weekly test email sent!', 'success')
    } else {
      showToast(res.error || 'Weekly test email failed.', 'error')
    }
  }

  const handleRunWeeklyNow = async () => {
    if (!confirmSendWeeklyAll) {
      setConfirmSendWeeklyAll(true)
      return
    }
    setConfirmSendWeeklyAll(false)
    setRunningWeeklyNow(true)
    const res = await runWeeklyDealsNowAction(true)
    setRunningWeeklyNow(false)
    if (res.success) {
      showToast(res.message || 'Weekly deals digest dispatched via AWS SES!', 'success')
      refreshData()
    } else {
      showToast(res.error || 'Unable to send weekly digest.', 'error')
    }
  }

  const handleTestSesConnection = async () => {
    setTestingSes(true)
    const res = await testAwsSesAction()
    setTestingSes(false)
    if (res.diagnostic) {
      setSesDiag(res.diagnostic)
    }
    if (res.success) {
      showToast('Connected cleanly to AWS SES v2 API.', 'success')
    } else {
      showToast(res.diagnostic?.error || 'AWS SES connection test failed.', 'error')
    }
  }

  const copyText = (key: string, val: string) => {
    navigator.clipboard?.writeText(val)
    setCopiedKey(key)
    setTimeout(() => setCopiedKey(null), 2000)
  }

  return (
    <div className="p-6 sm:p-8 max-w-7xl mx-auto space-y-6 font-sans">
      {/* Toast Notification */}
      {notice && (
        <div
          className={`p-3.5 rounded-xl border text-xs flex items-center justify-between gap-3 ${
            notice.type === 'success'
              ? 'bg-[#181818] border-white/25 text-white'
              : 'bg-[#1a1a1a] border-[#383838] text-zinc-200'
          }`}
        >
          <div className="flex items-center gap-2">
            {notice.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-white shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-zinc-300 shrink-0" />
            )}
            <span>{notice.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-zinc-400 hover:text-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Cloudflare D1 Env Notice if Missing in Local/Deployment */}
      {data.d1Error && (
        <div className="p-4 rounded-xl bg-[#181818] border border-[#383838] text-zinc-200 text-xs flex items-start gap-3">
          <AlertTriangle className="w-4 h-4 text-zinc-300 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-bold text-white">Cloudflare D1 Configuration Needed in ToyApp</p>
            <p className="text-zinc-400">{data.d1Error}</p>
          </div>
        </div>
      )}

      {/* 1. KPI Stats Strip (ToyApp Monochrome Grid) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="epic-card p-5 space-y-2 flex flex-col justify-between">
          <div className="flex items-center justify-between text-zinc-400">
            <span className="text-xs font-mono uppercase font-semibold">Unique Subscribers</span>
            <Users className="w-4 h-4 text-white" />
          </div>
          <div>
            <div className="text-2xl font-black tracking-tight text-white font-mono">
              {data.stats.total}
            </div>
            <div className="flex items-center gap-2 mt-1 text-[11px] font-mono text-zinc-400">
              <span className="text-white">{data.stats.active} active</span>
              <span>•</span>
              <span>{data.stats.unsubscribed} unsubscribed</span>
            </div>
          </div>
          <div className="pt-2 border-t border-[#262626] text-[10px] text-zinc-500 font-mono">
            Cloudflare D1 Primary-Key Deduplicated
          </div>
        </div>

        <div className="epic-card p-5 space-y-2 flex flex-col justify-between">
          <div className="flex items-center justify-between text-zinc-400">
            <span className="text-xs font-mono uppercase font-semibold">Source Websites</span>
            <Globe className="w-4 h-4 text-white" />
          </div>
          <div className="grid grid-cols-3 gap-2 pt-1">
            <div className="bg-[#161616] border border-[#2a2a2a] rounded-md px-2 py-1.5 text-center">
              <div className="text-sm font-bold text-white font-mono">{data.stats.bySite.store}</div>
              <div className="text-[10px] text-zinc-400">Store</div>
            </div>
            <div className="bg-[#161616] border border-[#2a2a2a] rounded-md px-2 py-1.5 text-center">
              <div className="text-sm font-bold text-white font-mono">{data.stats.bySite.blogs}</div>
              <div className="text-[10px] text-zinc-400">Blogs</div>
            </div>
            <div className="bg-[#161616] border border-[#2a2a2a] rounded-md px-2 py-1.5 text-center">
              <div className="text-sm font-bold text-white font-mono">{data.stats.bySite.news}</div>
              <div className="text-[10px] text-zinc-400">News</div>
            </div>
          </div>
          <div className="pt-2 border-t border-[#262626] text-[10px] text-zinc-500 font-mono">
            All 3 domains synced to Cloudflare D1
          </div>
        </div>

        <div className="epic-card p-5 space-y-2 flex flex-col justify-between">
          <div className="flex items-center justify-between text-zinc-400">
            <span className="text-xs font-mono uppercase font-semibold">Weekly Deals Auto</span>
            <Sparkles className="w-4 h-4 text-white" />
          </div>
          <div className="flex items-center justify-between">
            <span
              className={`px-2.5 py-1 rounded-md text-xs font-mono font-bold uppercase ${
                weeklyEnabled
                  ? 'bg-white text-black'
                  : 'bg-[#161616] text-zinc-400 border border-[#2e2e2e]'
              }`}
            >
              {weeklyEnabled ? 'AUTO: ON' : 'AUTO: OFF'}
            </span>
            <button
              type="button"
              onClick={handleToggleAutomationQuick}
              disabled={savingSettings || !data.sesEnv.hasCloudflareD1}
              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                weeklyEnabled ? 'bg-white' : 'bg-[#2c2c2c]'
              }`}
              role="switch"
              aria-checked={weeklyEnabled}
              title="Toggle Automated Weekly Deals Newsletter"
            >
              <span
                className={`pointer-events-none inline-block h-5 w-5 rounded-full transition ${
                  weeklyEnabled ? 'translate-x-5 bg-black' : 'translate-x-0 bg-zinc-400'
                }`}
              />
            </button>
          </div>
          <div className="pt-2 border-t border-[#262626] text-[10px] text-zinc-500 font-mono">
            {data.settings.weekly_deals_last_sent_at
              ? `Last auto send: ${new Date(data.settings.weekly_deals_last_sent_at).toLocaleDateString()}`
              : 'Scheduled digest toggleable ON / OFF'}
          </div>
        </div>

        <div className="epic-card p-5 space-y-2 flex flex-col justify-between">
          <div className="flex items-center justify-between text-zinc-400">
            <span className="text-xs font-mono uppercase font-semibold">AWS SES Engine</span>
            <ShieldCheck className="w-4 h-4 text-white" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span
                className={`w-2 h-2 rounded-full ${
                  data.sesEnv.configured ? 'bg-white' : 'bg-zinc-500'
                }`}
              />
              <span className="text-sm font-bold text-white">
                {data.sesEnv.configured ? 'Credentials Present' : 'Setup Needed'}
              </span>
            </div>
            <div className="text-[11px] font-mono text-zinc-400 mt-1 truncate">
              {data.sesEnv.region} • {data.sesEnv.fromEmail}
            </div>
          </div>
          <div className="pt-2 border-t border-[#262626] flex items-center justify-between text-[10px] text-zinc-400 font-mono">
            <span className="truncate mr-2">Reply-To: {data.sesEnv.replyTo}</span>
            <button
              type="button"
              onClick={() => setActiveTab('setup')}
              className="text-white hover:underline cursor-pointer"
            >
              Setup →
            </button>
          </div>
        </div>
      </div>

      {/* 2. Sub-Navigation Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#242424] pb-3">
        <div className="flex flex-wrap items-center gap-1.5 bg-[#161616] p-1 rounded-lg border border-[#262626]">
          {(
            [
              { id: 'subscribers', label: 'Subscribers', icon: Users },
              { id: 'compose', label: 'Send Broadcast', icon: Send },
              { id: 'automation', label: 'Weekly Automation', icon: Sparkles },
              { id: 'setup', label: 'AWS SES Setup', icon: ShieldCheck },
            ] as const
          ).map((t) => {
            const Icon = t.icon
            const active = activeTab === t.id
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  active
                    ? 'bg-white text-black'
                    : 'text-zinc-400 hover:text-white hover:bg-[#202020]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{t.label}</span>
              </button>
            )
          })}
        </div>

        <button
          type="button"
          onClick={refreshData}
          disabled={isPending}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#181818] hover:bg-[#222222] border border-[#2a2a2a] text-xs font-medium text-zinc-300 hover:text-white cursor-pointer transition-colors"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isPending ? 'animate-spin' : ''}`} />
          <span>Sync Cloudflare D1</span>
        </button>
      </div>

      {/* ================= TAB 1: SUBSCRIBERS ================= */}
      {activeTab === 'subscribers' && (
        <div className="space-y-4">
          <div className="epic-card p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 flex-1">
              <div className="relative flex-1 min-w-[200px] max-w-sm">
                <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search email or source..."
                  className="w-full bg-[#141414] border border-[#2a2a2a] rounded-lg pl-9 pr-3 py-2 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-zinc-500"
                />
              </div>

              <select
                value={siteFilter}
                onChange={(e) => setSiteFilter(e.target.value as any)}
                className="bg-[#141414] border border-[#2a2a2a] rounded-lg px-3 py-2 text-xs text-white focus:outline-none"
              >
                <option value="all">All Websites ({data.stats.total})</option>
                <option value="store">producertoy.com ({data.stats.bySite.store})</option>
                <option value="blogs">blog.producertoy.com ({data.stats.bySite.blogs})</option>
                <option value="news">news.producertoy.com ({data.stats.bySite.news})</option>
                <option value="admin">Admin Added ({data.stats.bySite.admin})</option>
              </select>

              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as any)}
                className="bg-[#141414] border border-[#2a2a2a] rounded-lg px-3 py-2 text-xs text-white focus:outline-none"
              >
                <option value="all">All Statuses</option>
                <option value="subscribed">Subscribed ({data.stats.active})</option>
                <option value="unsubscribed">Unsubscribed ({data.stats.unsubscribed})</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <form onSubmit={handleAddSubscriber} className="flex items-center gap-1.5">
                <input
                  type="email"
                  required
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  placeholder="Add subscriber email..."
                  className="bg-[#141414] border border-[#2a2a2a] rounded-lg px-3 py-2 text-xs text-white placeholder-zinc-500 w-48 focus:outline-none focus:border-zinc-500"
                />
                <button
                  type="submit"
                  disabled={addingEmail || !data.sesEnv.hasCloudflareD1}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-white text-black hover:bg-zinc-200 text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add</span>
                </button>
              </form>

              <a
                href="/api/newsletter/export"
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#161616] hover:bg-[#242424] border border-[#2c2c2c] text-xs font-semibold text-zinc-200 hover:text-white transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                <span>CSV</span>
              </a>
            </div>
          </div>

          <div className="epic-card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#181818] border-b border-[#2a2a2a] text-[10px] font-mono uppercase tracking-wider text-zinc-400">
                  <tr>
                    <th className="py-3 px-4">Subscriber Email</th>
                    <th className="py-3 px-4">Website</th>
                    <th className="py-3 px-4">Placement / Source</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Joined</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#242424]">
                  {pagedSubscribers.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-zinc-500">
                        No subscribers match the current filter.
                      </td>
                    </tr>
                  ) : (
                    pagedSubscribers.map((sub) => {
                      const siteInfo = SITE_LABELS[sub.site] || SITE_LABELS.news
                      return (
                        <tr key={sub.email} className="hover:bg-[#1a1a1a] transition-colors">
                          <td className="py-3 px-4 font-mono text-white font-medium">{sub.email}</td>
                          <td className="py-3 px-4">
                            <span className="px-2 py-0.5 rounded bg-[#161616] border border-[#2c2c2c] text-zinc-200 font-mono text-[10px]">
                              {siteInfo.label}
                            </span>
                          </td>
                          <td className="py-3 px-4 font-mono text-[11px] text-zinc-400 truncate max-w-[220px]">
                            {sub.source}
                          </td>
                          <td className="py-3 px-4">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold ${
                                sub.status === 'subscribed'
                                  ? 'bg-white/10 text-white border border-white/20'
                                  : 'bg-zinc-900 text-zinc-500 border border-zinc-800'
                              }`}
                            >
                              {sub.status}
                            </span>
                          </td>
                          <td className="py-3 px-4 font-mono text-[11px] text-zinc-400">
                            {sub.created_at ? sub.created_at.split('T')[0] : '—'}
                          </td>
                          <td className="py-3 px-4 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleToggleSubStatus(sub)}
                                className="px-2 py-1 rounded bg-[#181818] hover:bg-[#262626] border border-[#2c2c2c] text-[10px] font-medium text-zinc-300 hover:text-white cursor-pointer"
                              >
                                {sub.status === 'subscribed' ? 'Unsubscribe' : 'Reactivate'}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteSub(sub.email)}
                                className="p-1.5 rounded bg-[#181818] hover:bg-[#2a2a2a] border border-[#2c2c2c] text-zinc-400 hover:text-white cursor-pointer"
                                title="Delete permanently"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      )
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Mandatory Numbered Pagination Bar (per ToyApp AGENTS.md) */}
            <div className="px-4 py-3 border-t border-[#242424] bg-[#161616] flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-3 text-zinc-400 font-mono text-[11px]">
                <span>
                  Showing{' '}
                  <strong className="text-white">
                    {filteredSubscribers.length === 0 ? 0 : (safePage - 1) * pageSize + 1}
                  </strong>
                  -
                  <strong className="text-white">
                    {Math.min(safePage * pageSize, filteredSubscribers.length)}
                  </strong>{' '}
                  of <strong className="text-white">{filteredSubscribers.length}</strong>
                </span>
                <select
                  value={pageSize}
                  onChange={(e) => setPageSize(Number(e.target.value))}
                  aria-label="Rows per page"
                  className="bg-[#121212] border border-[#2a2a2a] rounded px-2 py-1 text-[11px] text-zinc-200 font-mono"
                >
                  {[10, 15, 25, 50].map((n) => (
                    <option key={n} value={n}>
                      {n} / page
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  className="px-2.5 py-1 rounded bg-[#1a1a1a] border border-[#2a2a2a] text-zinc-300 hover:text-white disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer"
                >
                  <ChevronLeft className="w-3 h-3" />
                  <span>Prev</span>
                </button>
                {Array.from({ length: totalPages }, (_, idx) => idx + 1)
                  .slice(Math.max(0, safePage - 3), Math.min(totalPages, safePage + 2))
                  .map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setCurrentPage(p)}
                      className={`px-2.5 py-1 rounded font-mono text-[11px] border cursor-pointer ${
                        p === safePage
                          ? 'bg-white text-black border-white font-bold'
                          : 'bg-[#1a1a1a] text-zinc-400 border-[#2a2a2a] hover:text-white'
                      }`}
                    >
                      {p}
                    </button>
                  ))}
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  className="px-2.5 py-1 rounded bg-[#1a1a1a] border border-[#2a2a2a] text-zinc-300 hover:text-white disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer"
                >
                  <span>Next</span>
                  <ChevronRight className="w-3 h-3" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================= TAB 2: SEND BROADCAST ================= */}
      {activeTab === 'compose' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Composer Form */}
            <div className={`epic-card p-6 space-y-4 ${showPreview ? 'lg:col-span-7' : 'lg:col-span-12'}`}>
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#2a2a2a]">
                <div>
                  <h2 className="text-sm font-bold text-white uppercase tracking-wider">
                    Compose Manual Broadcast (AWS SES)
                  </h2>
                  <p className="text-[11px] text-zinc-400 mt-0.5">
                    Send announcements, plugin drops, or curated deals directly to your deduplicated Cloudflare D1 subscribers.
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleLoadWeeklyDraft}
                    disabled={composerBusy !== null}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#161616] hover:bg-[#242424] border border-[#323232] text-xs font-semibold text-white cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>{composerBusy === 'draft' ? 'Loading...' : 'Load Weekly Deals Draft'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowPreview(!showPreview)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#161616] hover:bg-[#242424] border border-[#2e2e2e] text-xs text-zinc-300 cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>{showPreview ? 'Hide Preview' : 'Preview'}</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-mono uppercase text-zinc-400 mb-1">
                    Audience Target
                  </label>
                  <select
                    value={targetSite}
                    onChange={(e) => {
                      setTargetSite(e.target.value as any)
                      setConfirmBroadcast(false)
                    }}
                    className="w-full bg-[#141414] border border-[#2a2a2a] rounded-lg px-3 py-2 text-xs text-white focus:outline-none"
                  >
                    <option value="all">All Subscribed Websites ({data.stats.active} active)</option>
                    <option value="store">producertoy.com only</option>
                    <option value="blogs">blog.producertoy.com only</option>
                    <option value="news">news.producertoy.com only</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-mono uppercase text-zinc-400 mb-1">
                    Test Recipient Email
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="email"
                      value={testEmail}
                      onChange={(e) => setTestEmail(e.target.value)}
                      placeholder="you@producertoy.com"
                      className="flex-1 bg-[#141414] border border-[#2a2a2a] rounded-lg px-3 py-2 text-xs text-white focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={handleSendTest}
                      disabled={composerBusy !== null}
                      className="px-3 py-2 rounded-lg bg-[#262626] hover:bg-[#323232] border border-[#3a3a3a] text-xs font-semibold text-white cursor-pointer shrink-0 disabled:opacity-50"
                    >
                      {composerBusy === 'test' ? 'Sending...' : 'Send Test'}
                    </button>
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-mono uppercase text-zinc-400 mb-1">
                  Email Subject Line
                </label>
                <input
                  type="text"
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder="e.g. Vocal Pilot Pre-Release + This Week's 80% Off VST Deals"
                  className="w-full bg-[#141414] border border-[#2a2a2a] rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-zinc-500"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-mono uppercase text-zinc-400 mb-1">
                    Email Headline
                  </label>
                  <input
                    type="text"
                    value={headline}
                    onChange={(e) => setHeadline(e.target.value)}
                    placeholder="Big bold title inside email card"
                    className="w-full bg-[#141414] border border-[#2a2a2a] rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-zinc-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-mono uppercase text-zinc-400 mb-1">
                    Inbox Preview Snippet
                  </label>
                  <input
                    type="text"
                    value={previewText}
                    onChange={(e) => setPreviewText(e.target.value)}
                    placeholder="Optional short inbox preheader..."
                    className="w-full bg-[#141414] border border-[#2a2a2a] rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-zinc-500"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] font-mono uppercase text-zinc-400">
                    Newsletter Message Body (Markdown supported: ## Heading, **Bold**, - Bullet, [Label](https://url))
                  </label>
                </div>
                <textarea
                  rows={9}
                  value={bodyText}
                  onChange={(e) => setBodyText(e.target.value)}
                  placeholder={"Hey Producer,\n\n## What's New\n- Highlight deal 1\n- Highlight deal 2\n\nGrab these now at [ProducerToy](https://producertoy.com)."}
                  className="w-full bg-[#141414] border border-[#2a2a2a] rounded-lg px-3 py-2.5 text-xs font-mono text-white leading-relaxed focus:outline-none focus:border-zinc-500"
                />
              </div>

              <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includeDeals}
                  onChange={(e) => setIncludeDeals(e.target.checked)}
                  className="rounded border-[#383838] bg-[#141414]"
                />
                <span>Attach top 5 latest Weekly Deals cards from Producer Toy News DB automatically</span>
              </label>

              <div className="pt-3 border-t border-[#262626] flex flex-wrap items-center justify-between gap-3">
                <div className="text-[11px] font-mono text-zinc-400">
                  Target recipients:{' '}
                  <span className="text-white font-bold">{recipientTargetCount} subscribed email(s)</span>
                </div>

                <div className="flex items-center gap-2">
                  {confirmBroadcast && (
                    <button
                      type="button"
                      onClick={() => setConfirmBroadcast(false)}
                      className="px-3 py-2 rounded-lg bg-[#161616] border border-[#2c2c2c] text-xs text-zinc-400 hover:text-white cursor-pointer"
                    >
                      Cancel
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleSendBroadcast}
                    disabled={composerBusy !== null || recipientTargetCount === 0}
                    className={`epic-btn-primary cursor-pointer disabled:opacity-50 ${
                      confirmBroadcast ? '!bg-white !text-black ring-2 ring-white/40' : ''
                    }`}
                  >
                    <Send className="w-3.5 h-3.5 mr-1.5" />
                    <span>
                      {composerBusy === 'send'
                        ? 'Dispatching via AWS SES...'
                        : confirmBroadcast
                          ? `Confirm & Send to ${recipientTargetCount} Subscribers`
                          : `Send Newsletter (${recipientTargetCount})`}
                    </span>
                  </button>
                </div>
              </div>
            </div>

            {/* Live Branded Email Preview */}
            {showPreview && (
              <div className="epic-card p-5 lg:col-span-5 space-y-3">
                <div className="flex items-center justify-between text-xs border-b border-[#2a2a2a] pb-2.5">
                  <span className="font-mono uppercase text-zinc-400 font-semibold">Email Preview</span>
                  <span className="font-mono text-[10px] text-zinc-500">1-Click Unsubscribe included</span>
                </div>
                <div className="rounded-xl bg-[#0d0d0d] border border-[#242424] p-5 space-y-3">
                  <div className="text-[10px] font-mono text-zinc-500 border-b border-[#1c1c1c] pb-2">
                    <div>
                      <strong className="text-zinc-300">From:</strong> {fromName} &lt;{fromEmail}&gt;
                    </div>
                    <div>
                      <strong className="text-zinc-300">Subject:</strong> {subject || '(Subject preview)'}
                    </div>
                  </div>
                  <div className="bg-[#141414] border border-[#262626] rounded-lg overflow-hidden">
                    <div className="h-[3px] bg-white w-full" />
                    <div className="p-4 space-y-3">
                      <div className="text-[10px] font-mono uppercase tracking-widest text-zinc-400">
                        {fromName.toUpperCase()} • DISPATCH
                      </div>
                      <div className="text-base font-extrabold text-white leading-snug">
                        {headline || subject || 'Your Headline Here'}
                      </div>
                      <div className="text-xs text-zinc-300 whitespace-pre-wrap leading-relaxed">
                        {bodyText || 'Start typing your newsletter message on the left or click "Load Weekly Deals Draft".'}
                      </div>
                      {includeDeals && (
                        <div className="p-2.5 rounded-lg bg-[#1a1a1a] border border-[#2b2b2b] text-[11px] text-zinc-400 font-mono">
                          + Top 5 Weekly Deals cards will attach here cleanly on send.
                        </div>
                      )}
                      <div className="pt-3 border-t border-[#222222] text-center text-[10px] text-zinc-500">
                        Unsubscribe with one click • news.producertoy.com
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================= TAB 3: WEEKLY AUTOMATION ================= */}
      {activeTab === 'automation' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: Schedule, Sender & Permanent Weekly Template Designer */}
          <form onSubmit={handleSaveAutomationSettings} className="epic-card p-6 space-y-5 lg:col-span-6">
            <div className="flex items-start justify-between gap-4 pb-4 border-b border-[#2a2a2a]">
              <div>
                <h2 className="text-sm font-bold text-white uppercase tracking-wider">
                  Weekly Automated Deals Template &amp; Schedule
                </h2>
                <p className="text-[11px] text-zinc-400 mt-0.5">
                  Permanently saved in Cloudflare D1. Pulls live Turso deal images &amp; Plugin Boutique links automatically for all subscribers.
                </p>
              </div>
              <button
                type="button"
                onClick={handleToggleAutomationQuick}
                disabled={savingSettings || !data.sesEnv.hasCloudflareD1}
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                  weeklyEnabled ? 'bg-white' : 'bg-[#2c2c2c]'
                }`}
                role="switch"
                aria-checked={weeklyEnabled}
                title="Toggle Weekly Automated Dispatch"
              >
                <span
                  className={`pointer-events-none inline-block h-5 w-5 rounded-full transition ${
                    weeklyEnabled ? 'translate-x-5 bg-black' : 'translate-x-0 bg-zinc-400'
                  }`}
                />
              </button>
            </div>

            {/* Schedule & Sender Row */}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-mono uppercase text-zinc-400 mb-1">
                  Weekly Day
                </label>
                <select
                  value={weeklyDay}
                  onChange={(e) => setWeeklyDay(e.target.value)}
                  className="w-full bg-[#141414] border border-[#2a2a2a] rounded-lg px-3 py-2 text-xs text-white"
                >
                  {['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map((d) => (
                    <option key={d} value={d} className="capitalize">
                      {d.charAt(0).toUpperCase() + d.slice(1)}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-mono uppercase text-zinc-400 mb-1">
                  Send Hour (UTC)
                </label>
                <select
                  value={weeklyHourUtc}
                  onChange={(e) => setWeeklyHourUtc(Number(e.target.value))}
                  className="w-full bg-[#141414] border border-[#2a2a2a] rounded-lg px-3 py-2 text-xs text-white"
                >
                  {Array.from({ length: 24 }, (_, h) => (
                    <option key={h} value={h}>
                      {String(h).padStart(2, '0')}:00 UTC
                    </option>
                  ))}
                </select>
              </div>

              <div className="col-span-2 sm:col-span-1">
                <label className="block text-[11px] font-mono uppercase text-zinc-400 mb-1">
                  Deals Included
                </label>
                <select
                  value={weeklyMaxDeals}
                  onChange={(e) => setWeeklyMaxDeals(Number(e.target.value))}
                  className="w-full bg-[#141414] border border-[#2a2a2a] rounded-lg px-3 py-2 text-xs text-white"
                >
                  {[3, 4, 5, 6, 7].map((n) => (
                    <option key={n} value={n}>
                      Top {n} Live Deals
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-mono uppercase text-zinc-400 mb-1">
                  Sender Name
                </label>
                <input
                  type="text"
                  value={fromName}
                  onChange={(e) => setFromName(e.target.value)}
                  className="w-full bg-[#141414] border border-[#2a2a2a] rounded-lg px-3 py-2 text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-mono uppercase text-zinc-400 mb-1">
                  AWS Verified From
                </label>
                <input
                  type="email"
                  value={fromEmail}
                  onChange={(e) => setFromEmail(e.target.value)}
                  className="w-full bg-[#141414] border border-[#2a2a2a] rounded-lg px-3 py-2 text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-mono uppercase text-zinc-400 mb-1">
                  Reply-To Support
                </label>
                <input
                  type="email"
                  value={replyTo}
                  onChange={(e) => setReplyTo(e.target.value)}
                  className="w-full bg-[#141414] border border-[#2a2a2a] rounded-lg px-3 py-2 text-xs text-white"
                />
              </div>
            </div>

            {/* Template Mode Switcher */}
            <div className="pt-3 border-t border-[#262626] space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-mono uppercase text-zinc-400 font-semibold">
                  Weekly Design Mode
                </span>
                <div className="inline-flex bg-[#141414] border border-[#2a2a2a] rounded-lg p-1 gap-1">
                  <button
                    type="button"
                    onClick={() => setWeeklyTemplateMode('default_builder')}
                    className={`px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer transition-colors ${
                      weeklyTemplateMode === 'default_builder'
                        ? 'bg-white text-black'
                        : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    Producer Toy Theme (Default)
                  </button>
                  <button
                    type="button"
                    onClick={() => setWeeklyTemplateMode('custom_html')}
                    className={`px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer transition-colors ${
                      weeklyTemplateMode === 'custom_html'
                        ? 'bg-white text-black'
                        : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    Custom HTML
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-mono uppercase text-zinc-400 mb-1">
                    Weekly Email Subject ({'{{WEEK_DATE}}'})
                  </label>
                  <input
                    type="text"
                    value={weeklySubjectTemplate}
                    onChange={(e) => setWeeklySubjectTemplate(e.target.value)}
                    className="w-full bg-[#141414] border border-[#2a2a2a] rounded-lg px-3 py-2 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-mono uppercase text-zinc-400 mb-1">
                    Inbox Preview Snippet
                  </label>
                  <input
                    type="text"
                    value={weeklyPreviewText}
                    onChange={(e) => setWeeklyPreviewText(e.target.value)}
                    className="w-full bg-[#141414] border border-[#2a2a2a] rounded-lg px-3 py-2 text-xs text-white"
                  />
                </div>
              </div>

              {weeklyTemplateMode === 'default_builder' ? (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-mono uppercase text-zinc-400 mb-1">
                        Email Card Layout
                      </label>
                      <select
                        value={weeklyLayoutStyle}
                        onChange={(e) => setWeeklyLayoutStyle(e.target.value as WeeklyLayoutStyle)}
                        className="w-full bg-[#141414] border border-[#2a2a2a] rounded-lg px-3 py-2 text-xs text-white"
                      >
                        <option value="hero_grid">Hero + 2-Column Visual Grid</option>
                        <option value="magazine_list">Full-Width Editorial Stack</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-mono uppercase text-zinc-400 mb-1">
                        Deal CTA Button Text
                      </label>
                      <input
                        type="text"
                        value={weeklyCtaLabel}
                        onChange={(e) => setWeeklyCtaLabel(e.target.value)}
                        placeholder="Get the Plugin"
                        className="w-full bg-[#141414] border border-[#2a2a2a] rounded-lg px-3 py-2 text-xs text-white"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-mono uppercase text-zinc-400 mb-1">
                      Top Announcement Strip
                    </label>
                    <input
                      type="text"
                      value={weeklyBannerText}
                      onChange={(e) => setWeeklyBannerText(e.target.value)}
                      className="w-full bg-[#141414] border border-[#2a2a2a] rounded-lg px-3 py-2 text-xs text-white"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-mono uppercase text-zinc-400 mb-1">
                      Hero Headline
                    </label>
                    <input
                      type="text"
                      value={weeklyHeadline}
                      onChange={(e) => setWeeklyHeadline(e.target.value)}
                      className="w-full bg-[#141414] border border-[#2a2a2a] rounded-lg px-3 py-2 text-xs text-white"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-mono uppercase text-zinc-400 mb-1">
                      Intro Copy
                    </label>
                    <textarea
                      rows={3}
                      value={weeklyIntroText}
                      onChange={(e) => setWeeklyIntroText(e.target.value)}
                      className="w-full bg-[#141414] border border-[#2a2a2a] rounded-lg px-3 py-2 text-xs text-white leading-relaxed"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-mono uppercase text-zinc-400 mb-1">
                      Footer Legal / Subscription Note
                    </label>
                    <input
                      type="text"
                      value={weeklyFooterNote}
                      onChange={(e) => setWeeklyFooterNote(e.target.value)}
                      className="w-full bg-[#141414] border border-[#2a2a2a] rounded-lg px-3 py-2 text-xs text-white"
                    />
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-[11px] font-mono text-zinc-400">
                      Tokens: <code className="text-white">{'{{DEALS_HTML}}'}</code>,{' '}
                      <code className="text-white">{'{{HERO_DEAL_HTML}}'}</code>,{' '}
                      <code className="text-white">{'{{UNSUBSCRIBE_URL}}'}</code>,{' '}
                      <code className="text-white">{'{{WEEK_DATE}}'}</code>
                    </div>
                    <button
                      type="button"
                      onClick={handleLoadStarterHtml}
                      className="px-2.5 py-1 rounded-md bg-[#181818] hover:bg-[#262626] border border-[#323232] text-[11px] font-semibold text-white cursor-pointer"
                    >
                      Load Default Producer Toy HTML
                    </button>
                  </div>
                  <textarea
                    rows={12}
                    value={weeklyCustomHtml}
                    onChange={(e) => setWeeklyCustomHtml(e.target.value)}
                    placeholder="Paste your custom HTML email template here, or click 'Load Default Producer Toy HTML' to customize our theme directly..."
                    className="w-full bg-[#121212] border border-[#2a2a2a] rounded-lg px-3 py-2.5 text-[11px] font-mono text-zinc-200 leading-relaxed focus:outline-none focus:border-zinc-500"
                  />
                </div>
              )}
            </div>

            {/* Save & Reset Actions */}
            <div className="pt-3 border-t border-[#262626] flex flex-wrap items-center justify-between gap-2">
              <button
                type="submit"
                disabled={savingSettings || !data.sesEnv.hasCloudflareD1}
                className="epic-btn-primary cursor-pointer disabled:opacity-50"
              >
                {savingSettings ? 'Saving Permanently...' : 'Save Weekly Template & Schedule'}
              </button>

              <button
                type="button"
                onClick={handleResetWeeklyTemplate}
                disabled={savingSettings || !data.sesEnv.hasCloudflareD1}
                className="px-3 py-2 rounded-lg bg-[#161616] hover:bg-[#222222] border border-[#2e2e2e] text-xs font-semibold text-zinc-300 hover:text-white cursor-pointer disabled:opacity-50"
              >
                Reset Default Theme
              </button>
            </div>

            {/* Test Weekly Template + Manual Run All */}
            <div className="pt-4 border-t border-[#262626] space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="email"
                  value={weeklyTestRecipient}
                  onChange={(e) => setWeeklyTestRecipient(e.target.value)}
                  placeholder="test@producertoy.com"
                  className="flex-1 min-w-[180px] bg-[#141414] border border-[#2a2a2a] rounded-lg px-3 py-2 text-xs text-white"
                />
                <button
                  type="button"
                  onClick={handleSendWeeklyTestEmail}
                  disabled={testingWeeklyEmail}
                  className="px-3.5 py-2 rounded-lg bg-[#222222] hover:bg-[#2d2d2d] border border-[#3a3a3a] text-xs font-semibold text-white cursor-pointer disabled:opacity-50 shrink-0"
                >
                  {testingWeeklyEmail ? 'Sending Test...' : 'Send Weekly Test Email'}
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="text-[11px] font-mono text-zinc-400">
                  Auto Cron: <span className="text-white font-semibold">/api/cron/weekly-newsletter</span> ({weeklyEnabled ? 'ACTIVE' : 'PAUSED'})
                </div>
                <div className="flex items-center gap-2">
                  {confirmSendWeeklyAll && (
                    <button
                      type="button"
                      onClick={() => setConfirmSendWeeklyAll(false)}
                      className="px-3 py-2 rounded-lg bg-[#161616] border border-[#2e2e2e] text-xs text-zinc-400 hover:text-white cursor-pointer"
                    >
                      Cancel
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleRunWeeklyNow}
                    disabled={runningWeeklyNow || data.stats.active === 0}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold cursor-pointer disabled:opacity-50 ${
                      confirmSendWeeklyAll
                        ? 'bg-white text-black font-bold'
                        : 'bg-[#161616] hover:bg-[#242424] border border-[#323232] text-white'
                    }`}
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>
                      {runningWeeklyNow
                        ? 'Dispatching...'
                        : confirmSendWeeklyAll
                          ? `Confirm Dispatch to ${data.stats.active} Subscribers`
                          : `Send Weekly Digest Now (${data.stats.active})`}
                    </span>
                  </button>
                </div>
              </div>
            </div>
          </form>

          {/* Right Column: Live Turso Deals Email Preview */}
          <div className="epic-card p-5 space-y-3 lg:col-span-6">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#2a2a2a]">
              <div>
                <div className="text-xs font-bold uppercase tracking-wider text-white">
                  Live Weekly Email Preview
                </div>
                <div className="text-[10px] font-mono text-zinc-400 mt-0.5 truncate max-w-[340px]">
                  {weeklyPreviewSubject || 'Rendering live Turso deals & Plugin Boutique links...'} ({weeklyPreviewDealsCount} deals)
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <div className="inline-flex bg-[#141414] border border-[#2a2a2a] rounded-md p-0.5 text-[10px] font-mono">
                  <button
                    type="button"
                    onClick={() => setWeeklyPreviewDevice('desktop')}
                    className={`px-2 py-1 rounded cursor-pointer ${
                      weeklyPreviewDevice === 'desktop' ? 'bg-white text-black font-bold' : 'text-zinc-400'
                    }`}
                  >
                    Desktop
                  </button>
                  <button
                    type="button"
                    onClick={() => setWeeklyPreviewDevice('mobile')}
                    className={`px-2 py-1 rounded cursor-pointer ${
                      weeklyPreviewDevice === 'mobile' ? 'bg-white text-black font-bold' : 'text-zinc-400'
                    }`}
                  >
                    Mobile
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => void refreshWeeklyPreview()}
                  disabled={loadingWeeklyPreview}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-[#161616] hover:bg-[#242424] border border-[#2e2e2e] text-[11px] font-semibold text-zinc-200 cursor-pointer"
                  title="Reload live Turso deals preview"
                >
                  <RefreshCw className={`w-3 h-3 ${loadingWeeklyPreview ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </button>
              </div>
            </div>

            <div className="rounded-xl bg-[#050505] border border-[#242424] p-3 flex justify-center overflow-x-auto">
              {weeklyPreviewHtml ? (
                <iframe
                  title="Weekly Newsletter Email Preview"
                  srcDoc={weeklyPreviewHtml}
                  className="bg-[#050505] rounded-lg border-0 transition-all"
                  style={{
                    width: weeklyPreviewDevice === 'mobile' ? '375px' : '100%',
                    height: '760px',
                  }}
                />
              ) : (
                <div className="h-[420px] flex items-center justify-center text-xs font-mono text-zinc-500">
                  Loading Producer Toy Weekly Template preview with live Turso deals...
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ================= TAB 4: AWS SES SETUP GUIDE ================= */}
      {activeTab === 'setup' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="epic-card p-6 space-y-4 lg:col-span-5">
            <div className="flex items-center justify-between pb-3 border-b border-[#2a2a2a]">
              <span className="text-xs font-bold uppercase tracking-wider text-white">
                Environment &amp; SES Health
              </span>
              <button
                type="button"
                onClick={handleTestSesConnection}
                disabled={testingSes}
                className="px-3 py-1.5 rounded-lg bg-white text-black hover:bg-zinc-200 text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                {testingSes ? 'Testing...' : 'Test AWS SES Live'}
              </button>
            </div>

            <div className="space-y-2 text-xs">
              {[
                { name: 'CLOUDFLARE_ACCOUNT_ID', ok: data.sesEnv.hasCloudflareD1 || !data.sesEnv.missingCloudflareVars.includes('CLOUDFLARE_ACCOUNT_ID') },
                { name: 'CLOUDFLARE_D1_DATABASE_ID', ok: !data.sesEnv.missingCloudflareVars.includes('CLOUDFLARE_D1_DATABASE_ID') },
                { name: 'CLOUDFLARE_STORAGE_TOKEN', ok: !data.sesEnv.missingCloudflareVars.includes('CLOUDFLARE_STORAGE_TOKEN') },
                { name: 'AWS_SES_REGION', ok: !data.sesEnv.missingVars.includes('AWS_SES_REGION') },
                { name: 'AWS_ACCESS_KEY_ID', ok: !data.sesEnv.missingVars.includes('AWS_ACCESS_KEY_ID') },
                { name: 'AWS_SECRET_ACCESS_KEY', ok: !data.sesEnv.missingVars.includes('AWS_SECRET_ACCESS_KEY') },
                { name: 'AWS_SES_FROM_EMAIL', ok: !data.sesEnv.missingVars.includes('AWS_SES_FROM_EMAIL') },
              ].map((item) => (
                <div
                  key={item.name}
                  className="flex items-center justify-between p-2.5 rounded-lg bg-[#141414] border border-[#262626]"
                >
                  <span className="font-mono text-[11px] text-zinc-300">{item.name}</span>
                  <span
                    className={`text-[10px] font-mono px-2 py-0.5 rounded ${
                      item.ok
                        ? 'bg-white text-black font-bold'
                        : 'bg-[#202020] text-zinc-400 border border-[#323232]'
                    }`}
                  >
                    {item.ok ? 'READY' : 'MISSING'}
                  </span>
                </div>
              ))}
            </div>

            {sesDiag && (
              <div className="p-3.5 rounded-xl bg-[#141414] border border-[#2c2c2c] space-y-2 text-xs">
                <div className="font-bold text-white flex items-center gap-2">
                  <Mail className="w-4 h-4" />
                  <span>Live AWS SES Response</span>
                </div>
                {sesDiag.ok ? (
                  <div className="space-y-1 font-mono text-[11px] text-zinc-300">
                    <div>
                      Access Mode:{' '}
                      <span className="text-white font-bold">
                        {sesDiag.productionAccessEnabled ? 'PRODUCTION' : 'SANDBOX (Verified recipients only)'}
                      </span>
                    </div>
                    <div>
                      24h Quota: {sesDiag.sentLast24Hours} / {sesDiag.max24HourSend} emails (Rate: {sesDiag.maxSendRate}/sec)
                    </div>
                    {sesDiag.identities && sesDiag.identities.length > 0 && (
                      <div>
                        Verified Identities: {sesDiag.identities.map((i) => `${i.name} (${i.sendingEnabled ? 'ok' : 'pending'})`).join(', ')}
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="text-zinc-300 text-[11px] font-mono">{sesDiag.error}</p>
                )}
              </div>
            )}
          </div>

          <div className="epic-card p-6 space-y-4 lg:col-span-7">
            <h2 className="text-sm font-bold text-white uppercase tracking-wider border-b border-[#2a2a2a] pb-3">
              Step-by-Step AWS SES Setup for ProducerToy
            </h2>

            <ol className="space-y-3 text-xs text-zinc-300 leading-relaxed list-decimal list-inside">
              <li>
                <strong className="text-white">Open Amazon SES Console &amp; Pick Region:</strong> Go to AWS Console →{' '}
                <span className="font-mono text-white">Amazon Simple Email Service (SES)</span> and choose a region like{' '}
                <span className="font-mono">ap-south-1</span> (Mumbai) or <span className="font-mono">us-east-1</span> (N. Virginia).
              </li>
              <li>
                <strong className="text-white">Verify Your Domain (producertoy.com):</strong> Under{' '}
                <em>Identities → Create identity → Domain</em>, enter <span className="font-mono text-white">producertoy.com</span>{' '}
                with Easy DKIM enabled. Copy the 3 <span className="font-mono">CNAME</span> DKIM records from AWS and add them into your{' '}
                <span className="font-mono text-white">Cloudflare DNS</span> (make sure Cloudflare Proxy toggle is{' '}
                <strong className="text-white">DNS Only / Grey Cloud</strong>!).
              </li>
              <li>
                <strong className="text-white">Create SMTP / IAM Programmatic Keys:</strong> Go to{' '}
                <em>AWS IAM → Users → Create user</em> (e.g. <span className="font-mono">producertoy-ses-sender</span>), attach permission policy{' '}
                <span className="font-mono text-white">AmazonSESFullAccess</span> (or scoped SES v2 SendEmail policy), then generate an{' '}
                <span className="font-mono text-white">Access key ID</span> + <span className="font-mono text-white">Secret access key</span>.
              </li>
              <li>
                <strong className="text-white">Request Production Access (Exit Sandbox):</strong> New AWS SES accounts start in Sandbox mode (max 200 emails/day to verified emails only). Inside SES{' '}
                <em>Account dashboard → Request production access</em>, submit your use case:{' '}
                <span className="italic text-zinc-400">
                  &ldquo;Double/explicit opt-in weekly VST plugin deals and store release newsletter for music producers subscribing at producertoy.com, blog.producertoy.com, and news.producertoy.com, with RFC 8058 1-click unsubscribe.&rdquo;
                </span>
              </li>
              <li>
                <strong className="text-white">Add Environment Variables to ToyApp (Vercel + .env.local):</strong> Add{' '}
                <span className="font-mono text-white">AWS_SES_REGION</span>,{' '}
                <span className="font-mono text-white">AWS_ACCESS_KEY_ID</span>,{' '}
                <span className="font-mono text-white">AWS_SECRET_ACCESS_KEY</span>,{' '}
                <span className="font-mono text-white">AWS_SES_FROM_EMAIL=Producer Toy &lt;newsletter@producertoy.com&gt;</span>, and{' '}
                the shared Cloudflare D1 keys (<span className="font-mono">CLOUDFLARE_ACCOUNT_ID</span>,{' '}
                <span className="font-mono">CLOUDFLARE_D1_DATABASE_ID</span>,{' '}
                <span className="font-mono">CLOUDFLARE_STORAGE_TOKEN</span>), then click <strong>Test AWS SES Live</strong>!
              </li>
            </ol>
          </div>
        </div>
      )}
    </div>
  )
}
