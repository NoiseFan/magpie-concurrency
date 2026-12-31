import { startService } from './service.js'

export default async function concurrency(_input, options) {
  await startService(Number(options?.port ?? 34671), process.env.MAGPIE_ADDR || '127.0.0.1:3425')
  return {}
}
