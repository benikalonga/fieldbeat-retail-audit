import { useLiveQuery } from 'dexie-react-hooks';
import { Navigate, Route, Routes } from 'react-router-dom';
import { Layout, type NavItem } from './components/Layout';
import { db } from './db/local';
import { useTerritory } from './hooks/useTerritory';
import { Claims } from './pages/Claims';
import { Plan } from './pages/Plan';
import { Review } from './pages/Review';
import { Scorecard } from './pages/Scorecard';
import { Settings } from './pages/Settings';
import { StoreVisit } from './pages/StoreVisit';
import { SyncIssues } from './pages/SyncIssues';
import { Van } from './pages/Van';

export function App() {
  const { code, actorId, hasRole } = useTerritory();
  const pendingReviews = useLiveQuery(() => db.visits.where('review').equals('PENDING').filter((v) => v.repCode !== actorId).count(), [actorId], 0);
  const nav: NavItem[] = [
    { to: '/', label: 'Plan' },
    { to: '/van', label: 'Van' },
    { to: '/claims', label: 'Mileage' },
    ...(hasRole('SUPERVISOR') ? [{ to: '/review', label: 'Review', badge: pendingReviews }, { to: '/scorecard', label: 'Scorecard' }] : []),
    { to: '/sync', label: 'Sync' },
    { to: '/settings', label: 'Device' },
  ];
  return (
    <Layout title="Fieldbeat" who={`${actorId} · ${code}`} nav={nav}>
      <Routes>
        <Route path="/" element={<Plan />} />
        <Route path="/store/:code" element={<StoreVisit />} />
        <Route path="/van" element={<Van />} />
        <Route path="/claims" element={<Claims />} />
        <Route path="/review" element={<Review />} />
        <Route path="/scorecard" element={<Scorecard />} />
        <Route path="/sync" element={<SyncIssues />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  );
}
