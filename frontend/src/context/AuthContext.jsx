import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { loginUser, logoutUser } from '../lib/api.js';

const AuthContext = createContext(null);

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('ptpUser')) || null;
    } catch {
      return null;
    }
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const signIn = async (username) => {
    setLoading(true);
    setError(null);
    try {
      const data = await loginUser({ username });
      setUser(data);
      localStorage.setItem('ptpUser', JSON.stringify(data));
      return data;
    } catch (err) {
      setError(err.message || 'Unable to login');
      throw err;
    } finally {
      setLoading(false);
    }
  };

  const signOut = async () => {
    if (user?.username) {
      await logoutUser(user.username);
    }
    setUser(null);
    localStorage.removeItem('ptpUser');
  };

  useEffect(() => {
    if (!user) return;
    localStorage.setItem('ptpUser', JSON.stringify(user));
  }, [user]);

  const value = useMemo(() => ({ user, loading, error, signIn, signOut }), [user, loading, error]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = () => useContext(AuthContext);
