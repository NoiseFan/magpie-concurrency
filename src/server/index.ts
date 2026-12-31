import { env } from 'node:process'
import { startService } from './service.js'

export default async function concurrency(_input: unknown, options?: { port?: unknown }) {
  await startService(Number(options?.port ?? 34671), env.MAGPIE_ADDR || '127.0.0.1:3425')
  return {}
}
