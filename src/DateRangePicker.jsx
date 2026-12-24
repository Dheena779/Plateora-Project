import React, { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Check,
} from 'lucide-react';
import { today } from './business-data.js';
import './date-range-picker.css';

const shift = (day, n) =>
  new Date(Date.parse(day + 'T00:00:00Z') + n * 86400000)
    .toISOString()
    .slice(0, 10);
const labels = [
  ['today', 'Today'],
  ['yesterday', 'Yesterday'],
  ['last-7-days', 'Last 7 days'],
  ['week', 'This week'],
  ['last-week', 'Last week'],
  ['month', 'This month'],
  ['last-month', 'Last month'],
  ['all', 'Last 12 months'],
];
export function presetRange(key) {
  const end = today(),
    first = end.slice(0, 7) + '-01',
    monday = shift(end, -((new Date(end + 'T00:00:00Z').getUTCDay() + 6) % 7));
  switch (key) {
    case 'yesterday':
      return [shift(end, -1), shift(end, -1)];
    case 'last-7-days':
      return [shift(end, -6), end];
    case 'week':
      return [monday, end];
    case 'last-week':
      return [shift(monday, -7), shift(monday, -1)];
    case 'month':
      return [first, end];
    case 'last-month': {
      const prev = shift(first, -1);
      return [prev.slice(0, 7) + '-01', prev];
    }
    case 'all':
      return [shift(end, -365), end];
    default:
      return [end, end];
  }
}
const valid = (d) =>
  /^\d{4}-\d{2}-\d{2}$/.test(d) &&
  !Number.isNaN(Date.parse(d + 'T00:00:00Z')) &&
  new Date(d + 'T00:00:00Z').toISOString().slice(0, 10) === d;
const caption = (d) =>
  valid(d)
    ? new Intl.DateTimeFormat('en-IN', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
      }).format(new Date(d + 'T00:00:00Z'))
    : d;

export default function DateRangePicker({
  range,
  setRange,
  preset,
  setPreset,
  maxDays = 731,
  triggerLabel = 'Choose date range',
  dialogLabel = 'Select reporting dates',
}) {
  const [open, setOpen] = useState(false),
    [draft, setDraft] = useState(range),
    [choice, setChoice] = useState(preset),
    [month, setMonth] = useState(range[0].slice(0, 7)),
    [edge, setEdge] = useState('start'),
    [days, setDays] = useState(7),
    [position, setPosition] = useState({}),
    trigger = useRef(null),
    panel = useRef(null),
    id = useId();
  const exceedsLimit = ([from, to]) =>
    Date.parse(to) - Date.parse(from) > (maxDays - 1) * 86400000;
  const error = !draft.every(valid)
    ? 'Enter both dates.'
    : draft[0] > draft[1]
      ? 'End date must follow start date.'
      : exceedsLimit(draft)
        ? `Choose up to ${maxDays} days.`
        : '';
  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  useEffect(() => {
    if (!open) return;
    const place = () => {
      const r = trigger.current.getBoundingClientRect(),
        width = Math.min(650, window.innerWidth - 24),
        height = Math.min(580, window.innerHeight - 24);
      setPosition({
        width,
        left: Math.max(
          12,
          Math.min(r.right - width, window.innerWidth - width - 12),
        ),
        top: Math.max(
          12,
          Math.min(r.bottom + 8, window.innerHeight - height - 12),
        ),
        maxHeight: height,
      });
    };
    place();
    panel.current?.querySelector('button')?.focus();
    const outside = (e) => {
      if (
        !panel.current?.contains(e.target) &&
        !trigger.current?.contains(e.target)
      )
        close();
    };
    const key = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        close();
      }
      if (e.key === 'Tab') {
        const nodes = [
          ...panel.current.querySelectorAll('button,input,select'),
        ].filter((n) => !n.disabled);
        const first = nodes[0],
          last = nodes.at(-1);
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', key);
    window.addEventListener('resize', place);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', key);
      window.removeEventListener('resize', place);
    };
  }, [open]);
  function chooseCustom() {
    setChoice('custom');
    setEdge('start');
    panel.current?.querySelector('.plateora-date-inputs input')?.focus();
  }
  function apply(value, key) {
    setRange(value);
    setPreset?.(key);
    close();
  }
  function select(day) {
    setChoice('custom');
    if (maxDays === 1) {
      setDraft([day, day]);
    } else if (edge === 'start' || !valid(draft[0])) {
      setDraft([day, '']);
      setEdge('end');
    } else {
      setDraft(day < draft[0] ? [day, draft[0]] : [draft[0], day]);
      setEdge('start');
    }
  }
  const first = month + '-01',
    offset = valid(first) ? new Date(first + 'T00:00:00Z').getUTCDay() : 0;
  const calendar = Array.from({ length: 42 }, (_, i) =>
    shift(valid(first) ? first : today(), i - offset),
  );
  const selection =
    labels.find(([key]) => key === preset)?.[1] ||
    (maxDays === 1
      ? caption(range[0])
      : caption(range[0]) + ' – ' + caption(range[1]));
  return (
    <div className="plateora-date-control">
      <button
        type="button"
        ref={trigger}
        className="plateora-date-trigger"
        aria-label={triggerLabel}
        aria-description={selection}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => {
          setDraft(range);
          setChoice(preset);
          setMonth(range[0].slice(0, 7));
          setEdge('start');
          setOpen(!open);
        }}
      >
        <CalendarDays size={17} />
        <span>
          <strong>{selection}</strong>
        </span>
        <ChevronDown size={15} />
      </button>
      {open &&
        createPortal(
          <section
            ref={panel}
            id={id}
            className="plateora-date-popover"
            style={position}
            role="dialog"
            aria-modal="true"
            aria-label={dialogLabel}
          >
            <aside>
              <h3>Quick select</h3>
              {labels
                .map(([key, label]) => ({
                  key,
                  label,
                  value: presetRange(key),
                }))
                .filter(({ value }) => !exceedsLimit(value))
                .map(({ key, label, value }) => (
                  <button
                    type="button"
                    key={key}
                    className={choice === key ? 'selected' : ''}
                    onClick={() => apply(value, key)}
                  >
                    {label}
                    {choice === key && <Check size={14} />}
                  </button>
                ))}
              <button
                type="button"
                className={choice === 'custom' ? 'selected' : ''}
                onClick={chooseCustom}
              >
                Custom range{choice === 'custom' && <Check size={14} />}
              </button>
              <div className="plateora-relative">
                <label>
                  Number of days
                  <input
                    aria-label="Number of relative days"
                    type="number"
                    min="1"
                    max={maxDays}
                    value={days}
                    onChange={(e) => setDays(e.target.value)}
                  />
                </label>
                {[
                  ['past', 'days up to today'],
                  ['future', 'days starting today'],
                ].map(([key, label]) => (
                  <button
                    key={key}
                    disabled={
                      !Number.isInteger(Number(days)) ||
                      days < 1 ||
                      days > maxDays
                    }
                    onClick={() => {
                      const now = today(),
                        value =
                          key === 'past'
                            ? [shift(now, 1 - Number(days)), now]
                            : [now, shift(now, Number(days) - 1)];
                      setDraft(value);
                      setChoice('custom');
                      setMonth(value[0].slice(0, 7));
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </aside>
            <main>
              <header>
                <h2>Select a period</h2>
                <span>Asia/Kolkata</span>
              </header>
              <div className="plateora-date-inputs">
                {[
                  ['Start date', 0],
                  ['End date', 1],
                ].map(([label, i]) => (
                  <label key={i}>
                    {label}
                    <input
                      aria-label={label}
                      type="date"
                      value={draft[i]}
                      onFocus={() => setEdge(i ? 'end' : 'start')}
                      onChange={(e) => {
                        const date = e.target.value;
                        setDraft((v) =>
                          maxDays === 1
                            ? [date, date]
                            : v.map((d, n) => (n === i ? date : d)),
                        );
                        setChoice('custom');
                        if (valid(e.target.value))
                          setMonth(e.target.value.slice(0, 7));
                      }}
                    />
                  </label>
                ))}
              </div>
              <div className="plateora-calendar-heading">
                <button
                  aria-label="Previous month"
                  onClick={() => setMonth(shift(first, -1).slice(0, 7))}
                >
                  <ChevronLeft size={18} />
                </button>
                <strong>
                  {new Intl.DateTimeFormat('en-IN', {
                    month: 'long',
                    year: 'numeric',
                    timeZone: 'UTC',
                  }).format(new Date(first + 'T00:00:00Z'))}
                </strong>
                <button
                  aria-label="Next month"
                  onClick={() =>
                    setMonth(
                      shift(shift(first, 32).slice(0, 7) + '-01', 0).slice(
                        0,
                        7,
                      ),
                    )
                  }
                >
                  <ChevronRight size={18} />
                </button>
              </div>
              <p className="plateora-calendar-hint">
                {maxDays === 1
                  ? 'Choose a date'
                  : edge === 'start'
                    ? 'Choose a start date'
                    : 'Choose an end date'}
              </p>
              <div
                className="plateora-calendar"
                role="group"
                aria-label="Calendar days"
              >
                {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((d) => (
                  <span key={d}>{d}</span>
                ))}
                {calendar.map((day) => (
                  <button
                    key={day}
                    aria-label={caption(day)}
                    aria-pressed={day === draft[0] || day === draft[1]}
                    className={[
                      day.slice(0, 7) !== month ? 'outside' : '',
                      day >= draft[0] && day <= draft[1] ? 'in-range' : '',
                      day === draft[0] || day === draft[1] ? 'endpoint' : '',
                      day === today() ? 'today' : '',
                    ].join(' ')}
                    onClick={() => select(day)}
                  >
                    {Number(day.slice(8))}
                  </button>
                ))}
              </div>
              {error && (
                <p className="plateora-date-error" role="alert">
                  {error}
                </p>
              )}
              <footer>
                <button className="button secondary" onClick={close}>
                  Cancel
                </button>
                <button
                  className="button primary"
                  disabled={!!error}
                  type="button"
                  onClick={() => apply(draft, 'custom')}
                >
                  Apply dates
                </button>
              </footer>
            </main>
          </section>,
          document.body,
        )}
    </div>
  );
}
