'use server'

import { getAdminClient } from '@/lib/supabase/admin'
import { logAdminActivity } from '@/lib/audit'
import { revalidatePath } from 'next/cache'
import { requireAuthenticatedStaff } from '@/lib/auth'
import { sendRazorpayStyleSettlementEmail } from '@/lib/ses/creatorSettlementEmail'

function get15thCycleWindow(now = new Date()) {
  const y = now.getUTCFullYear()
  const m = now.getUTCMonth()
  const d = now.getUTCDate()

  // Active payout cycle ends on the 15th of the current month (if today >= 15th)
  // or the 15th of the previous month (if today < 15th), starting 15th of the month before that.
  const endMonthOffset = d >= 15 ? 0 : -1
  const end = new Date(Date.UTC(y, m + endMonthOffset, 15, 23, 59, 59, 999))
  const start = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - 1, 15, 0, 0, 0, 0))

  const fmt = (dt: Date) =>
    dt.toLocaleDateString('en-US', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' })

  return {
    startIso: start.toISOString(),
    endIso: end.toISOString(),
    cycleLabel: `${fmt(start)} – ${fmt(end)}`,
    cycleKey: `${start.toISOString().slice(0, 10)}_${end.toISOString().slice(0, 10)}`,
  }
}

export async function getAdminPayoutsAction() {
  try {
    await requireAuthenticatedStaff('payouts')
    const supabase = getAdminClient()
    const { data: payouts, error } = await supabase
      .from('payouts')
      .select('*, brands(id, name, slug, logo_url)')
      .order('created_at', { ascending: false })

    if (error) {
      return { success: false, error: error.message, payouts: [] }
    }

    return { success: true, payouts: payouts || [] }
  } catch (err: any) {
    return { success: false, error: err.message, payouts: [] }
  }
}

export async function getSettlementOverviewAction() {
  try {
    await requireAuthenticatedStaff('payouts')
    const supabase = getAdminClient()

    // 1. Fetch all purchases to aggregate sales volume
    const { data: purchases, error: pErr } = await supabase
      .from('purchases')
      .select('amount_paid, currency, purchased_at, products(brand_id)')

    if (pErr) return { success: false, error: pErr.message }

    let gmvUsd = 0
    let gmvInr = 0

    ;(purchases || []).forEach((p: any) => {
      const amount = Number(p.amount_paid || 0)
      const currency = (p.currency || 'USD').toUpperCase()
      if (currency === 'INR' || currency === '₹') {
        gmvInr += amount
      } else {
        gmvUsd += amount
      }
    })

    // Approximate USD equivalent (1 USD ~ 85 INR)
    const normalizedGrossUsd = gmvUsd + (gmvInr / 85)
    const platformFeeUsd = normalizedGrossUsd * 0.30
    const creatorNetUsd = normalizedGrossUsd * 0.70

    // 2. Fetch completed payouts
    const { data: payouts } = await supabase
      .from('payouts')
      .select('amount, net_amount, status, currency')

    let totalPaidOutUsd = 0
    let pendingPayoutUsd = 0

    ;(payouts || []).forEach((pay: any) => {
      const net = Number(pay.net_amount || pay.amount || 0)
      if (pay.status === 'completed') {
        totalPaidOutUsd += net
      } else if (pay.status === 'scheduled' || pay.status === 'processing') {
        pendingPayoutUsd += net
      }
    })

    const outstandingBalanceUsd = Math.max(0, creatorNetUsd - totalPaidOutUsd)

    return {
      success: true,
      data: {
        gmvUsd,
        gmvInr,
        normalizedGrossUsd,
        platformFeeUsd,
        creatorNetUsd,
        totalPaidOutUsd,
        pendingPayoutUsd,
        outstandingBalanceUsd,
      },
    }
  } catch (err: any) {
    return { success: false, error: err.message }
  }
}

export async function updatePayoutStatusAction(formData: {
  payoutId: string
  newStatus: 'processing' | 'completed' | 'on_hold' | 'failed'
  transactionRef?: string
  notes?: string
  staffEmail?: string
}) {
  try {
    const staff = await requireAuthenticatedStaff('payouts')
    const effectiveStaffEmail = staff.email || formData.staffEmail || 'staff@producertoy.com'
    const supabase = getAdminClient()

    const updatePayload: any = {
      status: formData.newStatus,
    }
    if (formData.newStatus === 'completed') {
      updatePayload.processed_at = new Date().toISOString()
    }
    if (formData.transactionRef) {
      updatePayload.destination = formData.transactionRef
    }

    const { error } = await supabase
      .from('payouts')
      .update(updatePayload)
      .eq('id', formData.payoutId)

    if (error) return { success: false, error: error.message }

    await logAdminActivity({
      staff_email: effectiveStaffEmail,
      action: 'PAYOUT_STATUS_CHANGED',
      target_type: 'payout',
      target_id: formData.payoutId,
      details: {
        new_status: formData.newStatus,
        transaction_ref: formData.transactionRef,
        notes: formData.notes,
      },
    })

    if (formData.newStatus === 'completed') {
      const { data: payoutRow } = await supabase
        .from('payouts')
        .select('*, brands(id, name, support_email)')
        .eq('id', formData.payoutId)
        .maybeSingle()

      if (payoutRow?.brand_id) {
        const { data: members } = await supabase
          .from('brand_members')
          .select('payout_email, revenue_share_percent, role, status')
          .eq('brand_id', payoutRow.brand_id)
          .eq('status', 'active')

        const ownerMember =
          members?.find((m: any) => m.role === 'owner') ||
          members?.find((m: any) => m.role === 'admin') ||
          members?.[0]

        const recipientEmail =
          ownerMember?.payout_email?.trim() || payoutRow.brands?.support_email?.trim() || ''
        const sharePct = Number(ownerMember?.revenue_share_percent ?? 70)
        const feePct = 100 - sharePct
        const netAmt = Number(payoutRow.net_amount || payoutRow.amount || 0)
        const grossAmt = sharePct > 0 ? Number(((netAmt * 100) / sharePct).toFixed(2)) : netAmt
        const feeAmt = Number((grossAmt - netAmt).toFixed(2))
        const currency: 'INR' | 'USD' =
          String(payoutRow.currency || '').toUpperCase() === 'INR' ? 'INR' : 'USD'

        if (recipientEmail) {
          await sendRazorpayStyleSettlementEmail({
            to: recipientEmail,
            brandName: payoutRow.brands?.name || 'Creator Partner',
            settlementId: payoutRow.payout_number || formData.payoutId.slice(0, 12).toUpperCase(),
            cycleLabel: get15thCycleWindow().cycleLabel,
            processedOn: new Date().toLocaleString('en-US', {
              weekday: 'long',
              month: 'short',
              day: 'numeric',
              year: 'numeric',
              hour: '2-digit',
              minute: '2-digit',
            }),
            currency,
            grossAmount: grossAmt,
            platformFeePercent: feePct,
            platformFeeAmount: feeAmt,
            netSettledAmount: netAmt,
            utrOrRef: formData.transactionRef || payoutRow.destination || 'Direct Settlement',
            accountLabel: payoutRow.method || 'Bank / UPI Transfer',
          })
        }
      }
    }

    revalidatePath('/payouts')
    return { success: true }
  } catch (err: any) {
    return { success: false, error: err.message }
  }
}

export async function getCycleBrandBreakdownAction() {
  try {
    await requireAuthenticatedStaff('payouts')
    const supabase = getAdminClient()
    const cycle = get15thCycleWindow()

    const [{ data: purchases, error: pErr }, { data: brands }, { data: members }, { data: existingPayouts }] =
      await Promise.all([
        supabase
          .from('purchases')
          .select('id, amount_paid, currency, purchased_at, products(id, brand_id)')
          .gte('purchased_at', cycle.startIso)
          .lte('purchased_at', cycle.endIso),
        supabase.from('brands').select('id, name, slug, support_email'),
        supabase
          .from('brand_members')
          .select('brand_id, payout_email, revenue_share_percent, role, status')
          .eq('status', 'active'),
        supabase
          .from('payouts')
          .select('brand_id, status, created_at, payout_number')
          .gte('created_at', cycle.startIso),
      ])

    if (pErr) return { success: false, error: pErr.message, cycle, rows: [] }

    const brandMap = new Map<string, any>((brands || []).map((b: any) => [b.id, b]))
    const memberByBrand = new Map<string, any>()
    for (const m of members || []) {
      const existing = memberByBrand.get(m.brand_id)
      if (!existing || m.role === 'owner') memberByBrand.set(m.brand_id, m)
    }
    const settledBrandIds = new Set(
      (existingPayouts || [])
        .filter((p: any) => p.status === 'completed' || p.status === 'processing')
        .map((p: any) => p.brand_id)
    )

    const agg = new Map<string, { orderCount: number; grossInr: number; grossUsd: number }>()
    for (const row of purchases || []) {
      const brandId = (row as any).products?.brand_id
      if (!brandId) continue
      const cur = agg.get(brandId) || { orderCount: 0, grossInr: 0, grossUsd: 0 }
      const amt = Number((row as any).amount_paid || 0)
      const c = String((row as any).currency || 'USD').toUpperCase()
      cur.orderCount += 1
      if (c === 'INR' || c === '₹') cur.grossInr += amt
      else cur.grossUsd += amt
      agg.set(brandId, cur)
    }

    const rows = Array.from(agg.entries())
      .map(([brandId, stats]) => {
        const brand = brandMap.get(brandId)
        const member = memberByBrand.get(brandId)
        const creatorSharePercent = Number(member?.revenue_share_percent ?? 70)
        const platformFeePercent = 100 - creatorSharePercent
        const primaryCurrency: 'INR' | 'USD' = stats.grossInr >= stats.grossUsd ? 'INR' : 'USD'
        const grossPrimary = primaryCurrency === 'INR' ? stats.grossInr : stats.grossUsd
        const platformFeePrimary = Number(((grossPrimary * platformFeePercent) / 100).toFixed(2))
        const netPrimary = Number((grossPrimary - platformFeePrimary).toFixed(2))

        return {
          brandId,
          brandName: brand?.name || 'Creator Brand',
          brandSlug: brand?.slug || '',
          recipientEmail: member?.payout_email?.trim() || brand?.support_email?.trim() || '',
          creatorSharePercent,
          platformFeePercent,
          orderCount: stats.orderCount,
          grossInr: Number(stats.grossInr.toFixed(2)),
          grossUsd: Number(stats.grossUsd.toFixed(2)),
          primaryCurrency,
          grossPrimary: Number(grossPrimary.toFixed(2)),
          platformFeePrimary,
          netPrimary,
          alreadySettled: settledBrandIds.has(brandId),
        }
      })
      .filter((r) => r.grossPrimary > 0)
      .sort((a, b) => b.netPrimary - a.netPrimary)

    return { success: true, cycle, rows }
  } catch (err: any) {
    return { success: false, error: err.message, cycle: get15thCycleWindow(), rows: [] }
  }
}

export async function settleBrandCyclePayoutAction(params: {
  brandId: string
  utrOrRef: string
  method: string
  currency: 'INR' | 'USD'
  grossAmount: number
  platformFeePercent: number
  netAmount: number
  recipientEmail?: string
  brandName?: string
}) {
  try {
    const staff = await requireAuthenticatedStaff('payouts')
    const supabase = getAdminClient()
    const cycle = get15thCycleWindow()
    const settlementId = `PTSET-${Date.now().toString(36).toUpperCase()}`
    const platformFeeAmount = Number((params.grossAmount - params.netAmount).toFixed(2))

    const { data: inserted, error } = await supabase
      .from('payouts')
      .insert({
        brand_id: params.brandId,
        payout_number: settlementId,
        amount: params.grossAmount,
        net_amount: params.netAmount,
        currency: params.currency,
        method: params.method || 'UPI / Bank Transfer',
        destination: params.utrOrRef || 'Direct Settlement',
        status: 'completed',
        processed_at: new Date().toISOString(),
        created_at: new Date().toISOString(),
      })
      .select()
      .single()

    if (error) return { success: false, error: error.message }

    await logAdminActivity({
      staff_email: staff.email || 'staff@producertoy.com',
      action: 'PAYOUT_SETTLED_15TH_CYCLE',
      target_type: 'payout',
      target_id: inserted?.id || settlementId,
      details: {
        brand_id: params.brandId,
        cycle: cycle.cycleLabel,
        gross: params.grossAmount,
        platform_fee_percent: params.platformFeePercent,
        net: params.netAmount,
        currency: params.currency,
        utr: params.utrOrRef,
      },
    })

    if (params.recipientEmail?.includes('@')) {
      await sendRazorpayStyleSettlementEmail({
        to: params.recipientEmail,
        brandName: params.brandName || 'Creator Partner',
        settlementId,
        cycleLabel: cycle.cycleLabel,
        processedOn: new Date().toLocaleString('en-US', {
          weekday: 'long',
          month: 'short',
          day: 'numeric',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        }),
        currency: params.currency,
        grossAmount: params.grossAmount,
        platformFeePercent: params.platformFeePercent,
        platformFeeAmount,
        netSettledAmount: params.netAmount,
        utrOrRef: params.utrOrRef || settlementId,
        accountLabel: params.method || 'UPI / Bank Transfer',
      })
    }

    revalidatePath('/payouts')
    return { success: true, settlementId }
  } catch (err: any) {
    return { success: false, error: err.message }
  }
}
