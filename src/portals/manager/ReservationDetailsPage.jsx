import { useEffect, useState } from 'react';
import { ArrowLeft, CalendarDays, Mail, MapPin, User } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { api, datesLabel, money } from '../../shared/api.js';
import { ErrorNotice, Loading, StatusBadge } from '../../shared/PageFeedback.jsx';

export default function ReservationDetailsPage() {
  const { bookingId } = useParams();
  const [booking, setBooking] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api(`/bookings/${bookingId}`).then((result) => setBooking(result.booking)).catch((reason) => setError(reason.message));
  }, [bookingId]);
  if (error && !booking) return <main className="portal-content"><ErrorNotice message={error} /></main>;
  if (!booking) return <Loading />;
  return <main className="portal-content booking-detail-page">
    <Link className="text-button" to="/manager"><ArrowLeft size={16} /> Manager portal</Link>
    <div className="page-heading"><span className="eyebrow">GUEST RESERVATION</span><h1>{booking.reference}</h1><p><MapPin size={15} /> {booking.hotel_name} · {booking.city}</p></div>
    <section className="portal-card booking-detail-card">
      <div className="portal-card-heading"><div><span className="eyebrow">RESERVATION STATUS</span><h2>{booking.hotel_name}</h2></div><StatusBadge status={booking.status} /></div>
      {error && <ErrorNotice message={error} />}
      <div className="booking-detail-grid">
        <div><span>Guest</span><strong><User size={16} /> {booking.customer_name}</strong></div>
        <div><span>Guest email</span><strong><Mail size={16} /> {booking.customer_email}</strong></div>
        <div><span>Stay dates</span><strong><CalendarDays size={16} /> {datesLabel(booking.check_in?.slice(0, 10), booking.check_out?.slice(0, 10))}</strong></div>
        <div><span>Room</span><strong>{booking.room_type} · {booking.room_number}</strong></div>
        <div><span>Guests</span><strong>{booking.guests}</strong></div>
        <div><span>Total</span><strong>{money(booking.total)}</strong></div>
      </div>
    </section>
  </main>;
}
