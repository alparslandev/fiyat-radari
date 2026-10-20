import { SITES, type IngestPayload, type Offer, type Site } from './payload'

export interface AllTimeLow {
  price: number
  site: string
  color: string
  seller: string
  at: number
}

export interface RuleState {
  allTimeLow: AllTimeLow | null
}

export interface Deal {
  best: Offer
  previousLow: AllTimeLow
  top: Offer[]
  missingSites: Site[]
}

export interface Decision {
  state: RuleState
  deal: Deal | null
  best: Offer | null
}

export function compareOffers(a: Offer, b: Offer): number {
  if (a.effective !== b.effective) return a.effective - b.effective
  const scoreA = a.seller_score ?? Number.NEGATIVE_INFINITY
  const scoreB = b.seller_score ?? Number.NEGATIVE_INFINITY
  if (scoreA !== scoreB) return scoreB > scoreA ? 1 : -1
  if (a.site !== b.site) return a.site < b.site ? -1 : 1
  if (a.key !== b.key) return a.key < b.key ? -1 : 1
  return 0
}

function okSites(payload: IngestPayload): Site[] {
  return SITES.filter((site) => payload.sites[site].status === 'ok')
}

function liveOffers(payload: IngestPayload): Offer[] {
  return okSites(payload).flatMap((site) => payload.sites[site].offers.filter((offer) => offer.qualifies))
}

function lowerOf(previous: AllTimeLow | null, best: Offer, now: number): AllTimeLow {
  if (previous && previous.price <= best.effective) return previous
  return { price: best.effective, site: best.site, color: best.color, seller: best.seller, at: now }
}

export function decide(state: RuleState, payload: IngestPayload, now: number): Decision {
  const live = liveOffers(payload)
  if (live.length === 0) return { state: { allTimeLow: state.allTimeLow }, deal: null, best: null }

  const ranked = [...live].sort(compareOffers)
  const best = ranked[0]
  const previousLow = state.allTimeLow
  const ok = okSites(payload)
  const deal: Deal | null =
    previousLow !== null && best.effective < previousLow.price
      ? { best, previousLow, top: ranked.slice(0, 3), missingSites: SITES.filter((site) => !ok.includes(site)) }
      : null

  return { state: { allTimeLow: lowerOf(previousLow, best, now) }, deal, best }
}
