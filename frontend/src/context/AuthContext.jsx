import { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { authApi, userApi, TOKEN_KEY, USER_KEY } from '../services/api';

const AuthContext = createContext(null);
export const useAuth = () => useContext(AuthContext);

// Obs.: localStorage é simples para desenvolvimento. Em produção, prefira cookie httpOnly emitido pelo backend.
export function AuthProvider({ children }) {
  const [token, setToken] = useState(() => localStorage.getItem(TOKEN_KEY));
  const [user, setUser] = useState(() => JSON.parse(localStorage.getItem(USER_KEY) || 'null'));

  const persist = useCallback(({ token: t, user: u }) => {
    localStorage.setItem(TOKEN_KEY, t);
    localStorage.setItem(USER_KEY, JSON.stringify(u));
    setToken(t); setUser(u);
  }, []);

  const logout = useCallback(() => {
    localStorage.removeItem(TOKEN_KEY); localStorage.removeItem(USER_KEY);
    setToken(null); setUser(null);
  }, []);

  useEffect(() => {
    window.addEventListener('auth:logout', logout); // disparado pelo interceptador em respostas 401
    return () => window.removeEventListener('auth:logout', logout);
  }, [logout]);

  const login = async (data) => persist(await authApi.login(data));
  const register = async (data) => persist(await authApi.register(data));
  const socialLogin = async (provider) => { const r = await authApi.social(provider); if (r) persist(r); };
  const updateUser = async (data) => {
    const { token: newToken, ...updated } = await userApi.update(data); // trocar a senha devolve um token novo
    if (newToken) { localStorage.setItem(TOKEN_KEY, newToken); setToken(newToken); }
    localStorage.setItem(USER_KEY, JSON.stringify(updated)); setUser(updated);
  };
  // Senha redefinida: o backend já devolve uma sessão nova (as antigas foram encerradas).
  const resetPassword = async (data) => { const r = await authApi.resetPassword(data); persist(r); return r.user; };
  const completeSocialLogin = async (newToken) => { // volta do login social: token chega pelo fragmento da URL
    localStorage.setItem(TOKEN_KEY, newToken);
    try { const u = await userApi.me(); persist({ token: newToken, user: u }); return u; }
    catch (e) { localStorage.removeItem(TOKEN_KEY); throw e; }
  };

  return (
    <AuthContext.Provider value={{ user, token, isAuthenticated: !!token, login, register, socialLogin, completeSocialLogin, resetPassword, logout, updateUser }}>
      {children}
    </AuthContext.Provider>
  );
}
