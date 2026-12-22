import { useState } from 'react'
import ApplicationsView from './ApplicationsView.jsx'
import ApplicationsSheet from './ApplicationsSheet.jsx'
import JobBoardsView from './jobBoards/JobBoardsView.jsx'
import { PIPELINE_VIEWS } from './pipelineViews.js'

// Merged Pipeline destination shell delivering PIPE-01: a segmented control over
// mutually exclusive bodies (Applications | Sheet | Job Boards), so only one body ever mounts
// at a time — Job Boards' auto-import/deadline-fetch effects must not run while the
// user is looking at Applications. The two bodies deliberately take differently-named
// refresh callbacks (onRefresh vs. onImported) that both resolve to the same App.jsx
// `load` function; the shell's signature defaults the Job Boards callback from the
// Applications one so no new prop needs to be threaded from App.jsx.

export default function PipelineTab({ apps, jobBoardApps = apps, contacts = [], interactions = [], relationships = [], onRefresh, onRefreshApps, onImported = onRefresh, onFindPeople, onRefreshRelationships, views = PIPELINE_VIEWS }) {
  const [view, setViewState] = useState('applications')
  // Job Boards holds pulled board results + search history in local state, so once
  // opened it stays mounted (hidden) instead of being thrown away on every switch.
  const [boardsOpened, setBoardsOpened] = useState(false)
  const setView = (key) => { if (key === 'jobBoards') setBoardsOpened(true); setViewState(key) }

  return (
    <div>
      {views.length > 1 && (
        <div className="flex mb-4">
          <div className="flex border border-ink-200 rounded-full overflow-hidden text-xs font-medium">
            {views.map(v => (
              <button key={v.key} onClick={() => setView(v.key)}
                className={`px-3 py-1 flex items-center gap-1.5 transition-colors ${view === v.key ? 'bg-ink-900 text-on-fill' : 'bg-surface text-ink-500 hover:bg-ink-50'}`}>
                <v.icon size={13} strokeWidth={2.25} />
                {v.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {view === 'applications' && <ApplicationsView apps={apps} contacts={contacts} interactions={interactions} relationships={relationships} onRefresh={onRefresh} onFindPeople={onFindPeople} onRefreshRelationships={onRefreshRelationships} />}
      {view === 'sheet' && <ApplicationsSheet apps={apps} contacts={contacts} interactions={interactions} relationships={relationships} onRefresh={onRefresh} onRefreshApps={onRefreshApps} onFindPeople={onFindPeople} onRefreshRelationships={onRefreshRelationships} />}
      {boardsOpened && (
        <div hidden={view !== 'jobBoards'}>
          <JobBoardsView apps={jobBoardApps} onImported={onImported} />
        </div>
      )}
    </div>
  )
}
