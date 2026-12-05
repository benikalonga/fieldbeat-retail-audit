import { useEffect, useState } from 'react';
import { Card, Empty } from '../components/ui';
import { today, useTerritory } from '../hooks/useTerritory';
import { apiGet } from '../sync/api';

interface Row { rep: string; planned: number; visited: number; strikeRateBps: number; onSiteBps: number; avgScore: number; orderValue: number }
interface Issue { store_code: string; audits: number; avg_score: number; availability_bps: number; price_bps: number }
const pct = (bps: number) => `${(bps / 100).toFixed(0)}%`;

export function Scorecard() {
  const { code, fmt } = useTerritory();
  const [from, setFrom] = useState(today().slice(0, 8) + '01');
  const [to, setTo] = useState(today());
  const [rows, setRows] = useState<Row[]>([]);
  const [issues, setIssues] = useState<Issue[]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    setError('');
    const qs = `territory=${code}&from=${from}&to=${to}`;
    Promise.all([apiGet<{ rows: Row[] }>(`/reports/scorecard?${qs}`).then((r) => setRows(r.rows)), apiGet<{ rows: Issue[] }>(`/reports/shelf-issues?${qs}`).then((r) => setIssues(r.rows))])
      .catch((e: Error) => setError(navigator.onLine ? e.message : 'The scorecard needs a connection.'));
  }, [code, from, to]);

  return (
    <>
      <Card title="Team scorecard" actions={<div className="row"><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /><input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>}>
        {error && <p className="error">{error}</p>}
        <table>
          <thead><tr><th>Rep</th><th className="num">Strike rate</th><th className="num">On site</th><th className="num">Audit</th><th className="num">Orders</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.rep}><td>{r.rep}</td><td className="num">{pct(r.strikeRateBps)} <small className="muted">{r.visited}/{r.planned}</small></td><td className="num">{pct(r.onSiteBps)}</td><td className="num">{r.avgScore}</td><td className="num">{fmt(r.orderValue)}</td></tr>)}</tbody>
        </table>
      </Card>
      <Card title="Weakest shelves">
        {issues.length === 0 && <Empty>No audits in this period.</Empty>}
        <table>
          <thead><tr><th>Store</th><th className="num">Audits</th><th className="num">Score</th><th className="num">Availability</th><th className="num">Price</th></tr></thead>
          <tbody>{issues.map((i) => <tr key={i.store_code}><td>{i.store_code}</td><td className="num">{i.audits}</td><td className="num">{i.avg_score}</td><td className="num">{pct(i.availability_bps)}</td><td className="num">{pct(i.price_bps)}</td></tr>)}</tbody>
        </table>
      </Card>
    </>
  );
}
