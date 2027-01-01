import { runNative, defaultDir } from '../src/platform.mjs'
try {
  console.log({ ...await runNative(process.argv.includes('--prepare') ? 'prepare' : 'check'), defaultDir })
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
