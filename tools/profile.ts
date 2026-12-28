import { monitorEventLoopDelay } from 'node:perf_hooks'
const delay = monitorEventLoopDelay({ resolution: 5 })
const initial = process.cpuUsage(),
  start = performance.now()
delay.enable()
process.once('message', () => {
  const elapsed = performance.now() - start
  const { system, user } = process.cpuUsage(initial)
  process.send?.({
    ms: elapsed,
    cpu: (100 * (system + user)) / (elapsed * 1000),
    rssMiB: process.resourceUsage().maxRSS / 1024,
    samples: delay.count,
    event95: delay.percentile(95) / 1e6,
    event99: delay.percentile(99) / 1e6,
    longest: delay.max / 1e6,
  })
})
