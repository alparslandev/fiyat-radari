import type { Env } from './env'

export const USER_AGENT = 'fiyat-radari/1.0'

const RESEND_ENDPOINT = 'https://api.resend.com/emails'
const REQUEST_TIMEOUT_MS = 10_000
const DEFAULT_RETRY_DELAY_MS = 1_000
const MAX_RETRY_DELAY_MS = 5_000

export interface Mail {
  subject: string
  text: string
  idempotencyKey: string
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function retryDelayMs(response: Response): number {
  const header = response.headers.get('Retry-After')
  const seconds = header === null ? Number.NaN : Number(header)
  if (!Number.isFinite(seconds) || seconds < 0) return DEFAULT_RETRY_DELAY_MS
  return Math.min(seconds * 1000, MAX_RETRY_DELAY_MS)
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function worthRetrying(status: number): boolean {
  return status === 429 || status >= 500
}

function parseEmailSender(raw: string): EmailAddress | string {
  const match = /^(.*?)\s*<([^>]+)>$/.exec(raw.trim())
  return match && match[1].trim()
    ? { name: match[1].trim(), email: match[2].trim() }
    : raw.trim()
}

export function mailRecipients(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(',')
    .map((address) => address.trim())
    .filter(Boolean)
}

async function sendThroughBinding(email: SendEmail, from: string, to: string, mail: Mail, position: number): Promise<boolean> {
  try {
    await email.send({ from: parseEmailSender(from), to, subject: mail.subject, text: mail.text })
    return true
  } catch (error) {
    console.error(`[mail] Cloudflare Email gönderim hatası, alıcı ${position} (${errorMessage(error)}): ${mail.subject}`)
    return false
  }
}

export async function sendMail(env: Env, mail: Mail): Promise<boolean> {
  const recipients = mailRecipients(env.MAIL_TO)
  if (env.EMAIL && recipients.length > 0 && env.MAIL_FROM) {
    const email = env.EMAIL
    const from = env.MAIL_FROM
    const delivered = await Promise.all(recipients.map((to, index) => sendThroughBinding(email, from, to, mail, index + 1)))
    return delivered.some(Boolean)
  }
  if (!env.RESEND_API_KEY || recipients.length === 0 || !env.MAIL_FROM) {
    console.warn(`[mail] RESEND_API_KEY, MAIL_TO veya MAIL_FROM tanımlı değil, e-posta atlandı: ${mail.subject}`)
    return false
  }
  const init = {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
      'User-Agent': USER_AGENT,
      'Idempotency-Key': mail.idempotencyKey,
    },
    body: JSON.stringify({ from: env.MAIL_FROM, to: recipients, subject: mail.subject, text: mail.text }),
  }
  try {
    const first = await fetch(RESEND_ENDPOINT, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
    if (first.ok) return true
    if (!worthRetrying(first.status)) {
      console.error(`[mail] Resend gönderimi başarısız (${first.status}): ${mail.subject}`)
      return false
    }
    const delay = retryDelayMs(first)
    console.warn(`[mail] Resend ${first.status} döndü, ${delay} ms sonra yeniden denenecek: ${mail.subject}`)
    await wait(delay)
    const second = await fetch(RESEND_ENDPOINT, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
    if (second.ok) return true
    console.error(`[mail] Resend yeniden denemede de başarısız (${second.status}): ${mail.subject}`)
    return false
  } catch (error) {
    console.error(`[mail] Resend gönderim hatası (${errorMessage(error)}): ${mail.subject}`)
    return false
  }
}
