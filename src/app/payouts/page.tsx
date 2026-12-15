import { getAdminPayoutsAction, getCycleBrandBreakdownAction, getSettlementOverviewAction } from '@/actions/payoutActions'
import { PayoutsClient } from './PayoutsClient'
import { AdminHeader } from '@/components/layout/AdminHeader'

export const revalidate = 0

export default async function PayoutsPage() {
  const [payoutsRes, settlementRes, cycleRes] = await Promise.all([
    getAdminPayoutsAction(),
    getSettlementOverviewAction(),
    getCycleBrandBreakdownAction(),
  ])

  return (
    <div className="flex-1 flex flex-col">
      <AdminHeader
        title="Creator Payouts & Settlements"
        subtitle="15th-to-15th Monthly Payout Cycle • 70/30 Revenue Split • Bank UTR Settlements & Settlement Reports"
      />
      <main className="p-8 flex-1">
        <PayoutsClient
          initialPayouts={payoutsRes.payouts || []}
          settlementData={settlementRes.data}
          initialCycleData={cycleRes}
        />
      </main>
    </div>
  )
}
