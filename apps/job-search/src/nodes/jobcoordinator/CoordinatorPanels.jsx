/**
 * The Coordinator card's body for each state. Presentational only: the node
 * passes in what to show and what each button does.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { buildSavingsView } from './savingsView';
import { STOPPING_STATUS_TEXT } from './runStatusView';
import { Layers, ShieldAlert, Square, Play, FastForward } from 'lucide-react';

const stop = (event) => event.stopPropagation();

export function MemberList({ members, preparing }) {
  if (members.length === 0) {
    return <p className="px-3 py-2 text-center text-[10px] leading-snug text-white/40">Connect Job Searches to this Coordinator with an edge. It runs them as one search.</p>;
  }
  return (
    <ul className="w-full space-y-1 px-3 py-2" aria-label="Member Job Searches">
      {members.map((member, index) => (
        <li key={member.memberId} className="flex items-center justify-between gap-2 rounded border border-white/10 bg-white/5 px-2 py-1 text-[10px] text-white/70">
          <span className="truncate">{member.label}</span>
          {preparing?.index === index && <span className="shrink-0 text-blue-300/70">preparing</span>}
        </li>
      ))}
    </ul>
  );
}

export function RunButton({ label, onClick, disabled, reason }) {
  return (
    <button
      type="button"
      className="nodrag mx-3 mb-3 flex items-center justify-center gap-1 rounded-full border border-emerald-500/25 bg-emerald-500/15 px-3 py-1 text-[10px] text-emerald-200 transition-colors hover:bg-emerald-500/25 disabled:cursor-not-allowed disabled:opacity-45"
      onPointerDown={stop}
      onClick={(event) => { event.stopPropagation(); onClick(); }}
      disabled={disabled}
      title={disabled ? reason : undefined}
    >
      <Play size={10} />{label}
    </button>
  );
}

export function ProcessingPanel({ stateLabel, detail, onStop, stopping = false }) {
  // A Stop on its way says so and cannot be pressed again; main may take a while to save.
  return (
    <div className="flex w-full flex-col items-center gap-1.5 px-3 py-3">
      <p className="text-[11px] text-white/60" role="status" aria-live="polite">{stopping ? STOPPING_STATUS_TEXT : stateLabel}</p>
      {detail && !stopping && <p className="text-center text-[10px] text-white/35">{detail}</p>}
      <button
        type="button"
        className="nodrag mt-1 flex items-center gap-1 rounded-full border border-white/10 bg-white/5 px-3 py-1 text-[10px] text-white/60 hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-45"
        onPointerDown={stop}
        onClick={(event) => { event.stopPropagation(); onStop(); }}
        disabled={stopping}
      >
        <Square size={10} />{stopping ? 'Stopping…' : 'Stop'}
      </button>
    </div>
  );
}

const AUTO_SOLVE_STATE_LABELS = {
  solving: 'solving',
  waiting: 'waiting to retry',
  skipping: 'skipping',
  'needs-you': 'needs you',
  stalled: 'stopped recovering — needs you',
  failed: 'needs you',
  pending: 'queued',
};

/** One line per blocked source while Auto-Solve has a record for this run. */
function AutoSolveStatus({ autoSolve, warnings, now }) {
  const record = autoSolve?.record;
  if (!record) return null;
  const sourceIds = [...new Set((warnings || []).map(warning => warning.sourceId))];
  if (sourceIds.length === 0) return null;
  return (
    <ul className="w-full px-2 text-[10px] leading-snug text-white/45" role="status" aria-live="polite">
      {sourceIds.map((sourceId) => {
        const entry = record.sources?.[sourceId] || null;
        const state = entry?.state || (record.stopped ? null : 'pending');
        let label = state ? (AUTO_SOLVE_STATE_LABELS[state] || state) : 'left for you';
        // Solve is refused on this run (its listings were not sealed): a
        // press by hand fails the same way, so name what does work.
        if (state === 'needs-you' && entry?.reason === 'solve-unavailable') label = 'cannot be solved on this run — Finish or Skip';
        if (state === 'waiting' && Number.isFinite(entry?.retryAt)) {
          const minutes = Math.max(1, Math.ceil((entry.retryAt - now) / 60_000));
          label = entry.reason === 'repeat-wait'
            ? `auto-solving, next try in ${minutes}m (try ${(Number(entry.presses) || 0) + 1})`
            : `retry in ${minutes}m`;
        }
        const needsYou = state === 'needs-you' || state === 'stalled' || state === 'failed';
        return (
          <li key={sourceId} className={needsYou ? 'text-amber-300/80' : undefined}>{`${sourceId}: ${label}`}</li>
        );
      })}
    </ul>
  );
}

export function SourcesReadyPanel({
  blockedCount, solvableCount, jobsAvailable, locked, solveAll, autoSolve = null, warnings = [], onSolveAll, onStopSolveAll, onFinish,
}) {
  // The countdowns in the Auto-Solve status move once a minute.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!autoSolve?.record) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [autoSolve?.record]);
  const autoRunning = !!autoSolve?.running;
  return (
    <div className="flex w-full flex-col items-center gap-1.5 px-3 py-4">
      <ShieldAlert size={20} className="text-amber-400/80" />
      <div className="text-sm font-semibold text-amber-400/90">{`${blockedCount} source${blockedCount === 1 ? '' : 's'} blocked`}</div>
      <p className="text-center text-[11px] leading-snug text-white/50">
        {jobsAvailable > 0 ? `${jobsAvailable} listing${jobsAvailable === 1 ? '' : 's'} gathered so far.` : 'No listings gathered yet.'}
      </p>
      <p className="px-2 text-center text-[10px] leading-snug text-white/30">
        {autoSolve?.record
          ? 'Listings already gathered are on the Job Board. Auto-Solve works through the blocked sources; any marked "needs you" waits for you on its card.'
          : 'Resolve or skip each source card, or finish with what was gathered. The Job Board judges the listings.'}
      </p>
      <AutoSolveStatus autoSolve={autoSolve} warnings={warnings} now={now} />
      {autoRunning ? (
        <button type="button" onClick={autoSolve.stop} onPointerDown={stop}
          className="nodrag mt-2 flex w-full items-center justify-center gap-1 rounded-full border border-white/10 bg-white/5 px-2 py-1.5 text-[11px] text-white/60 hover:bg-white/10">
          <Square size={10} />Stop Auto-Solve
        </button>
      ) : solveAll.running ? (
        <>
          <button type="button" onClick={onStopSolveAll} onPointerDown={stop}
            className="nodrag mt-2 flex w-full items-center justify-center gap-1 rounded-full border border-white/10 bg-white/5 px-2 py-1.5 text-[11px] text-white/60 hover:bg-white/10">
            <Square size={10} />{solveAll.progress?.stopping ? 'Stopping…' : 'Stop solving'}
          </button>
          <p className="px-2 text-center text-[10px] text-white/35" role="status" aria-live="polite">
            {`Solving ${solveAll.progress.sourceId}, source ${Math.min(solveAll.progress.index + 1, solveAll.progress.total)} of ${solveAll.progress.total}. Stay on the browser window and clear each challenge.`}
          </p>
        </>
      ) : !locked && solvableCount > 0 && (
        <button type="button" onClick={onSolveAll} onPointerDown={stop}
          className="nodrag mt-2 flex w-full items-center justify-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/15 px-2 py-1.5 text-[11px] font-medium text-amber-200 hover:bg-amber-500/25">
          <Play size={10} />{`Solve all ${solvableCount} blocked source${solvableCount === 1 ? '' : 's'}`}
        </button>
      )}
      {!locked && !solveAll.running && !autoRunning && (
        <button type="button" onClick={onFinish} onPointerDown={stop}
          className="nodrag flex w-full items-center justify-center gap-1 rounded-full border border-white/10 bg-white/5 px-2 py-1.5 text-[11px] text-white/60 hover:bg-white/10">
          <FastForward size={10} />Finish with listings gathered
        </button>
      )}
    </div>
  );
}

// earlierRun: an unfinished newer run is on offer below, so this is the last finished one, not
// the current result; it is labelled so and drops the green finished look.
export function DonePanel({ summary, resultText, earlierRun = false }) {
  return (
    <div className="flex w-full flex-col items-center gap-1 px-3 py-2">
      <Layers size={18} className={earlierRun ? 'text-white/30' : 'text-emerald-400/60'} />
      <p className="text-[11px] text-white/60">{earlierRun ? `Last finished run: ${resultText}` : resultText}</p>
      {summary && <p className="text-[10px] text-white/35">{summary}</p>}
    </div>
  );
}

/** A saved run this Coordinator left unfinished: continue it, or stop it so the next Run starts fresh. */
export function ResumePanel({ gatheredCount, doneSources, totalSources, finishedWithSaved, locked, onResume, onStopScrape, focusResume = false }) {
  const progress = totalSources > 0 ? ` ${doneSources} of ${totalSources} platforms were done.` : '';
  const resumeRef = useRef(null);
  // The startup scan found this run on load: put focus on Resume so one key press continues it.
  // Focusing never starts anything; the run begins only when the button is pressed. It never takes
  // focus from where the person is typing (a stray Enter or Space would start a run), and happens once.
  const focusedRef = useRef(false);
  useEffect(() => {
    if (!focusResume || locked || focusedRef.current) return;
    const active = typeof document !== 'undefined' ? document.activeElement : null;
    if (active && active !== document.body) return;
    focusedRef.current = true;
    resumeRef.current?.focus({ preventScroll: true });
  }, [focusResume, locked]);
  return (
    <div className="flex w-full flex-col items-center gap-1.5 px-3 py-3" role="status">
      <p className="text-center text-[11px] leading-snug text-white/60">
        {`An unfinished search was saved with ${gatheredCount} listing${gatheredCount === 1 ? '' : 's'}.${progress}`}
      </p>
      {!locked && (
        <button type="button" ref={resumeRef} onClick={onResume} onPointerDown={stop}
          className="nodrag flex w-full items-center justify-center gap-1 rounded-full border border-emerald-500/25 bg-emerald-500/15 px-2 py-1.5 text-[11px] text-emerald-200 hover:bg-emerald-500/25">
          <Play size={10} />{finishedWithSaved ? 'Finish the saved search' : 'Resume'}
        </button>
      )}
      {!locked && !finishedWithSaved && (
        <button type="button" onClick={onStopScrape} onPointerDown={stop}
          className="nodrag flex w-full items-center justify-center gap-1 rounded-full border border-white/10 bg-white/5 px-2 py-1.5 text-[11px] text-white/60 hover:bg-white/10">
          <Square size={10} />Stop scrape
        </button>
      )}
    </div>
  );
}

/** A manual AI step this Coordinator left open before its search began: continue the same run, or let it go. */
export function PreSearchPanel({ locked, onContinue, onDiscard }) {
  return (
    <div className="flex w-full flex-col items-center gap-1.5 px-3 py-3" role="status">
      <p className="text-center text-[11px] leading-snug text-white/60">
        A paused AI step was saved before this search started. Continue picks it up with the original search window.
      </p>
      {!locked && (
        <button type="button" onClick={onContinue} onPointerDown={stop}
          className="nodrag flex w-full items-center justify-center gap-1 rounded-full border border-emerald-500/25 bg-emerald-500/15 px-2 py-1.5 text-[11px] text-emerald-200 hover:bg-emerald-500/25">
          <Play size={10} />Continue
        </button>
      )}
      {!locked && (
        <button type="button" onClick={onDiscard} onPointerDown={stop}
          className="nodrag flex w-full items-center justify-center gap-1 rounded-full border border-white/10 bg-white/5 px-2 py-1.5 text-[11px] text-white/60 hover:bg-white/10">
          Discard the saved step
        </button>
      )}
    </div>
  );
}

/** What the run saved against running each Job Search alone. An estimate; shown only for a complete run. */
export function SavingsPanel({ savings, memberLabels }) {
  const view = useMemo(() => buildSavingsView(savings, memberLabels), [savings, memberLabels]);
  if (!view) return null;
  const lines = [...view.platformLines, view.totalLine, ...view.extraDetailLines, view.extraAiLine, ...view.extraCoverageLines, view.overlapLine, ...view.reuseLines].filter(Boolean);
  if (lines.length === 0 && !view.hint) return null;
  return (
    <section className="mx-3 mb-2 w-[calc(100%-1.5rem)] rounded border border-white/10 bg-white/5 px-2 py-1.5" aria-label="Savings (estimate)">
      <h4 className="text-[10px] font-medium leading-snug text-white/60">Savings vs. running each search alone (estimate)</h4>
      <ul className="mt-1 space-y-0.5 text-[10px] leading-snug text-white/55">
        {lines.map(line => <li key={line}>{line}</li>)}
      </ul>
      {view.hint && <p className="mt-1 text-[10px] leading-snug text-amber-200/70">{view.hint}</p>}
      {view.caveats.length > 0 && (
        <ul className="mt-1 list-disc space-y-0.5 pl-3 text-[9px] leading-snug text-white/30">
          {view.caveats.map(caveat => <li key={caveat}>{caveat}</li>)}
        </ul>
      )}
    </section>
  );
}
