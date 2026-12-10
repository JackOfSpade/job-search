/**
 * Match tabs: small coloured tabs that stick out past a node's right edge, near
 * the top-right, like bookmark tabs.
 * A Job Board card shows one per Coordinator member brief it passed (at most
 * MATCH_TAB_LIMIT, then a "+N" tab whose hover lists them all); a Job Search
 * module in a Coordinator shows its own one, the same shape, as the legend.
 * Only the "+N" tab has a hover. See shared/src/utils/matchTabs.js.
 */
import React from 'react';

// A dark inner edge and a light outer edge, so each colour reads on light and dark cards alike.
const TAB_EDGE = 'inset 0 0 0 1px rgba(0,0,0,0.35), 0 0 0 1px rgba(255,255,255,0.35)';
// Tabs scale with the element they hang off: the column is a share of the
// element's width, and each tab fills it at a fixed shape (cqw = column width).
const TAB_SHAPE = 'w-full aspect-[3/2] rounded-r-[18cqw]';
const TAB_CLASS = `block ${TAB_SHAPE}`;

export function MatchTab({ hex, testId = 'match-tab' }) {
  return <span data-testid={testId} data-color={hex} aria-hidden="true" className={TAB_CLASS} style={{ backgroundColor: hex, boxShadow: TAB_EDGE }} />;
}

/**
 * The tab column itself, placed in a `relative` parent that does not clip; it sits
 * just outside the right edge, 15% of the parent's width wide so it reads at any
 * canvas zoom. `left-full` is the parent's padding edge, so a parent with its own
 * border passes `edgeClass` to start past that border.
 */
export function MatchTabColumn({ children, testId = 'match-tabs', edgeClass = 'left-full' }) {
  return (
    <div data-testid={testId} className={`@container pointer-events-none absolute ${edgeClass} top-10 z-30 flex w-[15%] flex-col [&>*+*]:mt-[15%]`}>
      {children}
    </div>
  );
}

/** A card's tabs: `tabs` as cardMatchTabs gives them ({ shown, overflow, all }). */
export function CardMatchTabs({ tabs }) {
  if (!tabs || tabs.all.length === 0) return null;
  return (
    <MatchTabColumn>
      {tabs.shown.map(tab => <MatchTab key={tab.memberId} hex={tab.hex} />)}
      {tabs.overflow.length > 0 && (
        <span
          data-testid="match-tab-more"
          tabIndex={0}
          aria-label={`${tabs.overflow.length} more matched searches`}
          className={`group/more pointer-events-auto relative flex ${TAB_SHAPE} items-center justify-center bg-neutral-200 text-[38cqw] font-semibold leading-none text-neutral-900 focus-visible:outline-none`}
          style={{ boxShadow: TAB_EDGE }}
        >
          +{tabs.overflow.length}
          <span
            data-testid="match-tab-more-list"
            role="tooltip"
            className="absolute left-full top-0 ml-1 hidden min-w-[9rem] max-w-[14rem] flex-col gap-1 rounded-lg border border-white/10 bg-neutral-950/95 px-2 py-1.5 text-[11px] font-normal text-white/85 shadow-lg group-hover/more:flex group-focus-visible/more:flex"
          >
            {tabs.all.map(tab => (
              <span key={tab.memberId} className="flex items-center gap-1.5">
                <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ backgroundColor: tab.hex, boxShadow: TAB_EDGE }} />
                <span className="truncate">{tab.label || 'Job Search'}</span>
              </span>
            ))}
          </span>
        </span>
      )}
    </MatchTabColumn>
  );
}
