import React, { useRef, useState } from 'react';
import { duplicateLocationMessage, newExtraLocation } from '../nodes/jobsearch/searchLocationEdits.js';

const inputClass = 'min-w-0 px-2 bg-white/5 border border-white/10 rounded text-white/70 text-[10px] py-1 focus:outline-none focus:border-blue-400/50 placeholder:text-white/25';

function LocationInputs({ value, onChange, onFieldFocus, onFieldBlur, labelSuffix = '', disabled = false }) {
  const update = (field, next) => onChange?.({ ...value, [field]: next });
  const suffix = labelSuffix ? ` ${labelSuffix}` : '';
  const prefix = labelSuffix ? 'Extra search' : 'Search';
  return (
    <div className="grid grid-cols-2 gap-1">
      <input
        type="text"
        data-native-undo="true"
        value={value?.city || ''}
        onChange={(e) => update('city', e.target.value)}
        onFocus={onFieldFocus}
        onBlur={() => onFieldBlur?.('city')}
        placeholder="City"
        aria-label={`${prefix} city${suffix}`}
        disabled={disabled}
        className={`${inputClass} disabled:cursor-not-allowed disabled:opacity-50`}
      />
      <input
        type="text"
        data-native-undo="true"
        value={value?.subdivision || ''}
        onChange={(e) => update('subdivision', e.target.value)}
        onFocus={onFieldFocus}
        onBlur={() => onFieldBlur?.('subdivision')}
        placeholder="State / province"
        aria-label={`${prefix} state or province${suffix}`}
        disabled={disabled}
        className={`${inputClass} disabled:cursor-not-allowed disabled:opacity-50`}
      />
      <input
        type="text"
        data-native-undo="true"
        value={value?.country || ''}
        onChange={(e) => update('country', e.target.value)}
        onFocus={onFieldFocus}
        onBlur={() => onFieldBlur?.('country')}
        placeholder="Country (required)"
        aria-label={`${prefix} country${suffix}`}
        disabled={disabled}
        className={`${inputClass} col-span-2 disabled:cursor-not-allowed disabled:opacity-50`}
      />
    </div>
  );
}

const Message = ({ text }) => (text ? <p className="text-[9px] text-red-300/80">{text}</p> : null);

/** Compact structured locations used before a first drop and before reruns. */
export function JobSearchLocationFields({
  searchLocation,
  setSearchLocation,
  searchLocations = [],
  setSearchLocations,
  compact = false,
  disabled = false,
}) {
  const extras = Array.isArray(searchLocations) ? searchLocations : [];
  const rows = [searchLocation, ...extras];
  const [messages, setMessages] = useState({});
  const snapshots = useRef({});
  const setMessage = (index, text) => setMessages(prev => ({ ...prev, [index]: text }));

  const setRow = (index, next) => {
    if (index === 0) setSearchLocation?.(next);
    else setSearchLocations?.(extras.map((entry, i) => (i === index - 1 ? next : entry)));
  };
  const edit = (index, next) => {
    setMessage(index, '');
    setRow(index, next);
  };
  const focusRow = (index) => { snapshots.current[index] = rows[index]; };
  const blurRow = (index, field) => {
    const current = rows[index];
    const country = String(current?.country || '').trim();
    const isUsCa = duplicateLocationMessage([current, { country: 'United States' }], 0)
      || duplicateLocationMessage([current, { country: 'Canada' }], 0);
    if (field !== 'country' && isUsCa) return;
    const message = duplicateLocationMessage(rows, index);
    if (!message) return;
    const snapshot = snapshots.current[index] ?? { city: '', subdivision: '', country: '' };
    const withSnapshot = rows.map((row, i) => (i === index ? snapshot : row));
    const restored = duplicateLocationMessage(withSnapshot, index)
      ? { ...snapshot, country: '' }
      : snapshot;
    if (!country) return;
    setMessage(index, message);
    setRow(index, restored);
  };
  const removeAt = (index) => {
    setMessages({});
    setSearchLocations?.(extras.filter((_, i) => i !== index));
  };
  const add = () => setSearchLocations?.([...extras, newExtraLocation(searchLocation, extras)]);
  return (
    <div className={`w-full flex flex-col gap-1.5 ${compact ? '' : 'text-[10px] text-white/40'}`}>
      <p className="text-[10px] text-blue-200/60 font-medium">Search location</p>
      <LocationInputs
        value={searchLocation}
        onChange={(next) => edit(0, next)}
        onFieldFocus={() => focusRow(0)}
        onFieldBlur={(field) => blurRow(0, field)}
        disabled={disabled}
      />
      <Message text={messages[0]} />

      {extras.map((location, index) => (
        <div key={index} className="flex flex-col gap-1">
          <div className="flex items-start gap-1">
            <div className="min-w-0 flex-1">
              <LocationInputs
                value={location}
                onChange={(next) => edit(index + 1, next)}
                onFieldFocus={() => focusRow(index + 1)}
                onFieldBlur={(field) => blurRow(index + 1, field)}
                labelSuffix={String(index + 1)}
                disabled={disabled}
              />
            </div>
            <button
              type="button"
              aria-label={`Remove search location ${index + 1}`}
              disabled={disabled}
              onClick={() => removeAt(index)}
              className="px-1.5 py-1 text-[10px] leading-none text-white/40 hover:text-white/70 disabled:cursor-not-allowed disabled:opacity-50"
            >
              ×
            </button>
          </div>
          <Message text={messages[index + 1]} />
        </div>
      ))}
      <button
        type="button"
        aria-label="Add search location"
        disabled={disabled}
        onClick={add}
        className="self-start px-2 py-0.5 rounded border border-white/10 bg-white/5 text-[10px] text-white/60 hover:text-white/80 disabled:cursor-not-allowed disabled:opacity-50"
      >
        +
      </button>
    </div>
  );
}
