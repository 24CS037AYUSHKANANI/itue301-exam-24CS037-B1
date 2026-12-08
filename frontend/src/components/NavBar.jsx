import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

function NavBar() {
  const { customer, token, role, logout } = useAuth();
  const navigate = useNavigate();

  function handleLogout() {
    logout();
    navigate('/');
  }

  const homePath = !token ? '/' : role === 'agent' ? '/agent' : '/my-parcels';

  return (
    <header className="navbar">
      <div className="navbar-inner">
        <Link to={homePath} className="brand">
          <span className="brand-mark">SP</span>
          <span>SwiftParcel</span>
        </Link>

        <nav className="nav-links">
          {!token ? (
            <Link to="/" className="nav-link">
              Login / Register
            </Link>
          ) : (
            <>
              {role === 'agent' ? (
                <Link to="/agent" className="nav-link">
                  Agent Panel
                </Link>
              ) : (
                <>
                  <Link to="/book" className="nav-link">
                    Book Parcel
                  </Link>
                  <Link to="/my-parcels" className="nav-link">
                    My Parcels
                  </Link>
                </>
              )}

              <div className="nav-user">
                <span className="user-badge">
                  {customer?.name} ({role})
                </span>
                <button type="button" className="btn btn-outline btn-sm" onClick={handleLogout}>
                  Logout
                </button>
              </div>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}

export default NavBar;
