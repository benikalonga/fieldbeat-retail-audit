import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { mileage } from '@fieldbeat/shared';
import { Card, Empty, PendingTag, Stat } from '../components/ui';
import { db } from '../db/local';
import { today, useTerritory } from '../hooks/useTerritory';
import { syncManager } from '../sync/manager';

export function Claims() {
  const { territory, actorId, fmt } = useTerritory();
  const [day, setDay] = useState(today());
  const visits = useLiveQuery(() => db.visits.where('[repCode+visitDay]').equals([actorId, day]).sortBy('checkInAt'), [actorId, day], []);
  const claims = useLiveQuery(() => db.claims.where('repCode').equals(actorId).reverse().sortBy('day'), [actorId], []);
  if (!territory) return <Card><Empty>Territory not downloaded yet.</Empty></Card>;
  const usable = visits.filter((v) => v.review !== 'REJECTED');
  const est = mileage(usable, territory.kmRate, territory.dailyKmCap);
  const already = claims.some((c) => c.day === day);

  const submit = async () => {
    const input = { id: crypto.randomUUID(), day };
    await db.transaction('rw', db.claims, db.outbox, async () => {
      await db.claims.put({ ...input, repCode: actorId, ...est, status: 'SUBMITTED', _pending: 1 });
      await syncManager.enqueue('claim', 'submit', input, { table: 'claims', id: input.id });
    });
  };

  return (
    <>
      <Card title="Mileage claim" actions={<input type="date" value={day} onChange={(e) => setDay(e.target.value)} style={{ width: 'auto' }} />}>
        <p className="muted">Kilometres are measured between your check-ins of the day, in order. You cannot type them.</p>
        <ol className="route">{usable.map((v) => <li key={v.id}>{v.checkInAt.slice(11, 16)} {v.storeCode}</li>)}</ol>
        <div className="grid">
          <Stat label="Distance" value={`${est.km} km`} tone={est.capped ? 'warn' : undefined} />
          <Stat label="Rate" value={`${fmt(territory.kmRate)}/km`} />
          <Stat label="Claim" value={fmt(est.amount)} tone="ok" />
        </div>
        {est.capped && <p className="warn">Capped at {territory.dailyKmCap} km per day.</p>}
        <button className="primary block" disabled={usable.length < 2 || already} onClick={() => void submit()}>{already ? 'Already claimed' : 'Submit claim'}</button>
      </Card>
      <Card title="My claims">
        {claims.length === 0 && <Empty>No claims yet.</Empty>}
        <ul className="list">{claims.map((c) => <li key={c.id}><span>{c.day} <PendingTag pending={c._pending} /></span><span className="muted">{c.km} km · {fmt(c.amount ?? 0)} · {c.status.toLowerCase()}</span></li>)}</ul>
      </Card>
    </>
  );
}
