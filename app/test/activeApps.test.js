import { describe, it, expect } from 'vitest'
import { isActiveApp } from '../src/shared.jsx'

// The sidebar's Pipeline badge and Pipeline's "Active" filter both use isActiveApp, so they
// can't disagree (they did: the badge counted untriaged job-board rows the list hides).
describe('isActiveApp', () => {
  it('counts open stages, including a triaged wishlist row', () => {
    expect(isActiveApp({ stage: 'Applied' })).toBe(true)
    expect(isActiveApp({ stage: 'Offer' })).toBe(true)
    expect(isActiveApp({ stage: 'Wishlist', triage: 'Applying' })).toBe(true)
  })

  it('leaves out terminal stages', () => {
    expect(isActiveApp({ stage: 'Rejected' })).toBe(false)
    expect(isActiveApp({ stage: 'Accepted' })).toBe(false)
  })

  it('leaves out untriaged and passed job-board rows', () => {
    expect(isActiveApp({ stage: 'Wishlist', triage: 'Needs Review' })).toBe(false)
    expect(isActiveApp({ stage: 'Wishlist', triage: 'Pass' })).toBe(false)
  })
})
