import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { OFF_SITE_REASONS, checkInStatus, distanceM, priceOrder, scoreAudit, stockShortfalls, type AuditInput, type AuditLine, type CheckInInput, type OrderInput } from '@fieldbeat/shared';
import { Card, Empty, Field, PendingTag, Stat } from '../components/ui';
import { db, type Sku, type Store, type Visit } from '../db/local';
import { getFix, today, useTerritory, type Fix } from '../hooks/useTerritory';
import { syncManager } from '../sync/manager';

export function StoreVisit() {
  const { code = '' } = useParams();
  const { territory, actorId, hasRole } = useTerritory();
  const store = useLiveQuery(() => db.stores.get(code), [code]);
  const visits = useLiveQuery(() => db.visits.where('storeCode').equals(code).reverse().sortBy('checkInAt'), [code], []);
  const openElsewhere = useLiveQuery(() => db.visits.where('[repCode+visitDay]').equals([actorId, today()]).filter((v) => !v.checkOutAt && v.storeCode !== code).first(), [actorId, code]);
  const [tab, setTab] = useState<'audit' | 'order'>('audit');

  if (!store || !territory) return <Card><Empty>Store not on this device.</Empty></Card>;
  const open = visits.find((v) => v.repCode === actorId && !v.checkOutAt);

  return (
    <>
      <Card title={store.code} actions={<span className="tag">{store.channel.toLowerCase()}</span>}>
        <p className="muted">Visited {visits.length} time(s) · last {visits[0]?.visitDay ?? 'never'} · pattern weeks {store.weeks.join(', ')}, day {store.weekday}</p>
        {!open && hasRole('REP') && (openElsewhere
          ? <p className="error">Check out of {openElsewhere.storeCode} first.</p>
          : <CheckIn store={store} radius={territory.geofenceM} />)}
      </Card>
      {open && (
        <>
          <VisitBar visit={open} />
          <div className="tabs">
            <button className={tab === 'audit' ? 'on' : ''} onClick={() => setTab('audit')}>Shelf audit</button>
            <button className={tab === 'order' ? 'on' : ''} onClick={() => setTab('order')}>Van order</button>
          </div>
          {tab === 'audit' ? <AuditForm visit={open} /> : <OrderForm visit={open} />}
        </>
      )}
    </>
  );
}

function CheckIn({ store, radius }: { store: Store; radius: number }) {
  const { actorId } = useTerritory();
  const [fix, setFix] = useState<Fix | null | undefined>(undefined);
  const [reason, setReason] = useState<(typeof OFF_SITE_REASONS)[number]>('GPS_POOR');
  const [busy, setBusy] = useState(false);
  const distance = fix ? distanceM(fix, store) : null;
  const status = fix ? checkInStatus(distance!, radius, fix.accuracyM) : 'OFF_SITE';

  const locate = async () => { setBusy(true); setFix(await getFix()); setBusy(false); };
  const go = async () => {
    const input: CheckInInput = {
      id: crypto.randomUUID(), storeCode: store.code, at: new Date().toISOString(),
      lat: fix?.lat ?? 0, lng: fix?.lng ?? 0, accuracyM: Math.min(5_000, Math.round(fix?.accuracyM ?? 5_000)), reason: status === 'OFF_SITE' ? reason : null,
    };
    await db.transaction('rw', db.visits, db.outbox, async () => {
      await db.visits.put({ ...input, territoryCode: store.territoryCode, repCode: actorId, visitDay: input.at.slice(0, 10), checkInAt: input.at, checkOutAt: null, distanceM: distance ?? 0, status, review: status === 'OFF_SITE' ? 'PENDING' : 'NONE', _pending: 1 });
      await syncManager.enqueue('visit', 'checkIn', input, { table: 'visits', id: input.id });
    });
  };

  if (fix === undefined) return <button className="primary block" onClick={() => void locate()} disabled={busy}>{busy ? 'Getting location…' : 'Check in'}</button>;
  return (
    <div className="form">
      <p className={status === 'ON_SITE' ? 'ok' : 'warn'}>
        {fix ? `${distance} m from the store (±${Math.round(fix.accuracyM)} m) · ${status === 'ON_SITE' ? 'on site' : 'outside the ' + radius + ' m geofence'}` : 'No GPS fix available.'}
      </p>
      {status === 'OFF_SITE' && (
        <Field label="Reason (sent to your supervisor)">
          <select value={reason} onChange={(e) => setReason(e.target.value as typeof reason)}>{OFF_SITE_REASONS.map((r) => <option key={r}>{r}</option>)}</select>
        </Field>
      )}
      <div className="row"><button className="primary" onClick={() => void go()}>Confirm check-in</button><button onClick={() => void locate()}>Retry GPS</button></div>
    </div>
  );
}

function VisitBar({ visit }: { visit: Visit }) {
  const out = async () => {
    const at = new Date().toISOString();
    await db.transaction('rw', db.visits, db.outbox, async () => {
      await db.visits.update(visit.id, { checkOutAt: at, _pending: 1 });
      await syncManager.enqueue('visit', 'checkOut', { id: visit.id, at });
    });
  };
  return (
    <div className="banner row between">
      <span>Checked in {visit.checkInAt.slice(11, 16)} · {visit.status === 'ON_SITE' ? 'on site' : `off site (${visit.reason})`} <PendingTag pending={visit._pending} /></span>
      <button onClick={() => void out()}>Check out</button>
    </div>
  );
}

function AuditForm({ visit }: { visit: Visit }) {
  const skus = useLiveQuery(() => db.skus.orderBy('category').toArray(), [], []);
  const done = useLiveQuery(() => db.audits.where('visitId').equals(visit.id).first(), [visit.id]);
  const [lines, setLines] = useState<Record<string, AuditLine>>({});
  const [category, setCategory] = useState<Record<string, number>>({});
  if (done) return <AuditResult score={done.score} oos={done.outOfStock ?? []} off={done.offPrice ?? []} pending={done._pending} />;

  const line = (s: Sku): AuditLine => lines[s.code] ?? { sku: s.code, inStock: true, facings: 0, categoryFacings: 0, price: null };
  const all = skus.map((s) => ({ ...line(s), categoryFacings: category[s.category] ?? 0 }));
  const valid = all.length > 0 && all.every((l) => l.facings <= l.categoryFacings);
  const preview = valid ? scoreAudit(all, skus.map((s) => ({ sku: s.code, rrp: s.rrp, priceToleranceBps: s.priceToleranceBps, targetShareBps: s.targetShareBps }))) : null;
  const set = (s: Sku, patch: Partial<AuditLine>) => setLines({ ...lines, [s.code]: { ...line(s), ...patch } });

  const submit = async () => {
    if (!preview) return;
    const input: AuditInput = { id: crypto.randomUUID(), visitId: visit.id, lines: all };
    await db.transaction('rw', db.audits, db.outbox, async () => {
      await db.audits.put({ ...input, ...preview, _pending: 1 });
      await syncManager.enqueue('audit', 'submit', input, { table: 'audits', id: input.id });
    });
  };

  const cats = [...new Set(skus.map((s) => s.category))];
  return (
    <Card title="Shelf audit">
      {cats.map((c) => (
        <section key={c} className="cat">
          <div className="row between"><h3>{c.replace('_', ' ').toLowerCase()}</h3>
            <label className="mini">category facings <input inputMode="numeric" value={category[c] ?? ''} onChange={(e) => setCategory({ ...category, [c]: Number(e.target.value.replace(/\D/g, '')) })} /></label>
          </div>
          {skus.filter((s) => s.category === c).map((s) => {
            const l = line(s);
            return (
              <div key={s.code} className={`sku ${l.inStock ? '' : 'oos'}`}>
                <label className="check"><input type="checkbox" checked={l.inStock} onChange={(e) => set(s, { inStock: e.target.checked, facings: e.target.checked ? l.facings : 0 })} /> <strong>{s.code}</strong></label>
                <label className="mini">facings <input inputMode="numeric" disabled={!l.inStock} value={l.facings || ''} onChange={(e) => set(s, { facings: Number(e.target.value.replace(/\D/g, '')) })} /></label>
                <label className="mini">price <input inputMode="numeric" disabled={!l.inStock} value={l.price ?? ''} placeholder={String(s.rrp)} onChange={(e) => set(s, { price: e.target.value ? Number(e.target.value.replace(/\D/g, '')) : null })} /></label>
              </div>
            );
          })}
        </section>
      ))}
      {!valid && <p className="warn">Enter category facings: they must be at least the sum of our facings.</p>}
      {preview && <AuditResult score={preview.score} oos={preview.outOfStock} off={preview.offPrice} />}
      <button className="primary block" disabled={!preview} onClick={() => void submit()}>Submit audit</button>
    </Card>
  );
}

function AuditResult({ score, oos, off, pending }: { score: number; oos: string[]; off: string[]; pending?: 1 }) {
  return (
    <div className="score">
      <div className={`ring ${score >= 80 ? 'good' : score >= 60 ? 'mid' : 'low'}`}>{score}</div>
      <div>
        <p className="muted">Out of stock: {oos.length ? oos.join(', ') : 'none'}</p>
        <p className="muted">Off price: {off.length ? off.join(', ') : 'none'}</p>
        <PendingTag pending={pending} />
      </div>
    </div>
  );
}

function OrderForm({ visit }: { visit: Visit }) {
  const { fmt } = useTerritory();
  const skus = useLiveQuery(() => db.skus.toArray(), [], []);
  const van = useLiveQuery(() => db.vanStock.where('repCode').equals(visit.repCode).toArray(), [visit.repCode], []);
  const orders = useLiveQuery(() => db.orders.where('visitId').equals(visit.id).toArray(), [visit.id], []);
  const [qty, setQty] = useState<Record<string, number>>({});
  const lines = Object.entries(qty).filter(([, n]) => n > 0).map(([sku, n]) => ({ sku, qty: n }));
  const priced = lines.length ? priceOrder(lines, skus.map((s) => ({ sku: s.code, price: s.price, buyNGetOne: s.buyNGetOne }))) : null;
  const vanMap = Object.fromEntries(van.map((v) => [v.sku, v.qty]));
  const short = priced ? stockShortfalls(priced.units, vanMap) : [];

  const submit = async () => {
    if (!priced || short.length) return;
    const input: OrderInput = { id: crypto.randomUUID(), visitId: visit.id, lines };
    await db.transaction('rw', db.orders, db.vanStock, db.outbox, async () => {
      await db.orders.put({ id: input.id, visitId: visit.id, storeCode: visit.storeCode, repCode: visit.repCode, lines: priced.lines, total: priced.total, _pending: 1 });
      for (const [sku, n] of Object.entries(priced.units)) await db.vanStock.update(`${visit.repCode}:${sku}`, { qty: (vanMap[sku] ?? 0) - n });
      await syncManager.enqueue('order', 'place', input, { table: 'orders', id: input.id });
    });
    setQty({});
  };

  return (
    <Card title="Van order">
      <table>
        <thead><tr><th>SKU</th><th className="num">Price</th><th className="num">Van</th><th className="num">Qty</th></tr></thead>
        <tbody>
          {skus.map((s) => (
            <tr key={s.code}>
              <td>{s.code}{s.buyNGetOne > 0 && <small className="deal"> {s.buyNGetOne}+1</small>}</td>
              <td className="num">{fmt(s.price)}</td>
              <td className="num">{vanMap[s.code] ?? 0}</td>
              <td className="num"><input className="qty" inputMode="numeric" value={qty[s.code] || ''} onChange={(e) => setQty({ ...qty, [s.code]: Number(e.target.value.replace(/\D/g, '')) })} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      {priced && (
        <div className="grid" style={{ marginTop: '0.75rem' }}>
          <Stat label="Total" value={fmt(priced.total)} />
          <Stat label="Free units" value={priced.lines.reduce((s, l) => s + l.free, 0)} tone="ok" />
        </div>
      )}
      {short.map((s) => <p key={s} className="error">{s}</p>)}
      <button className="primary block" disabled={!priced || short.length > 0} onClick={() => void submit()}>Deliver from van</button>
      {orders.length > 0 && <ul className="list">{orders.map((o) => <li key={o.id}><span>Order <PendingTag pending={o._pending} /></span><span className="num">{fmt(o.total)}</span></li>)}</ul>}
    </Card>
  );
}
