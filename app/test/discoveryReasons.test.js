import { describe, it, expect } from 'vitest'
import { discoveryScore } from '../src/lib/discovery.js'

describe('discoveryScore coverage reason', () => {
  const at = role => [{ name: 'Someone Known', company: 'Acme', role }]

  it('uses "an" before a vowel ("an Engineer", not "a Engineer")', () => {
    const { reasons } = discoveryScore({ name: 'New Person', title: 'Software Engineer', company: 'Acme' }, undefined, at('Software Engineer'))
    expect(reasons).toContain('You already know an Engineer here')
  })

  it('keeps "a" before a consonant', () => {
    const { reasons } = discoveryScore({ name: 'New Person', title: 'University Recruiter', company: 'Acme' }, undefined, at('Technical Recruiter'))
    expect(reasons).toContain('You already know a Recruiter here')
  })

  it('never says "a Other"', () => {
    const { reasons } = discoveryScore({ name: 'New Person', title: 'Chef', company: 'Acme' }, undefined, at('Chef'))
    expect(reasons.join(' ')).not.toMatch(/a Other/)
  })
})
