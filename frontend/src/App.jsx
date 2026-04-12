import { useMemo, useState } from 'react';
import { useAuth } from './context/AuthContext.jsx';
import LoginPage from './pages/LoginPage.jsx';
import DashboardShell from './pages/DashboardShell.jsx';

const views = ['dashboard', 'leaderboard', 'projector'];

function App() {
  const { user } = useAuth();
  const [view, setView] = useState('dashboard');

  const navItems = useMemo(
    () => [
      { label: 'Overview', key: 'dashboard' },
      { label: 'Leaderboard', key: 'leaderboard' },
      { label: 'Projector', key: 'projector', adminOnly: true }
    ],
    []
  );

  if (!user) {
    return <LoginPage />;
  }

  return (
    <div className="min-h-screen px-4 py-6 sm:px-8">
      <div className="mx-auto max-w-7xl">
        <DashboardShell view={view} onNavigate={setView} navItems={navItems} />
      </div>
    </div>
  );
}

export default App;
