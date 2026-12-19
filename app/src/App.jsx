import { belongsToCycle, INITIAL_CYCLE, RECRUITING_CYCLE_KEY } from './lib/recruitingCycle.js'
import { useState, useEffect, useRef, useMemo, useCallback, lazy, Suspense } from 'react'
import { fetchContacts, fetchApplications, fetchInteractions, fetchCalls, fetchContactRelationships, fetchActionItems, getUserSetting, setUserSetting, setDemoData } from './db.js'
import { researchOaDeadlines } from './lib/oaResearch.js'
import { useAuth } from './lib/AuthContext.jsx'
import useApplicationsLive from './lib/useApplicationsLive.js'
import useEventIngest from './lib/useEventIngest.js'
import useRecruitingEvents from './lib/useRecruitingEvents.js'
import useEventCalendarSync from './lib/useEventCalendarSync.js'
import { useTargetCompanies } from './lib/useTargetCompanies.js'
import LoginPage from './components/LoginPage.jsx'
import LandingPage from './components/LandingPage.jsx'
import { EmptyState } from './shared.jsx'
import AppShell from './components/layout/AppShell.jsx'
import SidePanel from './components/ui/SidePanel.jsx'
import ContactPanelBody from './components/panels/ContactPanelBody.jsx'
import QuickAddContactModal from './components/QuickAddContactModal.jsx'
import LogInteractionModal from './components/LogInteractionModal.jsx'
import ContactCards from './components/ContactCards.jsx'
import useMediaQuery from './lib/useMediaQuery.js'
import { logMetWithContact } from './lib/quickLog.js'
import { pipelineViewsFor } from './components/pipelineViews.js'
import { enableDemoStorage } from './lib/scopedStorage.js'
import TodayTab from './components/TodayTab.jsx'
import { buildThreads } from './lib/inbox.js'
import useLearning from './lib/learning/useLearning.js'
import NotFoundPage from './components/NotFoundPage.jsx'
import FeedbackHost from './components/onboarding/FeedbackHost.jsx'
import { needsOnboarding } from './lib/onboarding.js'
import { useKeysReady } from './lib/useKeyStatus.js'
import { NAV_ITEMS } from './components/layout/Sidebar.jsx'
import useTodayAttention from './lib/useTodayAttention.js'
import { Table2, Share2, Waypoints } from 'lucide-react'
import NetworkingFlowPanel from './components/NetworkingFlowPanel.jsx'
import { NetworkCharts } from './components/charts/ActivityCharts.jsx'
import DelayedFallback from './components/ui/DelayedFallback.jsx'
import { preloadCharts } from './components/charts/lazy.jsx'

// ── Lazy tabs (v1.3 spec 09) ─────────────────────────────────────────────────────
// Today is the landing tab and stays in the entry chunk; every other tab (and the
// Network graph view) loads on first open. Once the app is idle after its first
// load, prefetchTabs() warms all of them so later switches don't wait on the network.
const TAB_CHUNKS = {
  pipeline: () => import('./components/PipelineTab.jsx'),
  inbox:    () => import('./components/InboxTab.jsx'),
  grow:     () => import('./components/GrowTab.jsx'),
  learn:    () => import('./components/LearnTab.jsx'),
  calendar: () => import('./components/CalendarTab.jsx'),
  settings: () => import('./components/SettingsTab.jsx'),
  graph:    () => import('./components/NetworkGraphTab.jsx'),
  contactsTable: () => import('./components/ContactsTable.jsx'), // @tanstack/table
}
const PipelineTab     = lazy(TAB_CHUNKS.pipeline)
const InboxTab        = lazy(TAB_CHUNKS.inbox)
const GrowTab         = lazy(TAB_CHUNKS.grow)
const LearnTab        = lazy(TAB_CHUNKS.learn)
const CalendarTab     = lazy(TAB_CHUNKS.calendar)
const SettingsTab     = lazy(TAB_CHUNKS.settings)
const NetworkGraphTab = lazy(TAB_CHUNKS.graph)
const ContactsTable   = lazy(TAB_CHUNKS.contactsTable)
// Open-on-demand modals and the new-user wizard: most sessions never render them.
const AddToCalendarModal = lazy(() => import('./components/AddToCalendarModal.jsx'))
const QuickScheduleModal = lazy(() => import('./components/QuickScheduleModal.jsx'))
const ImportModal = lazy(() => import('./components/import/ImportPanel.jsx'))
const QuickCaptureModal  = lazy(() => import('./components/QuickCaptureModal.jsx'))
const OnboardingWizard   = lazy(() => import('./components/onboarding/OnboardingWizard.jsx'))

let prefetched = false
function usePrefetchTabs(ready) {
  useEffect(() => {
    if (!ready || prefetched) return
    const idle = window.requestIdleCallback || (cb => setTimeout(cb, 1500))
    const cancel = window.cancelIdleCallback || clearTimeout
    const id = idle(() => {
      prefetched = true
      // A failed prefetch is harmless: lazy() retries the import on first open.
      Object.values(TAB_CHUNKS).forEach(load => load().catch(() => {}))
      preloadCharts().catch(() => {})
    })
    return () => cancel(id)
  }, [ready])
}

// ── Network Tab ───────────────────────────────────────────────────────────────

const NETWORK_VIEWS = [
  { key: 'table',    label: 'People',   icon: Table2 },
  { key: 'graph',    label: 'Graph',    icon: Share2 },
  { key: 'flow',     label: 'Flow',     icon: Waypoints },
]

function NetworkTab({ contacts, apps, interactions, calls = [], contactRelationships = [], onRefresh, onRefreshRelationships, initialView = 'table', views = NETWORK_VIEWS }) {
  const [filter, setFilter]   = useState('ALL')
  const [search, setSearch]   = useState('')
  const [view, setView]       = useState(initialView) // 'table' | 'graph' | 'flow'
  const isWide = useMediaQuery('(min-width: 768px)') // the table below md scrolls sideways, so phones get cards
  const [editing, setEditing] = useState(null)   // contact object | 'new' | null
  const [logOpen, setLogOpen] = useState(false)
  const [quickAddOpen, setQuickAddOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const importedRef = useRef(false)

  const filtered = contacts
    .filter(c => {
      if (filter !== 'ALL' && c.status !== filter) return false
      if (search) {
        const q = search.toLowerCase()
        if (![c.name, c.company, c.role, c.email].some(f => f?.toLowerCase().includes(q))) return false
      }
      return true
    })
    .sort((a, b) => {
      const u = { HIGH: 0, MED: 1, LOW: 2 }
      if (u[a.urgency] !== u[b.urgency]) return (u[a.urgency] ?? 2) - (u[b.urgency] ?? 2)
      if (a.followUpDate && b.followUpDate) return new Date(a.followUpDate) - new Date(b.followUpDate)
      return 0
    })

  const statuses = ['ALL', '🟢 Warm', '🟡 Cooling', '🔴 Cold', '⭐ Champion', '✅ Closed']

  async function handleMet(contact) {
    await logMetWithContact(contact)
    onRefresh()
  }

  return (
    <div>
      <div className="flex gap-2 mb-4 flex-wrap items-center">
        {statuses.map(s => (
          <button key={s} onClick={() => setFilter(s)}
            className={`px-3 py-1 rounded-full text-xs font-medium border transition-colors ${filter === s
              ? 'bg-accent-600 text-on-accent border-accent-600'
              : 'bg-surface text-ink-600 border-ink-200 hover:border-accent-300'}`}>
            {s === 'ALL' ? `All (${contacts.length})` : s}
          </button>
        ))}
        <input value={search} onChange={e => setSearch(e.target.value)}
          placeholder="Search..."
          className="px-3 py-1 border border-ink-200 rounded-full text-xs focus:outline-none focus:border-accent-400 w-44" />
        <div className="ml-auto flex items-center gap-2 flex-wrap justify-end min-w-0 max-w-full">
          <div className="flex max-w-full overflow-x-auto border border-ink-200 rounded-full text-xs font-medium">
            {views.map(v => (
              <button key={v.key} onClick={() => setView(v.key)}
                className={`shrink-0 whitespace-nowrap px-3 py-1 flex items-center gap-1.5 transition-colors ${view === v.key ? 'bg-ink-900 text-on-fill' : 'bg-surface text-ink-500 hover:bg-ink-50'}`}>
                <v.icon size={13} strokeWidth={2.25} />
                {v.label}
              </button>
            ))}
          </div>
          <button onClick={() => setImportOpen(true)}
            className="px-3 py-1 bg-surface border border-ink-200 rounded-full text-xs font-medium text-ink-600 hover:border-accent-300 whitespace-nowrap">
            Import LinkedIn
          </button>
          <button onClick={() => setLogOpen(true)}
            className="px-3 py-1 bg-surface border border-ink-200 rounded-full text-xs font-medium text-ink-600 hover:border-accent-300 whitespace-nowrap">
            + Log Interaction
          </button>
          <button onClick={() => setQuickAddOpen(true)}
            className="px-3 py-1 bg-accent-600 text-on-accent rounded-full text-xs font-medium hover:bg-accent-700 whitespace-nowrap">
            + Contact
          </button>
        </div>
      </div>

      <Suspense fallback={<DelayedFallback />}>
      {view === 'flow'
        ? (
          <div className="bg-surface rounded-md p-4 border border-ink-200">
            <h2 className="text-sm font-semibold text-ink-700 mb-3">Where Networking Went</h2>
            <NetworkingFlowPanel contacts={contacts} interactions={interactions} calls={calls} height={320} onOpenContact={c => setEditing(c)} />
            <NetworkCharts contacts={contacts} interactions={interactions} />
          </div>
        )
        : view === 'graph'
        ? <NetworkGraphTab contacts={contacts} contactRelationships={contactRelationships} />
        : filtered.length === 0
        ? <EmptyState msg={contacts.length === 0 ? 'No contacts yet — the email pipeline will add them as recruiting emails come in.' : 'No contacts match this filter.'} />
        : isWide
        ? <ContactsTable contacts={filtered} onEdit={c => setEditing(c)} onMet={handleMet} />
        : <ContactCards contacts={filtered} onEdit={c => setEditing(c)} onMet={handleMet} />}
      </Suspense>

      <SidePanel open={!!editing} onClose={() => setEditing(null)}>
        {editing && (
          <ContactPanelBody
            contact={editing === 'new' ? null : editing}
            contacts={contacts}
            interactions={interactions}
            contactRelationships={contactRelationships}
            onClose={() => setEditing(null)}
            onSaved={() => { setEditing(null); onRefresh() }}
            onRefreshRelationships={onRefreshRelationships}
          />
        )}
      </SidePanel>

      {logOpen && (
        <LogInteractionModal
          contacts={contacts}
          onClose={() => setLogOpen(false)}
          onSaved={() => { setLogOpen(false); onRefresh() }}
        />
      )}

      {quickAddOpen && (
        <QuickAddContactModal
          contacts={contacts}
          onClose={() => setQuickAddOpen(false)}
          onSaved={() => { setQuickAddOpen(false); onRefresh() }}
        />
      )}
      {importOpen && (
        <Suspense fallback={null}>
          {/* Refresh on close, not on import: onRefresh is the full load(), which unmounts this
              tab and would take the "Added N" confirmation with it. */}
          <ImportModal kind="linkedin" contacts={contacts} onImported={() => { importedRef.current = true }}
            onClose={() => { setImportOpen(false); if (importedRef.current) { importedRef.current = false; onRefresh() } }} />
        </Suspense>
      )}
    </div>
  )
}

// ── Root ──────────────────────────────────────────────────────────────────────

// authMode is set on /login and /signup. Signed out, those show the form and "/" shows the
// landing page; signed in, they fold back to "/" so the URL matches the dashboard.
function AuthGate({ authMode, children }) {
  const { user, profile, loading, profileLoading } = useAuth()
  useEffect(() => {
    if (user && authMode) window.history.replaceState(null, '', '/')
  }, [user, authMode])
  if (loading || profileLoading) {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center">
        <p className="text-sm text-ink-400">Loading...</p>
      </div>
    )
  }
  if (!user) return authMode ? <LoginPage initialMode={authMode} /> : <LandingPage />
  if (needsOnboarding(profile)) return <Suspense fallback={<DelayedFallback />}><OnboardingWizard /></Suspense>
  return children
}

// The active tab lives in the URL hash (#pipeline) and sessionStorage, so a reload, a
// remount, or an OAuth round trip (Connect Calendar/Gmail redirect back to `/`) lands you
// on the tab you were on instead of Today. Opening Settings remembers the tab you came
// from; saving in Settings (or its Back link) returns you there.
const TAB_IDS = new Set([...NAV_ITEMS.map(i => i.id), 'settings'])
const TAB_KEY = 'rec_tab'
const RETURN_TAB_KEY = 'rec_settings_return_tab'
function storedTab(key) {
  try { const v = sessionStorage.getItem(key); return TAB_IDS.has(v) ? v : null } catch { return null }
}
function storeTab(key, value) {
  try { sessionStorage.setItem(key, value) } catch { /* private mode etc. — URL hash still works */ }
}
function hashTab() {
  const h = window.location.hash.slice(1)
  return TAB_IDS.has(h) ? h : null
}

function AppInner() {
  const [tab, setTabState]      = useState(() => hashTab() || storedTab(TAB_KEY) || 'today')
  const [settingsReturnTab, setSettingsReturnTab] = useState(() => storedTab(RETURN_TAB_KEY) || 'today')
  const tabRef = useRef(tab)
  tabRef.current = tab
  const setTab = useCallback(next => {
    const prev = tabRef.current
    if (!TAB_IDS.has(next) || next === prev) return
    if (next === 'settings') setSettingsReturnTab(prev)
    setTabState(next)
    window.history.pushState(null, '', `#${next}`)
  }, [])
  useEffect(() => { storeTab(TAB_KEY, tab) }, [tab])
  useEffect(() => { storeTab(RETURN_TAB_KEY, settingsReturnTab) }, [settingsReturnTab])
  // Reflect a restored tab in the URL, and follow browser back/forward between tabs.
  useEffect(() => {
    if (hashTab() !== tabRef.current) window.history.replaceState(null, '', `#${tabRef.current}`)
    const onPop = () => { const h = hashTab(); if (h) setTabState(h) }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])
  const leaveSettings = useCallback(() => setTab(settingsReturnTab), [setTab, settingsReturnTab])
  // Deep links from outside the tab tree (e.g. NeedsKey's "add a key in Settings").
  useEffect(() => {
    const onNavigate = e => { if (e.detail?.tab) setTab(e.detail.tab) }
    window.addEventListener('rec:navigate', onNavigate)
    return () => window.removeEventListener('rec:navigate', onNavigate)
  }, [])
  const [networkInitialView, setNetworkInitialView] = useState('table')
  const [growFocusCompany, setGrowFocusCompany] = useState(null)
  // Deep-link into Grow's People section, pre-searching one company — shared by Pipeline's
  // and Today's "who could I meet here" panels so both land in the same place.
  const goFindPeople = company => {
    setGrowFocusCompany({ company, ts: Date.now() }); setTab('grow')
  }
  const [contacts, setContacts] = useState([])
  const [apps, setApps]         = useState([])
  const [cycle, setCycle] = useState(INITIAL_CYCLE)
  const cycleApps = useMemo(() => apps.filter(app => belongsToCycle(app.createdTime, cycle)), [apps, cycle])
  const currentApps = cycle.endedAt ? NO_APPLICATIONS : cycleApps
  const [interactions, setInteractions] = useState([])
  const [calls, setCalls]       = useState([])
  const [contactRelationships, setContactRelationships] = useState([])
  const [actionItems, setActionItems] = useState([])
  const [loading, setLoading]   = useState(true)
  const [error, setError]       = useState(null)
  const [lastLoaded, setLastLoaded] = useState(null)
  const [addEventOpen, setAddEventOpen] = useState(false)
  const [addScheduleOpen, setAddScheduleOpen] = useState(false)
  const [quickCaptureOpen, setQuickCaptureOpen] = useState(false)
  // Learn tab data lives here (not in LearnTab) so Today's Interview Prep section can read it.
  const learning = useLearning({ enabled: true })
  // Today's interview Prep (v1.5 spec 06): Learn opens with that company's prep in front.
  const [learnFocus, setLearnFocus] = useState(null)
  const openPrep = company => { setLearnFocus({ company, ts: Date.now() }); setTab('learn') }

  useEffect(() => { load() }, [])

  // Recruiting Events: hands-off daily pull of the school's feeds into the shared
  // pool (server-side cooldown means only the first open of the day at a campus
  // actually pulls). Lives here, not in CalendarTab, so it fires on any tab. A
  // successful pull bumps `eventsRefreshKey` so the pool hook below re-reads.
  const [eventsRefreshKey, setEventsRefreshKey] = useState(0)
  const { profile, user } = useAuth()
  // No campus → the server can only answer 400 "pick your campus", so don't ask daily.
  useEventIngest({ enabled: !!profile?.school_id, onIngested: () => setEventsRefreshKey(k => k + 1) })
  const { targets: targetCompanies } = useTargetCompanies()
  // Shared pool + this user's overlay; consumed by Today (attention sections) and
  // Calendar (Events view). Enrichment/relevance run inside the hook.
  const eventPool = useRecruitingEvents({
    enabled: !!profile?.school_id, profile, targets: targetCompanies, contacts, apps, refreshKey: eventsRefreshKey,
  })
  // Google Calendar push for the pool (dedicated "Recruiting" calendar) — auto-pushes
  // relevance-high events, reconciles Google-side deletes; exposes push/unpush to the UI.
  const eventCalendarSync = useEventCalendarSync({ pool: eventPool, enabled: !!profile?.school_id })
  // Today's lists, layout and snoozes, shared by Today and the sidebar badge (v1.5 spec 02).
  const currentItems = useMemo(() => cycle.endedAt ? [] : actionItems.filter(item => belongsToCycle(item.createdAt, cycle)), [actionItems, cycle])
  const todayAttention = useTodayAttention({ contacts, apps: currentApps, interactions, actionItems: currentItems, eventPool, profile })

  async function saveCycle(next) {
    await setUserSetting(RECRUITING_CYCLE_KEY, next)
    setCycle(next)
  }
  usePrefetchTabs(!loading)

  // Only the first load shows the full-screen loading state. Later refreshes (a row's
  // "Done", a saved edit) refetch in the background so the open tab isn't unmounted.
  const loadedOnceRef = useRef(false)
  const [refreshing, setRefreshing] = useState(false)
  async function load() {
    if (loadedOnceRef.current) setRefreshing(true); else setLoading(true)
    setError(null)
    try {
      const [c, a, i, cl, cr, ai, savedCycle] = await Promise.all([
        fetchContacts(), fetchApplications(), fetchInteractions(), fetchCalls(), fetchContactRelationships(),
        fetchActionItems(), getUserSetting(RECRUITING_CYCLE_KEY),
      ])
      setContacts(c); setApps(a); setInteractions(i); setCalls(cl); setContactRelationships(cr)
      setActionItems(ai)
      setCycle(savedCycle || INITIAL_CYCLE)
      setLastLoaded(new Date().toLocaleTimeString())
    } catch (e) { setError(e.message) }
    finally { loadedOnceRef.current = true; setLoading(false); setRefreshing(false) }
  }

  // Cloud-agent research fallback for OA due dates the email pipeline couldn't extract — see
  // lib/oaResearch.js. Runs whenever `apps` changes; researchOaDeadlines() itself filters down to
  // applications actually needing a (re)check, so most runs after the first are a fast no-op.
  // oaResearchRunningRef guards against overlapping runs when `apps` changes again (e.g. from
  // load() below) before a prior pass has finished; the effect naturally converges because a
  // completed pass stamps oaDueDate/oaResearchCheckedAt on every app it touched, so the next
  // pass's filter no longer matches them.
  const oaResearchRunningRef = useRef(false)
  const oaKeysReady = useKeysReady('ai', 'exa')
  useEffect(() => {
    if (loading || cycle.endedAt || !oaKeysReady || oaResearchRunningRef.current) return
    oaResearchRunningRef.current = true
    researchOaDeadlines(cycleApps)
      .then(count => { if (count > 0) load() })
      .catch(() => { /* fail-soft — OA due dates just stay unresolved until next load */ })
      .finally(() => { oaResearchRunningRef.current = false })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cycleApps, cycle.endedAt, oaKeysReady])

  // Narrower than load() on purpose: doesn't touch `loading`, which gates whether
  // NetworkTab (and the open record panel it may have open) is even mounted —
  // toggling it while a record is mid-edit would unmount and silently close it.
  async function refreshContactRelationships() {
    setContactRelationships(await fetchContactRelationships())
  }

  // Same reasoning for the Pipeline Sheet: an inline cell edit (or a live update from the
  // email pipeline) must not unmount the grid and lose the active cell / scroll position.
  async function refreshApps() {
    setApps(await fetchApplications())
  }
  async function refreshContacts() {
    setContacts(await fetchContacts())
  }
  useApplicationsLive({ userId: user?.id, onChange: refreshApps })
  // A Gmail "scan now" or an import outside a tab's own refresh (lib/gmailScan.js,
  // GettingStarted) → refetch what they write, without load()'s unmount.
  useEffect(() => {
    const onChanged = async () => {
      try {
        const [c, a, i, ai] = await Promise.all([fetchContacts(), fetchApplications(), fetchInteractions(), fetchActionItems()])
        setContacts(c); setApps(a); setInteractions(i); setActionItems(ai)
      } catch { /* the next full load picks it up */ }
    }
    window.addEventListener('rec:data-changed', onChanged)
    return () => window.removeEventListener('rec:data-changed', onChanged)
  }, [])

  const activeApps = currentApps.filter(a => !['Rejected','Accepted'].includes(a.stage))
  const todayCount = todayAttention.openCount

  const inboxUnread = useMemo(
    () => buildThreads({ interactions }).filter(t => t.unread).length, [interactions])

  const counts = {
    inbox: inboxUnread > 0 ? inboxUnread : null,
    network: contacts.length,
    pipeline: activeApps.length,
    today: todayCount > 0 ? todayCount : null,
  }

  return (
    <AppShell
      activeTab={tab}
      onTabChange={setTab}
      counts={counts}
      loading={loading || refreshing}
      lastLoaded={lastLoaded}
      onRefresh={load}
      onAddEvent={() => setAddEventOpen(true)}
      onAddSchedule={() => setAddScheduleOpen(true)}
      onQuickCapture={() => setQuickCaptureOpen(true)}
      error={error}
    >
      {loading && <EmptyState msg="Loading your data..." />}
      <Suspense fallback={<DelayedFallback />}>
      {!loading && tab === 'network'  && (
        <NetworkTab contacts={contacts} apps={apps} interactions={interactions} calls={calls} contactRelationships={contactRelationships} onRefresh={load}
          onRefreshRelationships={refreshContactRelationships}
          initialView={networkInitialView} />
      )}
      {!loading && tab === 'grow'     && (
        <GrowTab contacts={contacts} apps={apps} interactions={interactions} contactRelationships={contactRelationships} onRefresh={load}
          onRefreshRelationships={refreshContactRelationships} initialPeopleFocus={growFocusCompany} />
      )}
      {!loading && tab === 'pipeline' && (
        <CyclePipeline key={cycle.startedAt} cycle={cycle} cycleApps={cycleApps} apps={apps}
          contacts={contacts} interactions={interactions} relationships={contactRelationships} onRefresh={load}
          onFindPeople={goFindPeople} onRefreshRelationships={refreshContactRelationships}
          onRefreshApps={refreshApps} views={pipelineViewsFor(profile)} />
      )}
      {!loading && tab === 'today' && <CycleSummary cycle={cycle} onManage={() => setTab('settings')} />}
      {!loading && tab === 'today'    && <TodayTab attention={todayAttention} contacts={contacts} apps={currentApps} interactions={interactions} relationships={contactRelationships} onOpenPrep={openPrep} onFindPeople={goFindPeople} onRefresh={load} onRefreshRelationships={refreshContactRelationships} eventPool={eventPool} onOpenEvents={() => setTab('calendar')} />}
      {!loading && tab === 'inbox'    && (
        <InboxTab contacts={contacts} apps={apps} interactions={interactions} actionItems={actionItems} onRefresh={load} />
      )}
      {!loading && tab === 'learn'    && <LearnTab learning={learning} apps={apps} profile={profile} focusCompany={learnFocus} />}
      {!loading && tab === 'calendar' && <CalendarTab contacts={contacts} apps={apps} interactions={interactions} calls={calls} onRefresh={load} eventPool={eventPool} eventCalendarSync={eventCalendarSync} onRefreshContacts={refreshContacts} />}
      {tab === 'settings' && (
        <SettingsTab onDone={leaveSettings} cycle={cycle} cycleApps={cycleApps} onSaveCycle={saveCycle}
          returnLabel={NAV_ITEMS.find(i => i.id === settingsReturnTab)?.label || 'Today'} />
      )}
      </Suspense>

      <FeedbackHost />
      <Suspense fallback={null}>
      {addEventOpen && <AddToCalendarModal onClose={() => setAddEventOpen(false)} />}
      {addScheduleOpen && (
        <QuickScheduleModal
          contacts={contacts}
          onClose={() => setAddScheduleOpen(false)}
          onSaved={() => { setAddScheduleOpen(false); load() }}
        />
      )}
      {quickCaptureOpen && (
        <QuickCaptureModal
          contacts={contacts}
          apps={apps}
          onClose={() => setQuickCaptureOpen(false)}
          onSaved={load}
        />
      )}
      </Suspense>
    </AppShell>
  )
}

// ── Demo (public /demo route, no sign-in) ───────────────────────────────────────
//
// Reuses the exact same tab components as the real app — db.js's isDemoMode() branch
// (keyed off this same /demo path) means every fetch*/add*/update* call these components
// already make transparently reads/writes an in-memory seed dataset instead of Supabase,
// so nothing here needed forking into a separate "read-only" UI. Every tab is here. The
// signed-in-only surfaces run on seeds too: Grow's cached results and Job Boards' tracked
// boards come from scopedStorage's in-memory demo store, GitHub boards and Gmail/Calendar
// status from demo branches in github.js and lib/googleAuth.js. AI and Exa buttons are
// disabled (NeedsKey says "sign up"), and lib/keyStore.js assertKey() refuses any call that
// slips past, so /demo never reaches an auth-gated proxy.
// demoData.js is its own chunk: load it (and seed the in-memory storage that Grow and Job
// Boards read through lsGet) before anything calls db.js.
function DemoApp() {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    import('./demoData.js').then(mod => {
      setDemoData(mod)
      enableDemoStorage(mod.buildDemoStorage())
      setReady(true)
    })
  }, [])
  if (!ready) return <EmptyState msg="Loading the demo..." />
  return <DemoAppInner />
}

const NO_APPLICATIONS = []

function CyclePipeline({ apps, cycle, cycleApps, onRefreshApps, ...props }) {
  const [historyIndex, setHistoryIndex] = useState('')
  const viewedCycle = cycle.history[historyIndex]
  const selectedApps = historyIndex === 'all' ? apps : viewedCycle
    ? apps.filter(app => belongsToCycle(app.createdTime, viewedCycle))
    : cycleApps
  return (
    <>
      {!!cycle.history.length && (
        <label className="flex items-center gap-2 px-4 pt-3 text-xs text-ink-500">
          Recruiting cycle
          <select className="rounded-lg border border-ink-100 bg-surface p-1.5 text-ink-900"
            value={historyIndex} onChange={event => setHistoryIndex(event.target.value)}>
            <option value="">{cycle.endedAt ? 'Most recent cycle (ended)' : 'Current cycle'}</option>
            <option value="all">All applications</option>
            {cycle.history.map((entry, index) => (
              <option key={entry.endedAt} value={index}>
                Ended {new Date(entry.endedAt).toLocaleDateString()}{entry.accepted ? ` · ${entry.accepted.company}` : ''}
              </option>
            ))}
          </select>
        </label>
      )}
      <PipelineTab {...props} apps={selectedApps} jobBoardApps={apps} onRefreshApps={onRefreshApps} onImported={onRefreshApps} />
    </>
  )
}

function CycleSummary({ cycle, onManage }) {
  if (!cycle.endedAt && !cycle.reminder) return null
  const dueDate = cycle.reminder?.dueDate
  return (
    <div className="mx-4 mt-4 space-y-1 rounded-lg border border-ink-100 bg-surface p-3 text-sm text-ink-700">
      {cycle.endedAt && <p>Recruiting cycle ended{cycle.accepted ? ` · Accepted ${cycle.accepted.company}` : ''}.</p>}
      {cycle.reminder && <p>Onboarding reminder · {cycle.reminder.text}{dueDate ? ` · Due ${new Date(dueDate + 'T12:00:00').toLocaleDateString()}` : ''}</p>}
      <button className="text-xs text-accent-700 underline" onClick={onManage}>Manage recruiting cycle</button>
    </div>
  )
}

// The demo has no email action items; a stable [] keeps useTodayAttention's memo warm.
const NO_ACTION_ITEMS = []

function DemoAppInner() {
  const [tab, setTabState] = useState('today')
  const [settingsReturnTab, setSettingsReturnTab] = useState('today')
  const setTab = next => { if (next === 'settings') setSettingsReturnTab(tab); setTabState(next) }
  const [growFocusCompany, setGrowFocusCompany] = useState(null)
  const goFindPeople = company => { setGrowFocusCompany({ company, ts: Date.now() }); setTab('grow') }
  const [contacts, setContacts] = useState([])
  const [apps, setApps] = useState([])
  const [cycle, setCycle] = useState(INITIAL_CYCLE)
  const cycleApps = useMemo(() => apps.filter(app => belongsToCycle(app.createdTime, cycle)), [apps, cycle])
  const currentApps = cycle.endedAt ? NO_APPLICATIONS : cycleApps
  const [interactions, setInteractions] = useState([])
  const [contactRelationships, setContactRelationships] = useState([])
  const [learnFocus, setLearnFocus] = useState(null)
  const openPrep = company => { setLearnFocus({ company, ts: Date.now() }); setTab('learn') }
  const [loading, setLoading] = useState(true)
  const learning = useLearning({ enabled: true })
  // Recruiting events from demoData.js (db.js's demo branch). isDemo skips the AI
  // enrichment pass; there's no Google account, so no calendar sync hook.
  const eventPool = useRecruitingEvents({ enabled: true, isDemo: true, contacts, apps })
  const todayAttention = useTodayAttention({ contacts, apps: currentApps, interactions, actionItems: NO_ACTION_ITEMS, eventPool, profile: null })
  usePrefetchTabs(!loading)

  useEffect(() => { load() }, [])


  // See AppInner's load(): only the first load unmounts the tabs.
  const loadedOnceRef = useRef(false)
  const [refreshing, setRefreshing] = useState(false)
  async function load() {
    if (loadedOnceRef.current) setRefreshing(true); else setLoading(true)
    const [c, a, i, cr] = await Promise.all([fetchContacts(), fetchApplications(), fetchInteractions(), fetchContactRelationships()])
    setContacts(c); setApps(a); setInteractions(i); setContactRelationships(cr)
    loadedOnceRef.current = true; setLoading(false); setRefreshing(false)
  }

  // See AppInner's identical helper: avoids toggling `loading` (which would unmount
  // NetworkTab and close the open record panel mid-edit).
  async function refreshContactRelationships() {
    setContactRelationships(await fetchContactRelationships())
  }

  async function refreshApps() {
    setApps(await fetchApplications())
  }
  async function refreshContacts() {
    setContacts(await fetchContacts())
  }

  const activeApps = currentApps.filter(a => !['Rejected', 'Accepted'].includes(a.stage))
  const todayCount = todayAttention.openCount
  const inboxUnread = buildThreads({ interactions }).filter(t => t.unread).length
  const counts = { inbox: inboxUnread || null, network: contacts.length, pipeline: activeApps.length, today: todayCount > 0 ? todayCount : null }

  return (
    <AppShell
      activeTab={tab}
      onTabChange={setTab}
      counts={counts}
      loading={loading || refreshing}
      navItems={NAV_ITEMS}
      demoMode
    >
      {loading && <EmptyState msg="Loading the demo..." />}
      <Suspense fallback={<DelayedFallback />}>
      {!loading && tab === 'network' && (
        <NetworkTab contacts={contacts} apps={apps} interactions={interactions} contactRelationships={contactRelationships} onRefresh={load}
          onRefreshRelationships={refreshContactRelationships} />
      )}
      {!loading && tab === 'grow' && (
        <GrowTab contacts={contacts} apps={apps} interactions={interactions} contactRelationships={contactRelationships} onRefresh={load}
          onRefreshRelationships={refreshContactRelationships} initialPeopleFocus={growFocusCompany} />
      )}
      {!loading && tab === 'pipeline' && (
        <CyclePipeline key={cycle.startedAt} cycle={cycle} cycleApps={cycleApps} apps={apps}
          contacts={contacts} interactions={interactions} relationships={contactRelationships} onRefresh={load}
          onFindPeople={goFindPeople} onRefreshRelationships={refreshContactRelationships} onRefreshApps={refreshApps} />
      )}
      {!loading && tab === 'today' && <CycleSummary cycle={cycle} onManage={() => setTab('settings')} />}
      {!loading && tab === 'today' && (
        <TodayTab attention={todayAttention} contacts={contacts} apps={currentApps} interactions={interactions} relationships={contactRelationships}
          onOpenPrep={openPrep} onFindPeople={goFindPeople} onRefresh={load} onRefreshRelationships={refreshContactRelationships} isDemoMode
          eventPool={eventPool} onOpenEvents={() => setTab('calendar')} />
      )}
      {!loading && tab === 'calendar' && (
        <CalendarTab contacts={contacts} apps={apps} interactions={interactions} calls={[]} onRefresh={load} eventPool={eventPool} eventCalendarSync={null} isDemoMode onRefreshContacts={refreshContacts} />
      )}
      {!loading && tab === 'inbox' && (
        <InboxTab contacts={contacts} apps={apps} interactions={interactions} onRefresh={load} demoMode />
      )}
      {!loading && tab === 'learn' && <LearnTab learning={learning} apps={apps} isDemoMode focusCompany={learnFocus} />}
      {tab === 'settings' && (
        <SettingsTab demoMode cycle={cycle} cycleApps={cycleApps} onSaveCycle={setCycle} onDone={() => setTab(settingsReturnTab)}
          returnLabel={NAV_ITEMS.find(i => i.id === settingsReturnTab)?.label || 'Today'} />
      )}
      </Suspense>
    </AppShell>
  )
}

const AUTH_PATHS = { '/login': 'signin', '/signup': 'signup' }

export default function App() {
  const pathname = typeof window !== 'undefined' ? window.location.pathname : '/'
  const isDemo = pathname.startsWith('/demo')
  if (isDemo) return <DemoApp />

  // No client-side router — every real feature lives at "/" as tab state, so any other
  // path besides the two auth forms (typo, dead link, stale bookmark) is genuinely unknown.
  const authMode = AUTH_PATHS[pathname]
  if (pathname !== '/' && !authMode) return <NotFoundPage path={pathname} />

  return (
    <AuthGate authMode={authMode}>
      <AppInner />
    </AuthGate>
  )
}
