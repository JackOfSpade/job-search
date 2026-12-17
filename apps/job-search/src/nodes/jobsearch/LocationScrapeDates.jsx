import React from 'react';

// One renderer for the card's date lines so the done and not-done states
// cannot drift. `groups` come from buildLocationScrapeGroups; a single
// location has heading null and renders exactly the lines the card always had.
//   state 'done'  -> Last scraped / Catching up (done-state value)
//   state 'setup' -> Last scraped / Catching up (coverage value)
//   part 'next'   -> the Next scan line (setup only)
export function LocationScrapeDates({
  groups,
  state = 'setup',
  part = 'scraped',
  nextScanVisible = true,
  lineSpacing = 'mt-1',
}) {
  if (!Array.isArray(groups) || groups.length === 0) return null;
  const multi = groups.length > 1;
  return groups.map((group, index) => {
    const key = group.passKey || index;
    const heading = multi ? (
      <p className="text-white/50 text-[9px] mt-2 font-medium">{group.heading}</p>
    ) : null;
    if (part === 'next') {
      return (
        <React.Fragment key={key}>
          {heading}
          <p className="text-center text-[9px] leading-snug text-white/30">
            Next scan: {group.nextSearchWindowDescription} through now.
          </p>
        </React.Fragment>
      );
    }
    const lastText = state === 'done' ? group.doneLastCompletedRunAtText : group.lastCompletedRunAtText;
    const hasLines = !!lastText || !!group.catchUpText;
    if (multi && !hasLines && nextScanVisible) return null;
    const lineClass = `text-white/35 text-[9px] ${lineSpacing}`;
    return (
      <React.Fragment key={key}>
        {heading}
        {!!lastText && <p className={lineClass}>Last scraped: {lastText}</p>}
        {!!group.catchUpText && <p className={lineClass}>Catching up: {group.catchUpText}</p>}
        {multi && !hasLines && <p className={lineClass}>Last scraped: never</p>}
      </React.Fragment>
    );
  });
}
