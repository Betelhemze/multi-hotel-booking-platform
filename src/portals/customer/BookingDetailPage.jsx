import { useEffect, useState } from 'react';
import { ArrowLeft, CalendarDays, MapPin } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, datesLabel, money } from '../../shared/api.js';
import { ErrorNotice, Loading, StatusBadge } from '../../shared/PageFeedback.jsx';

export default function BookingDetailPage() {
  const { bookingId } = useParams();
  const navigate = useNavigate();
  const [booking, setBooking] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api(`/bookings/${bookingId}`).then((result) => setBooking(result.booking))
      .catch((reason) => setError(reason.message)).finally(() => setLoading(false));
  }, [bookingId]);
  async function cancel() {
    if (!window.confirm('Cancel this reservation?')) return;
    setBusy(true);
    setError('');
    try {
      const result = await api(`/bookings/${bookingId}/cancel`, { method: 'PATCH', body: {} });
      setBooking((current) => ({ ...current, ...result.booking }));
    } catch (reason) { setError(reason.message); } finally { setBusy(false); }
  }
  if (loading) return <Loading />;
  if (error && !booking) return <main className="section-wrap account-page"><ErrorNotice message={error} /></main>;
  if (!booking) return null;
  const canCancel = booking.status === 'CONFIRMED' && booking.check_in?.slice(0, 10) > new Date().toISOString().slice(0, 10);
  return <main className="section-wrap account-page booking-detail-page">
    <Link className="text-button" to="/bookings"><ArrowLeft size={16} /> All bookings</Link>
    <div className="page-heading"><span className="eyebrow">RESERVATION DETAILS</span><h1>{booking.hotel_name}</h1><p><MapPin size={15} /> {booking.city} · {booking.address}</p></div>
    {error && <ErrorNotice message={error} />}
    <section className="portal-card booking-detail-card">
      <div className="portal-card-heading"><div><span className="eyebrow">CONFIRMATION</span><h2 className="mono">{booking.reference}</h2></div><StatusBadge status={booking.status} /></div>
      <div className="booking-detail-grid">
        <div><span>Stay dates</span><strong><CalendarDays size={16} /> {datesLabel(booking.check_in?.slice(0, 10), booking.check_out?.slice(0, 10))}</strong></div>
        <div><span>Room type</span><strong>{booking.room_type} · {booking.room_number}</strong></div>
        <div><span>Guests</span><strong>{booking.guests}</strong></div>
        <div><span>Total</span><strong>{money(booking.total)}</strong></div>
      </div>
      <div className="confirmation-actions">
        {booking.status === 'PENDING' && <button className="button button-primary" onClick={() => navigate(`/payment/${booking.id}`)}>Complete payment</button>}
        {canCancel && <button className="button button-outline danger-text" disabled={busy} onClick={cancel}>{busy ? 'Cancelling…' : 'Cancel booking'}</button>}
        <Link className="button button-outline" to="/hotels">Explore stays</Link>
      </div>
    </section>
  </main>;
}
