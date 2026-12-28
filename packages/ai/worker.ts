import { parentPort } from 'node:worker_threads'
import { decide } from './index.ts'
import type { Seat } from '../match/index.ts'
parentPort!.on('message', (view: Seat) =>
  parentPort!.postMessage(decide(view, true)),
)
