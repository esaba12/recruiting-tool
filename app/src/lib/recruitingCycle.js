export const RECRUITING_CYCLE_KEY = 'recruiting_cycle'
export const INITIAL_CYCLE = { startedAt: null, endedAt: null, accepted: null, history: [], reminder: null }

export function belongsToCycle(createdAt, cycle) {
  return (!cycle.startedAt || new Date(createdAt).getTime() >= Date.parse(cycle.startedAt)) &&
    (!cycle.endedAt || new Date(createdAt).getTime() < Date.parse(cycle.endedAt))
}
