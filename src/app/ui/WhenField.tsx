import { useState } from 'react';
import type { StartTime } from '@core/routing.ts';
import { clock } from '@core/timetable.ts';
import { Icon } from './bits.tsx';

/** When to leave, in the time of the city and not of the reader's device. */
export function WhenField({ start, timezone, onChange }: { start: StartTime & { date: string; now: boolean }; timezone?: string; onChange(at: string | null): void }) {
  const [edit, setEdit] = useState(!start.now), value = `${start.date}T${clock(Math.floor(start.sec / 60))}`;
  return (
    <div className="when"><Icon name="clock" />
      {edit || !start.now ? <><label><span className="sr">Leave at, local time</span><input type="datetime-local" value={value} onChange={(e) => { if (e.target.value) onChange(e.target.value.slice(0, 16)); }} /></label><button type="button" className="link" onClick={() => { setEdit(false); onChange(null); }}>Leave now</button></>
        : <><span>Leave now, {clock(Math.floor(start.sec / 60))}{timezone ? ' local time' : ' UTC'}</span><button type="button" className="link" onClick={() => setEdit(true)}>Change</button></>}
    </div>
  );
}
