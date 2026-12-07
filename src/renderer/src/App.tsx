import { HashRouter, Route, Routes } from 'react-router-dom';
import AppShell from './components/AppShell';
import DashboardPage from './pages/DashboardPage';

/** Temporary placeholder for routes whose pages arrive in later tasks. */
function PagePlaceholder({ title }: { title: string }) {
  return (
    <section className="rounded-lg border border-dashed border-slate-300 bg-white px-4 py-16 text-center text-sm text-slate-400">
      {title}页面建设中
    </section>
  );
}

export default function App() {
  return (
    <HashRouter>
      <Routes>
        <Route element={<AppShell />}>
          <Route index element={<DashboardPage />} />
          <Route path="entry" element={<PagePlaceholder title="数据录入" />} />
          <Route path="shipments" element={<PagePlaceholder title="发货管理" />} />
          <Route path="rankings" element={<PagePlaceholder title="排行榜" />} />
          <Route path="skus" element={<PagePlaceholder title="SKU 管理" />} />
          <Route path="skus/:id" element={<PagePlaceholder title="SKU 详情" />} />
          <Route path="settings" element={<PagePlaceholder title="设置" />} />
        </Route>
      </Routes>
    </HashRouter>
  );
}
