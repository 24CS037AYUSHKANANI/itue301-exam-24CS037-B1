import { createContext, useContext, useState } from 'react';

const AuthContext = createContext(null);

const TOKEN_KEY = 'swiftparcel_token';
const CUSTOMER_KEY = 'swiftparcel_customer';

function getStoredCustomer() {
  try {
    const raw = localStorage.getItem(CUSTOMER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function AuthProvider({ children }) {
  const [token, setToken] = useState(() => localStorage.getItem(TOKEN_KEY) || null);
  const [customer, setCustomer] = useState(() => getStoredCustomer());

  const role = customer?.role || null;

  function login(newToken, newCustomer) {
    setToken(newToken);
    setCustomer(newCustomer);
    localStorage.setItem(TOKEN_KEY, newToken);
    localStorage.setItem(CUSTOMER_KEY, JSON.stringify(newCustomer));
  }

  function logout() {
    setToken(null);
    setCustomer(null);
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(CUSTOMER_KEY);
  }

  return (
    <AuthContext.Provider value={{ customer, token, role, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used inside an AuthProvider');
  }
  return context;
}

export default AuthContext;
