import React from 'react';

// Shown beside Search Preferences while the box still holds exactly the text
// the AI wrote (searchPreferencesAuthor in jobSearchRunPrep.js). The first
// manual edit makes the text the user's, and the mark goes away.
export function AiWrittenMark({ show }) {
  if (!show) return null;
  return (
    <span className="rounded bg-violet-400/15 px-1 text-[9px] text-violet-200/75">AI-written</span>
  );
}
