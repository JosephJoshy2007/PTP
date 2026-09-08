import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { loginUser, registerUser, logoutUser } from '../lib/api.js';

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

  const signIn = async (username, password) => {
    setLoading(true);
    setError(null);
    try {
      const data = await loginUser({ username, password });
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

  const register = async (username, password) => {
    setLoading(true);
    setError(null);
    try {
      const data = await registerUser({ username, password });
      setUser(data);
      localStorage.setItem('ptpUser', JSON.stringify(data));
      return data;
    } catch (err) {
      setError(err.message || 'Unable to register');
      throw err;
    } finally {
      setLoading(false);
    }
  };

  const signOut = async () => {
    if (user?.username) {
      try {
        await logoutUser(user.username);
      } catch {
        // Ignore errors during logout (e.g., already force-logged out)
      }
    }
    setUser(null);
    localStorage.removeItem('ptpUser');
  };

  useEffect(() => {
    if (!user) return;
    localStorage.setItem('ptpUser', JSON.stringify(user));
  }, [user]);

  const value = useMemo(() => ({ user, loading, error, signIn, register, signOut }), [user, loading, error]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = () => useContext(AuthContext);
