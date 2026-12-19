import { useState } from 'react'
import Button from './ui/Button.jsx'
import Input from './ui/Input.jsx'
import { INITIAL_CYCLE } from '../lib/recruitingCycle.js'

export default function RecruitingCycleSettings({ cycle, apps, onSave }) {
  const [ending, setEnding] = useState(false)
  const [acceptedId, setAcceptedId] = useState('')
  const [reminderText, setReminderText] = useState(cycle.reminder?.text || '')
  const [reminderDate, setReminderDate] = useState(cycle.reminder?.dueDate || '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)

  async function save(next) {
    setSaving(true)
    setError(null)
    try {
      await onSave(next)
      setEnding(false)
    } catch (e) {
      setError(e.message)
    } finally {
      setSaving(false)
    }
  }

  function endCycle(event) {
    event.preventDefault()
    const app = apps.find(a => a.id === acceptedId)
    return save({
      ...cycle,
      endedAt: new Date().toISOString(),
      accepted: app ? { company: app.company, role: app.role } : null,
    })
  }

  function saveReminder(event) {
    event.preventDefault()
    const text = reminderText.trim()
    const dueDate = reminderDate || null
    const same = cycle.reminder?.text === text && cycle.reminder?.dueDate === dueDate
    const reminder = same ? cycle.reminder : text ? { id: crypto.randomUUID(), text, dueDate } : null
    return save({ ...cycle, reminder })
  }

  return (
    <section className="bg-surface rounded-2xl border border-ink-100 p-5 space-y-3">
      <h3 className="text-sm font-semibold text-ink-900">Recruiting cycle</h3>
      {cycle.endedAt ? (
        <>
          <p className="text-xs text-ink-500">
            Cycle ended {new Date(cycle.endedAt).toLocaleDateString()}. Gmail scans and recruiting alerts are paused.
          </p>
          {cycle.accepted && <p className="text-sm text-ink-900">Accepted {cycle.accepted.company}{cycle.accepted.role ? ` · ${cycle.accepted.role}` : ''}</p>}
          <form onSubmit={saveReminder} className="space-y-2">
            <label htmlFor="onboarding-task" className="text-xs font-medium text-ink-700">Onboarding reminder</label>
            <p className="text-xs text-ink-500">Shown on Today. With push notifications enabled, you’ll also get one alert when it’s due.</p>
            <Input id="onboarding-task" placeholder="e.g. Complete background check" value={reminderText} maxLength={160}
              onChange={event => setReminderText(event.target.value)} />
            <div className="flex flex-wrap gap-2 items-center">
              <Input aria-label="Reminder due date" type="date" value={reminderDate} className="w-auto"
                onChange={event => setReminderDate(event.target.value)} />
              <Button size="sm" variant="secondary" type="submit" disabled={saving}>Save reminder</Button>
              {cycle.reminder && <Button size="sm" variant="ghost" type="button" disabled={saving} onClick={() => {
                setReminderText(''); setReminderDate(''); save({ ...cycle, reminder: null })
              }}>Clear reminder</Button>}
            </div>
          </form>
          <Button size="sm" variant="secondary" disabled={saving} onClick={() => {
            const { startedAt, endedAt, accepted } = cycle
            save({ ...INITIAL_CYCLE, startedAt: new Date().toISOString(),
              history: [...cycle.history, { startedAt, endedAt, accepted }] })
          }}>Start a new cycle</Button>
        </>
      ) : ending ? (
        <form onSubmit={endCycle} className="space-y-3">
          <p className="text-xs text-ink-500">Pause Gmail scans and recruiting alerts. You can still find this cycle in Pipeline.</p>
          <label className="block text-xs text-ink-700">
            Accepted offer (optional)
            <select className="mt-1 w-full bg-surface border border-ink-100 rounded-lg px-2 py-1.5 text-sm"
              value={acceptedId} onChange={event => setAcceptedId(event.target.value)}>
              <option value="">Skip</option>
              {apps.filter(app => ['Offer', 'Accepted'].includes(app.stage)).map(app => (
                <option key={app.id} value={app.id}>{app.company}{app.role ? ` · ${app.role}` : ''}</option>
              ))}
            </select>
          </label>
          <div className="flex gap-2">
            <Button size="sm" type="submit" disabled={saving}>End recruiting cycle</Button>
            <Button size="sm" variant="ghost" disabled={saving} onClick={() => setEnding(false)}>Cancel</Button>
          </div>
        </form>
      ) : (
        <Button size="sm" variant="secondary" onClick={() => setEnding(true)}>I’m done recruiting</Button>
      )}
      {saving && <p role="status" className="text-xs text-ink-500">Saving…</p>}
      {error && <p role="alert" className="text-xs text-danger-600">{error}</p>}
    </section>
  )
}
