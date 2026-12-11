import { HashRouter, Navigate, Route, Routes, useParams } from 'react-router-dom';
import AppShell from './components/AppShell';
import DashboardPage from './pages/DashboardPage';
import DataEntryPage from './pages/DataEntryPage';
import RankingsPage from './pages/RankingsPage';
import SettingsPage from './pages/SettingsPage';
import ShipmentsPage from './pages/ShipmentsPage';
import SkuDetailPage from './pages/SkuDetailPage';
import SkusPage from './pages/SkusPage';

/** /skus/:id wrapper: parse the route param into the numeric skuId prop. */
function SkuDetailRoute() {
  const { id } = useParams();
  const skuId = Number(id);
  if (!Number.isInteger(skuId) || skuId <= 0) {
    return <Navigate replace to="/skus" />;
  }
  return <SkuDetailPage skuId={skuId} />;
}

export default function App() {
  return (
    <HashRouter>
      <Routes>
        <Route element={<AppShell />}>
          <Route index element={<DashboardPage />} />
          <Route path="entry" element={<DataEntryPage />} />
          <Route path="shipments" element={<ShipmentsPage />} />
          <Route path="rankings" element={<RankingsPage />} />
          <Route path="skus" element={<SkusPage />} />
          <Route path="skus/:id" element={<SkuDetailRoute />} />
          <Route path="settings" element={<SettingsPage />} />
        </Route>
      </Routes>
    </HashRouter>
  );
}
