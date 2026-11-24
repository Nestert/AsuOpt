import { Layout } from 'antd';
import { LogoutOutlined } from '@ant-design/icons';
import { Link, NavLink, Outlet } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import './account.css';

export default function AccountLayout() {
  const { user } = useAuth();
  return <Layout className="account-shell">
    <header className="account-top">
      <div className="account-brand"><span className="brand-mark" aria-hidden>АО</span><strong>АСУ-Оптимизация</strong></div>
      <div className="account-top-links"><Link to="/">К рабочему месту</Link><Link to="/projects">Проекты</Link>
        <Link to="/logout"><LogoutOutlined aria-hidden /> Выйти</Link></div>
    </header>
    <div className="account-area">
      {user?.role === 'admin' && <nav className="account-navigation" aria-label="Настройки аккаунта">
        <NavLink to="/account" end>Аккаунт</NavLink><NavLink to="/admin/users">Пользователи</NavLink>
        <NavLink to="/admin/operations">Состояние сервиса</NavLink>
      </nav>}
      <Outlet />
    </div>
  </Layout>;
}
