import React from 'react';
import { NodeHandles } from './_shared/NodeHandles';

const OWNER = { jobhub: 'Job Search', jobsourcecard: 'Job Search', jobcoordinator: 'Job Search', jobboard: 'Job Board', jobcard: 'Job Board', jobgroup: 'Job Board' };

/** A saved module that belongs to the other app. Its data is kept exactly as saved. */
export const OtherAppNode = React.memo(function OtherAppNode({ type, data }) {
  return (
    <div className="group relative w-[220px] rounded-xl border border-white/15 bg-neutral-900/60 px-3 py-2.5" data-testid="other-app-node">
      <NodeHandles />
      <p className="truncate text-xs font-semibold leading-tight text-white/80">{data?.title || data?.label || OWNER[type]}</p>
      <p className="text-[9px] leading-tight text-white/35">Open this in the {OWNER[type]} app</p>
    </div>
  );
});
