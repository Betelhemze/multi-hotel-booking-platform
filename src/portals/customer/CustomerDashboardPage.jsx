import { useEffect, useState } from 'react';
import { ArrowRight, Building2, CalendarDays, ClipboardList, MapPin, Wallet } from 'lucide-react';
import { Link } from 'react-router-dom';
import { api, datesLabel, money } from '../../shared/api.js';
import { ErrorNotice, Loading, StatusBadge } from '../../shared/PageFeedback.jsx';

export default function CustomerDashboardPage() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    api('/customer/dashboard').then(setData).catch((reason) => setError(reason.message)).finally(() => setLoading(false));
  }, []);

  return <main className="section-wrap account-page">
    <div className="page-heading"><span className="eyebrow">YOUR GRANDSTAY</span><h1>Your dashboard</h1><p>Keep track of upcoming stays and past journeys.</p></div>
    {error && <ErrorNotice message={error} />}
    {loading ? <Loading /> : data && <>
      <div className="stats-grid">
        <article className="stat-card"><div className="stat-icon"><ClipboardList size={19} /></div><span>All bookings</span><strong>{data.stats.total}</strong><small>Every reservation</small></article>
        <article className="stat-card"><div className="stat-icon"><CalendarDays size={19} /></div><span>Upcoming stays</span><strong>{data.stats.upcoming}</strong><small>Confirmed journeys</small></article>
        <article className="stat-card"><div className="stat-icon"><Wallet size={19} /></div><span>Confirmed</span><strong>{data.stats.confirmed}</strong><small>Ready to welcome you</small></article>
      </div>
      <section className="portal-card customer-dashboard-bookings">
        <div className="portal-card-heading"><div><span className="eyebrow">YOUR JOURNEYS</span><h2>Recent bookings</h2></div><Link className="text-button" to="/bookings">All bookings <ArrowRight size={15} /></Link></div>
        {!data.bookings.length ? <div className="empty-state"><h2>Your next story starts here.</h2><p>Find a thoughtful stay for your next trip.</p><Link className="button button-primary" to="/hotels">Explore stays</Link></div> :
          <div className="booking-list">{data.bookings.map((booking) => <article className="booking-card" key={booking.id}>
            <div className="booking-content"><StatusBadge status={booking.status} /><h2>{booking.hotel_name}</h2><p><MapPin size={15} /> {booking.city}</p><div className="booking-meta"><span><CalendarDays size={15} /> {datesLabel(booking.check_in?.slice(0, 10), booking.check_out?.slice(0, 10))}</span><span className="mono">{booking.reference}</span></div></div>
            <div className="booking-actions"><strong>{money(booking.total)}</strong><Link className="button button-outline button-small" to={`/bookings/${booking.id}`}>Details</Link></div>
          </article>)}</div>}
      </section>
      <section className="portal-card">
        <div className="portal-card-heading"><div><span className="eyebrow">PARTNER WITH GRANDSTAY</span><h2>Register your hotel</h2></div><Building2 size={20} /></div>
        {data.hotelApplication ? <>
          <p><strong>{data.hotelApplication.name}</strong> · <StatusBadge status={data.hotelApplication.status} /></p>
          {data.hotelApplication.rejection_reason && <p>{data.hotelApplication.rejection_reason}</p>}
          <Link className="button button-outline button-small" to="/hotel-application">View application <ArrowRight size={15} /></Link>
        </> : <><p>Apply to list your property. Your account remains a guest account until an administrator approves the application.</p><Link className="button button-outline button-small" to="/hotel-application">Start an application <ArrowRight size={15} /></Link></>}
      </section>
    </>}
  </main>;
}
