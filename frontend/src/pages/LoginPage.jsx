import { useState } from 'react';
import { useAuth } from '../context/AuthContext.jsx';

function LoginPage() {
  const { signIn, loading, error } = useAuth();
  const [username, setUsername] = useState('');
  const [message, setMessage] = useState(null);

  const handleSubmit = async (event) => {
    event.preventDefault();
    try {
      await signIn(username);
      setMessage(null);
    } catch (err) {
      setMessage(err.message);
    }
  };

  return (
    <div className="grid min-h-screen place-items-center px-4 py-10">
      <div className="w-full max-w-xl space-y-8 rounded-[32px] border border-white/10 bg-slate-900/80 p-10 shadow-glow backdrop-blur-xl">
        <div className="space-y-3 text-center">
          <p className="text-sm uppercase tracking-[0.4em] text-cyan-300/80">Pitch the Product</p>
          <h1 className="text-4xl font-semibold text-white">Login to your event dashboard</h1>
          <p className="text-slate-400">Enter a username to join as admin, judge, or participant. No password needed.</p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5">
          <label className="block space-y-2 text-sm text-slate-300">
            Username
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="w-full rounded-3xl border border-slate-700 bg-slate-950/80 px-4 py-3 text-white outline-none transition focus:border-cyan-400 focus:ring-2 focus:ring-cyan-500/20"
              placeholder="admin, judge1, team-alpha"
            />
          </label>
          {(error || message) && <p className="text-sm text-rose-300">{message || error}</p>}
          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-3xl bg-gradient-to-r from-cyan-400 to-violet-500 px-6 py-3 text-base font-semibold text-slate-950 shadow-lg shadow-cyan-500/20 transition hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {loading ? 'Signing in…' : 'Login'}
          </button>
        </form>
      </div>
    </div>
  );
}

export default LoginPage;
