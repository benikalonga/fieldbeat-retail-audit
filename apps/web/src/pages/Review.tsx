import { useLiveQuery } from 'dexie-react-hooks';
import { Card, Empty, PendingTag } from '../components/ui';
import { db } from '../db/local';
import { useTerritory } from '../hooks/useTerritory';
import { syncManager } from '../sync/manager';

export function Review() {
  const { actorId, hasRole } = useTerritory();
  const pending = useLiveQuery(() => db.visits.where('review').equals('PENDING').filter((v) => v.repCode !== actorId).sortBy('checkInAt'), [actorId], []);
  if (!hasRole('SUPERVISOR')) return <Card><Empty>Supervisors only.</Empty></Card>;

  const decide = async (visitId: string, decision: 'ACCEPTED' | 'REJECTED') => {
    await db.transaction('rw', db.visits, db.outbox, async () => {
      await db.visits.update(visitId, { review: decision, _pending: 1 });
      await syncManager.enqueue('visit', 'review', { visitId, decision });
    });
  };

  return (
    <Card title="Off-site check-ins">
      <p className="muted">Rejected visits do not count in the scorecard or in mileage claims.</p>
      {pending.length === 0 && <Empty>Nothing to review.</Empty>}
      <ul className="list">
        {pending.map((v) => (
          <li key={v.id}>
            <div>
              <strong>{v.repCode}</strong> at {v.storeCode} <PendingTag pending={v._pending} />
              <p className="muted">{v.visitDay} {v.checkInAt.slice(11, 16)} · {v.distanceM} m away · {v.reason}</p>
            </div>
            <div className="row">
              <button onClick={() => void decide(v.id, 'ACCEPTED')}>Accept</button>
              <button className="danger" onClick={() => void decide(v.id, 'REJECTED')}>Reject</button>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}
