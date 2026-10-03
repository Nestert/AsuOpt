import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { User, LoginRequest, RegisterRequest, AuthContextType } from '../interfaces/User';
import { authService, AUTH_UNAUTHORIZED_EVENT } from '../services/api';
const AuthContext = createContext<AuthContextType | undefined>(undefined);
export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const generation = useRef(0);
  const logout = useCallback(() => {
    generation.current += 1;
    localStorage.removeItem('token'); localStorage.removeItem('user');
    setUser(null); setIsLoading(false);
  }, []);
  const accept = (token: string, next: User) => {
    localStorage.setItem('token', token); localStorage.setItem('user', JSON.stringify(next));
    setUser(next); setIsLoading(false);
  };
  const login = async (credentials: LoginRequest) => {
    const current = ++generation.current;
    const response = await authService.login(credentials);
    if (current === generation.current) accept(response.token, response.user);
  };
  const register = async (credentials: RegisterRequest) => {
    const current = ++generation.current;
    const response = await authService.register(credentials);
    if (current === generation.current) accept(response.token, response.user);
  };
  const checkAuth = useCallback(async () => {
    const current = ++generation.current;
    const token = localStorage.getItem('token');
    try {
      if (token) {
        const next = await authService.getCurrentUser();
        if (current === generation.current && token === localStorage.getItem('token')) setUser(next);
      }
    } catch {
      if (current === generation.current) logout();
    } finally { if (current === generation.current) setIsLoading(false); }
  }, [logout]);
  useEffect(() => {
    window.addEventListener(AUTH_UNAUTHORIZED_EVENT, logout);
    void checkAuth();
    return () => { generation.current += 1; window.removeEventListener(AUTH_UNAUTHORIZED_EVENT, logout); };
  }, [checkAuth, logout]);
  return <AuthContext.Provider value={{ user, isAuthenticated: !!user, isLoading, login, register, logout, checkAuth }}>{children}</AuthContext.Provider>;
};
export const useAuth = (): AuthContextType => {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth должен использоваться внутри AuthProvider');
  return value;
};
