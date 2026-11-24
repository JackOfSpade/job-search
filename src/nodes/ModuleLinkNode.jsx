import React from 'react';
import { Briefcase, LayoutGrid } from 'lucide-react';
import { NodeHandles } from './_shared/NodeHandles';
import { JOB_BOARD_LINK_TYPE, jobModuleLinkLabel } from '../utils/jobModuleLinks.js';
import { useOtherAppRunning } from '../hooks/useOtherAppRunning.js';

/**
 * The box one app shows for a module that lives in the other app. It can be
 * moved and connected like any module, has no controls of its own, and is
 * shown greyed while the other app is closed: its connections are kept, so a
 * closed app does not look like a lost connection.
 */
export const ModuleLinkNode = React.memo(function ModuleLinkNode({ type, data, selected }) {
  const { title, where } = jobModuleLinkLabel({ type, data });
  const isBoard = type === JOB_BOARD_LINK_TYPE;
  const running = useOtherAppRunning(isBoard ? 'job-board' : 'job-search');
  const Icon = isBoard ? LayoutGrid : Briefcase;
  return (
    <div
      className={`group relative w-[220px] rounded-xl border px-3 py-2.5 transition-opacity ${
        selected ? 'border-white/40' : 'border-white/15'
      } ${running ? 'bg-neutral-900/90 opacity-100' : 'bg-neutral-900/60 opacity-50'}`}
      data-testid="module-link-node"
      title={running ? where : `${where}, which is closed. The connection is kept.`}
    >
      <NodeHandles />
      <div className="flex items-center gap-2">
        <div className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${isBoard ? 'bg-indigo-500/15' : 'bg-blue-500/15'}`}>
          <Icon size={15} className={isBoard ? 'text-indigo-300/80' : 'text-blue-300/80'} />
        </div>
        <div className="min-w-0">
          <p className="truncate text-xs font-semibold leading-tight text-white/80">{title}</p>
          <p className="text-[9px] leading-tight text-white/35">{running ? where : `${where} (closed)`}</p>
        </div>
      </div>
    </div>
  );
});
