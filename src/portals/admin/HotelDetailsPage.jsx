import { useEffect, useState } from 'react';
import { ArrowLeft, Building2, MapPin, User } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { api, money } from '../../shared/api.js';
import { ErrorNotice, Loading, StatusBadge } from '../../shared/PageFeedback.jsx';

export default function HotelDetailsPage() {
  const { hotelId } = useParams();
  const [hotel, setHotel] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  async function load() {
    try {
      const result = await api(`/admin/hotels/${hotelId}`);
      setHotel(result.hotel);
      setError('');
    } catch (reason) { setError(reason.message); }
  }
  useEffect(() => { load(); }, [hotelId]);
  async function decide(action) {
    const reason = action === 'reject' ? window.prompt('Enter a reason for rejecting this application:') : '';
    if (action === 'reject' && !reason?.trim()) return;
    setBusy(true);
    setError('');
    try {
      await api(`/hotels/${hotelId}/${action}`, {
        method: 'PATCH',
        body: action === 'reject' ? { reason: reason.trim() } : {}
      });
      setNotice(`Hotel ${action === 'approve' ? 'approved' : 'rejected'}; the manager has been notified.`);
      await load();
    } catch (reason) { setError(reason.message); } finally { setBusy(false); }
  }
  if (error && !hotel) return <main className="section-wrap account-page"><ErrorNotice message={error} /><Link className="button button-outline" to="/admin">Back to admin</Link></main>;
  if (!hotel) return <Loading />;
  return <main className="section-wrap account-page admin-detail-page">
    <Link className="text-button" to="/admin"><ArrowLeft size={16} /> Admin console</Link>
    <div className="page-heading"><span className="eyebrow">HOTEL REVIEW</span><h1>{hotel.name}</h1><p><MapPin size={15} /> {hotel.city}, {hotel.country}</p></div>
    {error && <ErrorNotice message={error} />}{notice && <p className="success-message">{notice}</p>}
    <section className="portal-card booking-detail-card">
      <div className="portal-card-heading"><div><span className="eyebrow">LISTING STATUS</span><h2><Building2 size={20} /> Property details</h2></div><StatusBadge status={hotel.status} /></div>
      <p>{hotel.description || 'No hotel description provided.'}</p>
      <div className="booking-detail-grid">
        <div><span>{hotel.manager_id ? 'Assigned manager' : 'Applicant'}</span><strong><User size={16} /> {hotel.manager_name || hotel.applicant_name || 'Unassigned'}</strong></div>
        <div><span>{hotel.manager_id ? 'Manager email' : 'Applicant email'}</span><strong>{hotel.manager_email || hotel.applicant_email || '—'}</strong></div>
        <div><span>Address</span><strong>{hotel.address || hotel.city}</strong></div>
        <div><span>Submitted</span><strong>{new Date(hotel.created_at).toLocaleDateString()}</strong></div>
        {hotel.reviewed_at && <div><span>Reviewed</span><strong>{new Date(hotel.reviewed_at).toLocaleDateString()}</strong></div>}
      </div>
      {hotel.rejection_reason && <div className="error-notice"><strong>Rejection reason:</strong> {hotel.rejection_reason}</div>}
      {hotel.room_types?.length > 0 && <div className="admin-room-types"><h3>Room inventory</h3><div className="table-wrap"><table><thead><tr><th>Room type</th><th>Capacity</th><th>Units</th><th>Rate</th><th>Amenities</th></tr></thead><tbody>{hotel.room_types.map((type) => <tr key={type.id}><td><strong>{type.name}</strong><small className="table-sub">{type.description}</small></td><td>{type.capacity}</td><td>{type.units}</td><td>{money(type.price)}</td><td>{(type.amenities || []).join(', ')}</td></tr>)}</tbody></table></div></div>}
      {hotel.status === 'PENDING' && <div className="confirmation-actions"><button className="button button-primary" disabled={busy} onClick={() => decide('approve')}>Approve hotel</button><button className="button button-outline danger-text" disabled={busy} onClick={() => decide('reject')}>Reject submission</button></div>}
    </section>
  </main>;
}
