import React, { useState } from 'react';
import { JOB_BOARD_PREFERENCE_BRIEF_MAX_LENGTH } from '../../../../../shared/src/utils/jobBoardPreferenceOverride';
import { BUTTON_CLASS } from './overridePanelClasses';

export function JobBoardPreferenceOverridePanel({ view, busy = false, applying = false, cancellable = false, hasSavedJobs = false, onApply, onClear, onCancel }) {
  const saved = view?.brief || '';
  const [draft, setDraft] = useState(null);
  // The box holds only what the person applied or typed, and nothing takes effect
  // until Apply to Board.
  const text = draft ?? saved;
  const trimmed = text.trim();
  const unchanged = view?.state === 'applied' && trimmed === saved.trim();
  const counts = view?.counts;
  return (
    <div className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-2 mt-2" onPointerDown={(e) => e.stopPropagation()}>
      <p className="text-[10px] font-semibold text-white/70">Preferences for these jobs</p>
      <textarea
        data-native-undo="true"
        aria-label="Preferences for these jobs"
        value={text}
        onChange={(e) => setDraft(e.target.value)}
        placeholder="None set"
        rows={3}
        maxLength={JOB_BOARD_PREFERENCE_BRIEF_MAX_LENGTH}
        disabled={busy}
        className="nodrag nowheel mt-1.5 w-full resize-y rounded border border-white/10 bg-white/5 px-2 py-1 text-[10px] leading-snug text-white/70 placeholder:text-white/25 focus:border-blue-400/50 focus:outline-none disabled:opacity-50"
      />
      {view?.state === 'pending' && trimmed === saved.trim() && (
        <p className="mt-1 text-[9px] leading-snug text-amber-300/70">
          {applying
            ? 'Applying. Checking saved jobs.'
            : 'Saved, but did not finish applying.'}
        </p>
      )}
      {trimmed !== saved.trim() && (
        <p className="mt-1 text-[9px] leading-snug text-amber-300/70">
          {saved
            ? `Draft not applied. Saved preferences (${saved.length} characters) stay active.`
            : 'Not applied yet.'}
        </p>
      )}
      {view?.state === 'applied' && counts && (
        <p className="mt-1 text-[9px] leading-snug text-white/40">
          In use: {counts.passed} of {counts.checked} saved jobs pass, {counts.removed} removed. {counts.newlyScored} newly scored, {counts.keptScores} scores kept.
          {counts.unscored > 0 ? ` ${counts.unscored} could not be scored; Re-combine to retry.` : ''}
        </p>
      )}
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          className={BUTTON_CLASS}
          disabled={busy || unchanged || (trimmed ? !hasSavedJobs : view?.state === 'empty')}
          onClick={() => { if (trimmed) onApply?.(trimmed); else onClear?.(); setDraft(null); }}
        >
          Apply to Board
        </button>
        {cancellable && (
          <button
            type="button"
            className={`${BUTTON_CLASS} border-red-400/30 text-red-200 hover:bg-red-400/10`}
            onClick={() => onCancel?.()}
          >
            Cancel check & clear preferences
          </button>
        )}
      </div>
    </div>
  );
}
