import { INITIAL_CYCLE, RECRUITING_CYCLE_KEY } from '../../src/lib/recruitingCycle.js'

export async function recruitingCycleFor(db, userId) {
  const { data, error } = await db.from('user_settings').select('value')
    .eq('user_id', userId).eq('key', RECRUITING_CYCLE_KEY).maybeSingle()
  if (error) throw new Error(`Read recruiting cycle: ${error.message}`)
  return data?.value || INITIAL_CYCLE
}

export function sinceCycleStart(query, cycle, field = 'created_at') {
  return cycle.startedAt ? query.gte(field, cycle.startedAt) : query
}

// A unique key makes the first claim win across threads, mailboxes and concurrent scans.
export async function claimRecruitingAlert(db, userId, key) {
  const { data, error } = await db.from('recruiting_alerts')
    .upsert({ user_id: userId, alert_key: key }, { onConflict: 'user_id,alert_key', ignoreDuplicates: true })
    .select('alert_key')
  if (error) throw new Error(`Claim recruiting alert: ${error.message}`)
  return Boolean(data?.length)
}
