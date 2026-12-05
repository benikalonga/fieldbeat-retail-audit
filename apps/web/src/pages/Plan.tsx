import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { cycleWeek, distanceM, isDue } from '@fieldbeat/shared';
import { Card, Empty, PendingTag, Stat } from '../components/ui';
import { db } from '../db/local';
import { getFix, today, useTerritory, type Fix } from '../hooks/useTerritory';

export function Plan() {
  const { code, territory, actorId } = useTerritory();
  const [day, setDay] = useState(today());
  const [fix, setFix] = useState<Fix | null>(null);
  const [all, setAll] = useState(false);
  const stores = useLiveQuery(() => db.stores.where('territoryCode').equals(code).toArray(), [code], []);
  const visits = useLiveQuery(() => db.visits.where('[repCode+visitDay]').equals([actorId, day]).toArray(), [actorId, day], []);

  if (!territory) return <Card><Empty>Territory {code} is not on this device yet. Connect once to download it.</Empty></Card>;
  const mine = stores.filter((s) => s.repCode === actorId);
  const due = mine.filter((s) => isDue(s, territory.cycleStart, day));
  const list = (all ? stores : due)
    .map((s) => ({ s, km: fix ? distanceM(fix, s) / 1000 : null, visit: visits.find((v) => v.storeCode === s.code) }))
    .sort((a, b) => (a.visit ? 1 : 0) - (b.visit ? 1 : 0) || (a.km ?? 0) - (b.km ?? 0) || a.s.code.localeCompare(b.s.code));
  const done = due.filter((s) => visits.some((v) => v.storeCode === s.code)).length;
  const open = visits.find((v) => !v.checkOutAt);

  return (
    <>
      <div className="grid">
        <Stat label={`Week ${cycleWeek(territory.cycleStart, day)} of 4`} value={day} />
        <Stat label="Planned" value={due.length} />
        <Stat label="Done" value={`${done}/${due.length}`} tone={done === due.length && due.length ? 'ok' : undefined} />
        <Stat label="Off-plan visits" value={visits.filter((v) => !due.some((s) => s.code === v.storeCode)).length} />
      </div>
      {open && (
        <Link to={`/store/${open.storeCode}`} className="banner">In visit at <strong>{open.storeCode}</strong> since {open.checkInAt.slice(11, 16)} — continue →</Link>
      )}
      <Card title="Journey plan" actions={
        <div className="row">
          <input type="date" value={day} onChange={(e) => setDay(e.target.value)} style={{ width: 'auto' }} />
          <button onClick={() => void getFix().then(setFix)}>{fix ? 'Re-sort' : 'Nearest first'}</button>
        </div>
      }>
        <label className="check"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> show every store in the territory</label>
        {list.length === 0 && <Empty>No store planned for this day.</Empty>}
        <ul className="list">
          {list.map(({ s, km, visit }) => (
            <li key={s.code}>
              <Link to={`/store/${s.code}`} className="store">
                <strong>{s.code}</strong>
                <span className="muted">{s.channel.toLowerCase()} · weeks {s.weeks.join(',')} {km !== null && `· ${km.toFixed(1)} km`}</span>
              </Link>
              {visit ? <span className={`tag ${visit.status === 'ON_SITE' ? 'tag-ok' : 'tag-warn'}`}>{visit.status === 'ON_SITE' ? 'visited' : 'off site'} <PendingTag pending={visit._pending} /></span> : <span className="tag">to do</span>}
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}
