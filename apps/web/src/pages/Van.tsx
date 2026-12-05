import { useLiveQuery } from 'dexie-react-hooks';
import { useState, type FormEvent } from 'react';
import { Card, Empty, Field } from '../components/ui';
import { db } from '../db/local';
import { useTerritory } from '../hooks/useTerritory';
import { syncManager } from '../sync/manager';

export function Van() {
  const { code, actorId, hasRole, fmt } = useTerritory();
  const [rep, setRep] = useState(actorId);
  const stock = useLiveQuery(() => db.vanStock.where('repCode').equals(rep).toArray(), [rep], []);
  const skus = useLiveQuery(() => db.skus.toArray(), [], []);
  const reps = useLiveQuery(async () => [...new Set((await db.stores.where('territoryCode').equals(code).toArray()).map((s) => s.repCode))].sort(), [code], []);
  const [load, setLoad] = useState<Record<string, number>>({});

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const lines = Object.entries(load).filter(([, n]) => n > 0).map(([sku, qty]) => ({ sku, qty }));
    if (!lines.length) return;
    await syncManager.enqueue('van', 'load', { territoryCode: code, repCode: rep, lines });
    setLoad({});
  };

  const value = stock.reduce((s, v) => s + v.qty * (skus.find((k) => k.code === v.sku)?.price ?? 0), 0);
  return (
    <>
      <Card title={`Van stock · ${rep}`} actions={hasRole('SUPERVISOR') && (
        <select value={rep} onChange={(e) => setRep(e.target.value)} style={{ width: 'auto' }}>{[...new Set([actorId, ...reps])].map((r) => <option key={r}>{r}</option>)}</select>
      )}>
        {stock.length === 0 && <Empty>No stock on this van.</Empty>}
        <table>
          <thead><tr><th>SKU</th><th className="num">Units</th></tr></thead>
          <tbody>{stock.map((v) => <tr key={v.id}><td>{v.sku}</td><td className={`num ${v.qty < 12 ? 'warn' : ''}`}>{v.qty}</td></tr>)}</tbody>
          <tfoot><tr><td>Value at trade price</td><td className="num">{fmt(value)}</td></tr></tfoot>
        </table>
      </Card>
      {hasRole('SUPERVISOR') && (
        <Card title="Load the van">
          <form className="form" onSubmit={submit}>
            <div className="grid">
              {skus.map((s) => <Field key={s.code} label={s.code}><input inputMode="numeric" value={load[s.code] || ''} onChange={(e) => setLoad({ ...load, [s.code]: Number(e.target.value.replace(/\D/g, '')) })} /></Field>)}
            </div>
            <button className="primary">Add to {rep}'s van</button>
            <p className="muted">Stock updates after the server confirms the load.</p>
          </form>
        </Card>
      )}
    </>
  );
}
