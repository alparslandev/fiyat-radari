import { inTurkey } from './cadence'
import { SITES, type Offer, type PriceBasis, type Site } from './payload'
import type { AllTimeLow, Deal } from './rule'

const PRODUCT_NAME = 'iPhone 17 Pro 256 GB'

const SITE_NAMES: Record<Site, string> = {
  trendyol: 'Trendyol',
  amazon: 'Amazon',
}

const BASIS_NOTES: Record<PriceBasis, string | null> = {
  liste: null,
  sepette: 'sepette',
  kupon: 'kuponla',
  prime: 'Prime fiyatı',
}

const MONTHS = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara']

const wholeAmount = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 0 })
const centAmount = new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const scoreAmount = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 2 })

export interface MailText {
  subject: string
  text: string
}

export function formatTl(value: number): string {
  const cents = Math.round(value * 100)
  const formatter = cents % 100 === 0 ? wholeAmount : centAmount
  return `${formatter.format(cents / 100)} TL`
}

export function formatTurkeyTime(ms: number): string {
  const local = inTurkey(ms)
  const hours = String(local.getUTCHours()).padStart(2, '0')
  const minutes = String(local.getUTCMinutes()).padStart(2, '0')
  return `${local.getUTCDate()} ${MONTHS[local.getUTCMonth()]} ${hours}:${minutes}`
}

function isTrackedSite(site: string): site is Site {
  return (SITES as readonly string[]).includes(site)
}

export function siteName(site: string): string {
  return isTrackedSite(site) ? SITE_NAMES[site] : site.charAt(0).toLocaleUpperCase('tr-TR') + site.slice(1)
}

function sellerText(offer: Offer): string {
  return offer.seller_score === null ? offer.seller : `${offer.seller} (${scoreAmount.format(offer.seller_score)})`
}

function priceWithBasis(offer: Offer): string {
  const basisNote = BASIS_NOTES[offer.basis]
  return basisNote ? `${formatTl(offer.effective)} (${basisNote})` : formatTl(offer.effective)
}

function offerSummary(offer: Offer): string {
  return `${priceWithBasis(offer)}, ${offer.color}, satıcı ${sellerText(offer)}`
}

function lowSummary(low: AllTimeLow): string {
  return `${formatTl(low.price)}, ${siteName(low.site)}, ${low.color}, satıcı ${low.seller} (${formatTurkeyTime(low.at)})`
}

export function dealMail(deal: Deal, runUrl: string | null): MailText {
  const { best, previousLow } = deal
  const text = [
    best.url,
    '',
    `Yeni en düşük fiyat: ${siteName(best.site)}, ${offerSummary(best)}`,
    `Önceki en düşük: ${lowSummary(previousLow)}`,
    `Fark: ${formatTl(previousLow.price - best.effective)} daha ucuz`,
    '',
    'En ucuz teklifler:',
    ...deal.top.flatMap((offer, index) => [
      `${index + 1}. ${siteName(offer.site)}, ${offerSummary(offer)}`,
      `   ${offer.url}`,
    ]),
    ...(best.stock_hint ? ['', `Stok: ${best.stock_hint}`] : []),
    ...(best.notes.length ? ['', 'Notlar:', ...best.notes.map((note) => `- ${note}`)] : []),
    ...(deal.missingSites.length
      ? ['', `Bu turda veri gelmeyen siteler: ${deal.missingSites.map((site) => SITE_NAMES[site]).join(', ')}`]
      : []),
    ...(runUrl ? ['', `Çalıştırma: ${runUrl}`] : []),
  ]
  return {
    subject: `${PRODUCT_NAME}: ${formatTl(best.effective)}, yeni en düşük fiyat (${siteName(best.site)}, ${best.color})`,
    text: text.join('\n'),
  }
}
