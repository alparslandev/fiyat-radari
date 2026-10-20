import { describe, expect, test } from 'bun:test'
import { dealMail, formatTl, formatTurkeyTime, siteName } from '../src/messages'
import type { AllTimeLow, Deal } from '../src/rule'
import { offer } from './support'

const EM_DASH = String.fromCharCode(0x2014)
const EN_DASH = String.fromCharCode(0x2013)

const best = offer({
  key: 'trendyol:985256847:968',
  color: 'Kozmik Turuncu',
  seller_score: 9.3,
  price: 103_000,
  effective: 101_499,
  basis: 'kupon',
  notes: ['Plus ile 100.999 TL'],
  stock_hint: 'Stokta sadece 6 adet kaldı.',
})
const runnerUp = offer({
  key: 'amazon:B0FQTEST17:1',
  site: 'amazon',
  seller: 'Amazon',
  seller_score: null,
  effective: 103_869,
  basis: 'prime',
})
const third = offer({ key: 'trendyol:985256847:970', color: 'Lacivert', effective: 104_250.5, basis: 'sepette' })
const previousLow: AllTimeLow = {
  price: 102_222.12,
  site: 'hepsiburada',
  color: 'Kozmik Turuncu',
  seller: 'MARTEKNOLOJİ',
  at: Date.parse('2026-10-13T10:47:09Z'),
}
const deal: Deal = { best, previousLow, top: [best, runnerUp, third], missingSites: [] }
const RUN_URL = 'https://github.com/alparslandev/fiyat-radari/actions/runs/123'

describe('formatting', () => {
  test('formats lira amounts the Turkish way', () => {
    expect(formatTl(105913.12)).toBe('105.913,12 TL')
    expect(formatTl(103869)).toBe('103.869 TL')
    expect(formatTl(104999.9)).toBe('104.999,90 TL')
    expect(formatTl(3401)).toBe('3.401 TL')
    expect(formatTl(99.999)).toBe('100 TL')
  })

  test('formats dates in Turkey time', () => {
    expect(formatTurkeyTime(Date.parse('2026-10-09T11:05:00Z'))).toBe('9 Eki 14:05')
    expect(formatTurkeyTime(Date.parse('2026-10-31T21:30:00Z'))).toBe('1 Kas 00:30')
    expect(formatTurkeyTime(Date.parse('2026-08-15T09:07:00Z'))).toBe('15 Ağu 12:07')
  })

  test('names tracked sites and capitalises a site that is no longer tracked', () => {
    expect(siteName('trendyol')).toBe('Trendyol')
    expect(siteName('amazon')).toBe('Amazon')
    expect(siteName('hepsiburada')).toBe('Hepsiburada')
  })
})

describe('new all-time low mail', () => {
  test('subject and body', () => {
    const mail = dealMail(deal, RUN_URL)
    expect(mail.subject).toBe('iPhone 17 Pro 256 GB: 101.499 TL, yeni en düşük fiyat (Trendyol, Kozmik Turuncu)')
    expect(mail.text.split('\n')).toEqual([
      best.url,
      '',
      'Yeni en düşük fiyat: Trendyol, 101.499 TL (kuponla), Kozmik Turuncu, satıcı Trendyol (9,3)',
      'Önceki en düşük: 102.222,12 TL, Hepsiburada, Kozmik Turuncu, satıcı MARTEKNOLOJİ (13 Eki 13:47)',
      'Fark: 723,12 TL daha ucuz',
      '',
      'En ucuz teklifler:',
      '1. Trendyol, 101.499 TL (kuponla), Kozmik Turuncu, satıcı Trendyol (9,3)',
      `   ${best.url}`,
      '2. Amazon, 103.869 TL (Prime fiyatı), Gümüş, satıcı Amazon',
      `   ${runnerUp.url}`,
      '3. Trendyol, 104.250,50 TL (sepette), Lacivert, satıcı Trendyol (9,3)',
      `   ${third.url}`,
      '',
      'Stok: Stokta sadece 6 adet kaldı.',
      '',
      'Notlar:',
      '- Plus ile 100.999 TL',
      '',
      `Çalıştırma: ${RUN_URL}`,
    ])
  })

  test('mentions sites without data and skips empty sections', () => {
    const plain = offer({ effective: 102_000 })
    const mail = dealMail({ best: plain, previousLow, top: [plain], missingSites: ['amazon'] }, null)
    const lines = mail.text.split('\n')
    expect(lines).toContain('Bu turda veri gelmeyen siteler: Amazon')
    expect(lines.some((line) => line.startsWith('Stok:') || line.startsWith('Notlar:') || line.startsWith('Çalıştırma:'))).toBe(false)
  })
})

test('the mail never contains an em dash or an en dash', () => {
  const outputs = [dealMail(deal, RUN_URL), dealMail({ ...deal, missingSites: ['amazon'] }, null)].flatMap((mail) => [
    mail.subject,
    mail.text,
  ])
  for (const output of outputs) {
    expect(output).not.toContain(EM_DASH)
    expect(output).not.toContain(EN_DASH)
  }
})
