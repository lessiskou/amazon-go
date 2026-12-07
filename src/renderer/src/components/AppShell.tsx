import { NavLink, Outlet } from 'react-router-dom';

const NAV_ITEMS = [
  { to: '/', label: '工作台', end: true },
  { to: '/entry', label: '数据录入', end: false },
  { to: '/shipments', label: '发货管理', end: false },
  { to: '/rankings', label: '排行榜', end: false },
  { to: '/skus', label: 'SKU 管理', end: false },
  { to: '/settings', label: '设置', end: false },
] as const;

/** App frame: brand header with the Chinese nav and the routed page outlet. */
export default function AppShell() {
  return (
    <div className="flex min-h-screen flex-col bg-slate-50 text-slate-800">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-6 py-3">
          <a href="#/" className="text-lg font-semibold tracking-wide">
            亚马逊库存管家
          </a>
          <nav className="flex flex-wrap items-center gap-1 text-sm">
            {NAV_ITEMS.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `rounded-md px-3 py-1.5 transition ${
                    isActive
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-6">
        <Outlet />
      </main>
    </div>
  );
}
