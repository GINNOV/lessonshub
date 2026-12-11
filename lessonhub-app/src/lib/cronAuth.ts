import { timingSafeEqual } from 'node:crypto'
import type { NextRequest } from 'next/server'

export function isAuthorizedCronRequest(request: NextRequest) {
  const configuredSecret = process.env.CRON_SECRET
  const authHeader = request.headers.get('authorization')
  if (!configuredSecret || !authHeader) return false

  const expected = Buffer.from(`Bearer ${configuredSecret}`)
  const provided = Buffer.from(authHeader)
  return expected.length === provided.length && timingSafeEqual(expected, provided)
}
