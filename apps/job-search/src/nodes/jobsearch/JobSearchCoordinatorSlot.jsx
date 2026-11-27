import React from 'react';

// The slot where a Job Search card once had its own Run Search / Search for new jobs button.
// A Job Search scrapes only through a Job Search Coordinator, so this says which one runs it,
// or warns that none does. It adds no Coordinator and has no button that does.
// Both the empty (career files ready) and done (results shown) states render it, so a card
// that finished a search still says how to search again.
export function JobSearchCoordinatorSlot({ coordinatorLabel = null }) {
  if (coordinatorLabel) {
    return (
      <p className="mt-3 max-w-[260px] text-center text-[10px] text-white/40" data-testid="job-search-runs-through">{`Runs through ${coordinatorLabel}`}</p>
    );
  }
  return (
    <p className="mt-3 max-w-[260px] rounded border border-amber-500/30 bg-amber-500/10 px-2 py-1.5 text-center text-[10px] leading-snug text-amber-200/80" role="status" data-testid="job-search-needs-coordinator">
      This Job Search needs a Job Search Coordinator to scrape. Add one from the Jobs palette and connect it.
    </p>
  );
}
