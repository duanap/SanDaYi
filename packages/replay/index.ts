import { Match } from '../match/index.ts'
export function restore(record: ReturnType<Match['archive']>) {
  if (record.version !== 's10.1') throw Error('不兼容的规则版本')
  const match = new Match(record.config)
  for (const action of record.actions) match.submit(action)
  return match
}
