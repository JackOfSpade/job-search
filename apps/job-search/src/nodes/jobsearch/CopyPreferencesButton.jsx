import React, { useEffect, useRef, useState } from 'react';
import { copyText } from '../../../../../shared/src/utils/copyText.js';

export function CopyPreferencesButton({ text: value }) {
  const [state, setState] = useState('idle');
  const resetTimerRef = useRef(null);
  useEffect(() => () => clearTimeout(resetTimerRef.current), []);
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) return null;
  const copy = async (event) => {
    event.preventDefault();
    event.stopPropagation();
    try {
      await copyText(text);
      setState('copied');
    } catch {
      setState('failed');
    }
    // One pending reset: an earlier click's timer must not cut this label short.
    clearTimeout(resetTimerRef.current);
    resetTimerRef.current = setTimeout(() => setState('idle'), 1500);
  };
  return (
    <button type="button" className="nodrag rounded px-1 text-[9px] text-white/45 hover:bg-white/10 hover:text-white/70" onPointerDown={(e) => e.stopPropagation()} onClick={copy}>
      {state === 'copied' ? 'Copied' : state === 'failed' ? 'Copy failed' : 'Copy'}
    </button>
  );
}
