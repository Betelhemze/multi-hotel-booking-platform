import { useEffect, useState } from 'react';
import { ArrowLeft, User } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, datesLabel, money } from '../../shared/api.js';
import { ErrorNotice, Loading, StatusBadge } from '../../shared/PageFeedback.jsx';

export default function UserDetailsPage({ currentUserId, signOut }) {
  const { userId } = useParams();
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  async function load() {
    try { setData(await api(`/admin/users/${userId}`)); setError(''); } catch (reason) { setError(reason.message); }
  }
  useEffect(() => { load(); }, [userId]);
  async function updateRole(role) {
    setError('');
    setNotice('');
    setBusy(true);
    try {
      await api(`/admin/users/${userId}/role`, { method: 'PATCH', body: { role } });
      setNotice('User role updated.');
      await load();
    } catch (reason) { setError(reason.message); } finally { setBusy(false); }
  }
  async function updateStatus(isActive) {
    setError('');
    setNotice('');
    setBusy(true);
    try {
      await api(`/admin/users/${userId}/status`, { method: 'PATCH', body: { isActive } });
      if (!isActive && String(userId) === String(currentUserId)) {
        signOut();
        navigate('/login', { replace: true });
        return;
      }
      setNotice(`User account ${isActive ? 'activated' : 'deactivated'}.`);
      await load();
    } catch (reason) { setError(reason.message); } finally { setBusy(false); }
  }
  if (error && !data) return <main className="section-wrap account-page"><ErrorNotice message={error} /><Link className="button button-outline" to="/admin">Back to admin</Link></main>;
  if (!data) return <Loading />;
  const { user, bookings } = data;
  return <main className="section-wrap account-page admin-detail-page">
    <Link className="text-button" to="/admin"><ArrowLeft size={16} /> Admin console</Link>
    <div className="page-heading"><span className="eyebrow">ACCOUNT DETAILS</span><h1>{user.name}</h1><p>{user.email}</p></div>
    {error && <ErrorNotice message={error} />}{notice && <p className="success-message">{notice}</p>}
    <section className="portal-card booking-detail-card">
      <div className="portal-card-heading"><div><span className="eyebrow">PLATFORM ACCOUNT</span><h2><User size={20} /> User profile</h2></div><span className="subtle-label">Joined {new Date(user.created_at).toLocaleDateString()}</span></div>
      <div className="booking-detail-grid">
        <div><span>Email</span><strong>{user.email}</strong></div>
        <div><span>Bookings</span><strong>{user.bookings}</strong></div>
        <div><span>Role</span><strong>{user.role === 'HOTEL_MANAGER' ? <span className="status-badge status-confirmed">HOTEL_MANAGER</span> : <select className="role-select" disabled={busy} value={user.role} onChange={(event) => updateRole(event.target.value)}><option>CUSTOMER</option><option>ADMIN</option></select>}</strong></div>
        <div><span>Account status</span><strong><span className={`status-badge status-${user.is_active ? 'confirmed' : 'cancelled'}`}>{user.is_active ? 'ACTIVE' : 'INACTIVE'}</span></strong></div>
        {user.managed_hotel && <div><span>Managed hotel</span><strong><Link to={`/admin/hotels/${user.managed_hotel.id}`}>{user.managed_hotel.name} · {user.managed_hotel.status}</Link></strong></div>}
      </div>
      {user.role === 'HOTEL_MANAGER' && <p className="subtle-label">Manager privileges are assigned through approved hotel applications. Reassign or close the hotel before changing this role.</p>}
      <button className={`button ${user.is_active ? 'button-outline danger-text' : 'button-primary'}`} disabled={busy} onClick={() => updateStatus(!user.is_active)}>{user.is_active ? 'Deactivate account' : 'Activate account'}</button>
    </section>
    <section className="portal-card">
      <div className="portal-card-heading"><div><span className="eyebrow">CUSTOMER HISTORY</span><h2>Recent bookings</h2></div></div>
      {!bookings.length ? <p className="empty-inline">No customer bookings are associated with this account.</p> : <div className="table-wrap"><table><thead><tr><th>Reference</th><th>Hotel</th><th>Dates</th><th>Total</th><th>Status</th></tr></thead><tbody>{bookings.map((booking) => <tr key={booking.id}><td className="mono">{booking.reference}</td><td>{booking.hotel_name}</td><td>{datesLabel(booking.check_in?.slice(0, 10), booking.check_out?.slice(0, 10))}</td><td>{money(booking.total)}</td><td><StatusBadge status={booking.status} /></td></tr>)}</tbody></table></div>}
    </section>
    <section className="portal-card">
      <div className="portal-card-heading"><div><span className="eyebrow">ADMINISTRATIVE HISTORY</span><h2>Related activity</h2></div></div>
      {!data.activity.length ? <p className="empty-inline">No administrative activity is associated with this account.</p> : <div className="table-wrap"><table><thead><tr><th>Action</th><th>Resource</th><th>Description</th><th>Time</th></tr></thead><tbody>{data.activity.map((item) => <tr key={item.id}><td>{item.action.replaceAll('_', ' ')}</td><td>{item.entity} {item.entity_id}</td><td>{item.metadata?.description || item.metadata?.newRole || item.metadata?.reason || '—'}</td><td>{new Date(item.created_at).toLocaleString()}</td></tr>)}</tbody></table></div>}
    </section>
  </main>;
}
