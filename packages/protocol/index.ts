import { z } from 'zod'
import { pack, suits } from '../cards/index.ts'
const cards = z.array(z.enum(pack)).min(1).max(21)
export const entry = z.object({
  alias: z.string().trim().min(1).max(10),
  invite: z
    .string()
    .regex(/^[A-Z0-9]{6}$/)
    .optional(),
  size: z.union([z.literal(4), z.literal(5)]),
  stake: z.number().int().positive().max(100),
})
export const request = z.object({
  v: z.literal('s1'),
  key: z.uuid(),
  table: z.string().length(6),
  game: z.number().int(),
  revision: z.number().int(),
  body: z.union([
    z.object({
      kind: z.enum([
        'prepare',
        'robots',
        'start',
        'back',
        'suspend',
        'trust',
        'exit',
        'dismiss',
      ]),
    }),
    z.object({ kind: z.literal('kick'), index: z.int().min(0).max(4) }),
    z.object({ kind: z.literal('host'), index: z.int().min(0).max(4) }),
    z.object({
      kind: z.literal('bid'),
      amount: z.union([z.int(), z.literal('pass')]),
    }),
    z.object({ kind: z.literal('declare'), major: z.enum([...suits, 'NT']) }),
    z.object({ kind: z.enum(['take', 'offer']), yes: z.boolean() }),
    z.object({ kind: z.enum(['play', 'put']), cards }),
  ]),
})
export type Request = z.infer<typeof request>
