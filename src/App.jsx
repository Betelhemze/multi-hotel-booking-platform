import { createContext, lazy, Suspense, useContext, useEffect, useState } from 'react';
import { Link, Navigate, Outlet, Route, Routes, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowRight, Bell, Building2, CalendarDays, Check, CircleHelp, ClipboardList,
  CreditCard, DoorOpen, Download, Hotel, LayoutDashboard, LogOut, MapPin, Menu, Search,
  ShieldCheck, SlidersHorizontal, Star, TrendingUp, Users, Wallet, X
} from 'lucide-react';
import { api, dateOffset, datesLabel, money } from './shared/api.js';
import CustomerDashboardPage from './portals/customer/CustomerDashboardPage.jsx';
import BookingDetailPage from './portals/customer/BookingDetailPage.jsx';
import ManagerReservationDetailsPage from './portals/manager/ReservationDetailsPage.jsx';
import RoomCalendar from './portals/manager/RoomCalendar.jsx';
import RoomTypeManagement from './portals/manager/RoomTypeManagement.jsx';
import AdminHotelDetailsPage from './portals/admin/HotelDetailsPage.jsx';
import AdminUserDetailsPage from './portals/admin/UserDetailsPage.jsx';
import SystemSettingsPage from './portals/admin/SystemSettingsPage.jsx';
import HotelApplicationPage from './portals/customer/HotelApplicationPage.jsx';

const AuthContext = createContext(null);
const RevenueChart = lazy(() => import('./RevenueChart.jsx'));
const defaultCheckin = () => dateOffset(14);
const defaultCheckout = () => dateOffset(17);
const localImage = (hotel) => {
  const text = `${hotel?.name || ''} ${hotel?.city || ''}`.toLowerCase();
  if (text.includes('alpine') || text.includes('denver')) return '/images/alpine.png';
  if (text.includes('azure') || text.includes('san diego')) return '/images/azure.png';
  return '/images/harborview.png';
};
const hotelImage = (hotel) => {
  const imageUrl = hotel?.image_url?.trim();
  return imageUrl && (imageUrl.startsWith('/images/') || /^https?:\/\//i.test(imageUrl))
    ? imageUrl
    : localImage(hotel);
};
function App() {
  const [user, setUser] = useState(null);
  const [authReady, setAuthReady] = useState(false);
  useEffect(() => {
    if (!localStorage.getItem('grandstay-token')) {
      setAuthReady(true);
      return;
    }
    api('/auth/me').then((data) => setUser(data.user)).catch(() => {
      localStorage.removeItem('grandstay-token');
    }).finally(() => setAuthReady(true));
  }, []);
  const signIn = (data) => {
    localStorage.setItem('grandstay-token', data.token);
    setUser(data.user);
  };
  const signOut = () => {
    localStorage.removeItem('grandstay-token');
    setUser(null);
  };
  const updateUser = (nextUser) => setUser(nextUser);
  if (!authReady) return <div className="loading-screen"><span className="spinner" />Preparing your stay…</div>;
  return <AuthContext.Provider value={{ user, signIn, signOut, updateUser }}>
    <Routes>
      <Route element={<SiteLayout />}>
        <Route path="/" element={<HomePage />} />
        <Route path="/hotels" element={<HotelsPage />} />
        <Route path="/hotels/:id" element={<HotelPage />} />
        <Route path="/payment/:bookingId" element={<PaymentPage />} />
        <Route path="/payment/:bookingId/return" element={<PaymentReturnPage />} />
        <Route path="/payment/:bookingId/cancelled" element={<PaymentReturnPage />} />
        <Route path="/confirmation/:bookingId" element={<ConfirmationPage />} />
        <Route path="/login" element={<AuthPage />} />
        <Route path="/register" element={<AuthPage register />} />
        <Route path="/bookings" element={<Protected roles={['CUSTOMER']}><BookingsPage /></Protected>} />
        <Route path="/dashboard" element={<Protected roles={['CUSTOMER']}><CustomerDashboardPage /></Protected>} />
        <Route path="/hotel-application" element={<Protected roles={['CUSTOMER']}><HotelApplicationPage /></Protected>} />
        <Route path="/bookings/:bookingId" element={<Protected roles={['CUSTOMER']}><BookingDetailPage /></Protected>} />
        <Route path="/manager/reservations/:bookingId" element={<Protected roles={['HOTEL_MANAGER']}><ManagerReservationDetailsPage /></Protected>} />
        <Route path="/admin/hotels/:hotelId" element={<Protected roles={['ADMIN']}><AdminHotelDetailsPage /></Protected>} />
        <Route path="/admin/users/:userId" element={<Protected roles={['ADMIN']}><AdminUserDetailsPage currentUserId={user?.id} signOut={signOut} /></Protected>} />
        <Route path="/admin/settings" element={<Protected roles={['ADMIN']}><SystemSettingsPage /></Protected>} />
        <Route path="/profile" element={<Protected><ProfilePage /></Protected>} />
        <Route path="/manager/*" element={<Protected roles={['HOTEL_MANAGER']}><ManagerPortal /></Protected>} />
        <Route path="/admin/*" element={<Protected roles={['ADMIN']}><AdminPortal /></Protected>} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  </AuthContext.Provider>;
}

function Protected({ roles, children }) {
  const { user, updateUser, signOut } = useContext(AuthContext);
  const location = useLocation();
  const [checking, setChecking] = useState(Boolean(user));
  useEffect(() => {
    let active = true;
    if (!user) {
      setChecking(false);
      return () => { active = false; };
    }
    setChecking(true);
    api('/auth/me').then((data) => {
      if (active) updateUser(data.user);
    }).catch(() => {
      if (active) signOut();
    }).finally(() => {
      if (active) setChecking(false);
    });
    return () => { active = false; };
  }, [location.pathname]);
  if (!user) return <Navigate to="/login" replace />;
  if (checking) return <Loading />;
  if (roles && !roles.includes(user.role)) return <Navigate to={roleHome(user.role)} replace />;
  return children;
}

function SiteLayout() {
  const { user, signOut } = useContext(AuthContext);
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const portalPage = location.pathname.startsWith('/manager') || location.pathname.startsWith('/admin');
  return <>
    {!portalPage && <header className="topbar">
      <div className="topbar-inner">
        <Link className="brand" to="/" aria-label="GrandStay home"><span className="brand-mark"><Hotel size={20} /></span><span>Grand<span>Stay</span></span></Link>
        <button className="mobile-menu icon-button" aria-label="Toggle navigation" onClick={() => setOpen(!open)}>{open ? <X /> : <Menu />}</button>
        <nav className={`top-links ${open ? 'is-open' : ''}`} aria-label="Main navigation">
          <Link to="/hotels">Explore stays</Link>
          {user?.role === 'CUSTOMER' && <Link to="/bookings">My bookings</Link>}
          {user?.role === 'CUSTOMER' && <Link to="/dashboard">My dashboard</Link>}
          {user?.role === 'CUSTOMER' && <Link to="/hotel-application">Register your hotel</Link>}
          {user?.role === 'HOTEL_MANAGER' && <Link to="/manager">Manager portal</Link>}
          {user?.role === 'ADMIN' && <Link to="/admin">Admin portal</Link>}
          <a href="/#about">About us</a>
        </nav>
        <div className="top-actions">
          {user ? <div className="signed-in">
            <NotificationsMenu />
            <Link to="/profile" className="avatar" title="Your profile">{user.name.slice(0, 1).toUpperCase()}</Link>
            <span className="signed-name">{user.name.split(' ')[0]}</span>
            <button className="text-button" onClick={() => { signOut(); navigate('/'); }}>Sign out</button>
          </div> : <><Link className="text-button" to="/login">Log in</Link><Link className="button button-primary button-small" to="/register">Create account</Link></>}
        </div>
      </div>
    </header>}
    <Outlet />
    {!portalPage && <Footer />}
  </>;
}

function Footer() {
  return <footer className="footer" id="about">
    <div className="footer-inner"><Link className="brand brand-footer" to="/"><span className="brand-mark"><Hotel size={18} /></span><span>Grand<span>Stay</span></span></Link><p>Find your place in the world.</p><span>© {new Date().getFullYear()} GrandStay. All rights reserved.</span></div>
  </footer>;
}

function NotificationsMenu() {
  const [open, setOpen] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [error, setError] = useState('');
  async function refresh() {
    try {
      const data = await api('/notifications');
      setNotifications(data.notifications);
      setError('');
    } catch (e) { setError(e.message); }
  }
  useEffect(() => { refresh(); }, []);
  async function markRead(id) {
    try {
      const data = await api(`/notifications/${id}/read`, { method: 'PATCH', body: {} });
      setNotifications((current) => current.map((item) => item.id === id ? data.notification : item));
    } catch (e) { setError(e.message); }
  }
  const unreadCount = notifications.filter((item) => !item.is_read).length;
  return <div className="notification-menu">
    <button className="icon-button notification-trigger" aria-label={`Notifications${unreadCount ? `, ${unreadCount} unread` : ''}`} aria-expanded={open} onClick={() => { setOpen(!open); if (!open) refresh(); }}>
      <Bell size={19} />{unreadCount > 0 && <span className="notification-count">{unreadCount > 9 ? '9+' : unreadCount}</span>}
    </button>
    {open && <section className="notification-panel" aria-label="Notifications">
      <div className="notification-panel-head"><div><span className="eyebrow">YOUR UPDATES</span><h2>Notifications</h2></div><button className="icon-button" aria-label="Close notifications" onClick={() => setOpen(false)}><X size={17} /></button></div>
      {error && <ErrorNotice message={error} />}
      {!notifications.length && !error ? <p className="empty-inline">You're all caught up.</p> : <div className="notification-list">{notifications.map((item) => <article className={`notification-item ${item.is_read ? '' : 'unread'}`} key={item.id}><div><strong>{item.title}</strong><p>{item.body}</p><small>{new Date(item.created_at).toLocaleString()}</small></div>{!item.is_read && <button className="text-button" onClick={() => markRead(item.id)}>Mark read</button>}</article>)}</div>}
    </section>}
  </div>;
}

function SearchForm({ initialDestination = '', initialCheckIn = defaultCheckin(), initialCheckOut = defaultCheckout(), initialGuests = '2', compact = false }) {
  const navigate = useNavigate();
  const [destination, setDestination] = useState(initialDestination);
  const [checkIn, setCheckIn] = useState(initialCheckIn);
  const [checkOut, setCheckOut] = useState(initialCheckOut);
  const [guests, setGuests] = useState(initialGuests);
  useEffect(() => {
    setDestination(initialDestination);
    setCheckIn(initialCheckIn);
    setCheckOut(initialCheckOut);
    setGuests(initialGuests);
  }, [initialDestination, initialCheckIn, initialCheckOut, initialGuests]);
  function submit(event) {
    event.preventDefault();
    const params = new URLSearchParams({ destination, checkIn, checkOut, guests });
    navigate(`/hotels?${params}`);
  }
  return <form className={`search-panel ${compact ? 'search-panel-compact' : ''}`} onSubmit={submit}>
    <label className="search-field destination-field"><span><MapPin size={17} /> Destination</span><input value={destination} onChange={(event) => setDestination(event.target.value)} placeholder="Where would you like to go?" /></label>
    <label className="search-field"><span><CalendarDays size={17} /> Check-in</span><input type="date" min={dateOffset(0)} value={checkIn} onChange={(event) => setCheckIn(event.target.value)} required /></label>
    <label className="search-field"><span><CalendarDays size={17} /> Check-out</span><input type="date" min={checkIn || dateOffset(0)} value={checkOut} onChange={(event) => setCheckOut(event.target.value)} required /></label>
    <label className="search-field guest-field"><span><Users size={17} /> Guests</span><select value={guests} onChange={(event) => setGuests(event.target.value)}><option value="1">1 guest</option><option value="2">2 guests</option><option value="3">3 guests</option><option value="4">4 guests</option></select></label>
    <button className="button button-primary search-button" type="submit"><Search size={18} /> <span>Search</span></button>
  </form>;
}

function HomePage() {
  const [hotels, setHotels] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    api('/hotels').then((data) => setHotels(data.hotels.slice(0, 3)))
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);
  return <main>
    <section className="hero">
      <img className="hero-image" src="/images/hero.png" alt="" />
      <div className="hero-shade" />
      <div className="hero-copy">
        <span className="eyebrow eyebrow-light"><ShieldCheck size={15} /> THOUGHTFULLY SELECTED STAYS</span>
        <h1>Find a place<br />to <em>belong.</em></h1>
        <p>Remarkable stays, verified by us and remembered by you.</p>
      </div>
      <div className="hero-search"><SearchForm /></div>
      <span className="hero-caption">An evening on the water, at The Harborview Grand</span>
    </section>
    <section className="section-wrap featured-section">
      <div className="section-heading"><div><span className="eyebrow">STAYS WORTH THE JOURNEY</span><h2>Made for your next story</h2><p>Handpicked hotels with a little more heart.</p></div><Link className="button button-outline" to="/hotels">Explore all stays <ArrowRight size={17} /></Link></div>
      {error ? <ErrorNotice message={error} /> : loading ? <Loading /> : hotels.length ? <div className="hotel-grid">{hotels.map((hotel) => <HotelCard key={hotel.id} hotel={hotel} />)}</div> : <EmptyState title="No stays available" text="Please check back soon for our latest properties." />}
    </section>
    <section className="promise-band">
      <div className="promise-item"><span className="promise-icon"><ShieldCheck /></span><div><strong>Stays you can trust</strong><p>Every hotel is personally reviewed before listing.</p></div></div>
      <div className="promise-item"><span className="promise-icon"><CreditCard /></span><div><strong>Easy, secure booking</strong><p>Transparent prices and a straightforward checkout.</p></div></div>
      <div className="promise-item"><span className="promise-icon"><CircleHelp /></span><div><strong>Here when you need us</strong><p>Our team is ready to help, every step of the way.</p></div></div>
    </section>
  </main>;
}

function HotelCard({ hotel, compact = false }) {
  return <article className={`hotel-card ${compact ? 'hotel-card-compact' : ''}`}>
    <Link className="hotel-card-image" to={`/hotels/${hotel.id}`}><img src={hotelImage(hotel)} alt={hotel.name} /><span className="image-rating"><Star size={14} fill="currentColor" /> {Number(hotel.rating).toFixed(1)}</span></Link>
    <div className="hotel-card-body">
      <span className="hotel-location"><MapPin size={14} /> {hotel.city}, {hotel.country}</span>
      <Link to={`/hotels/${hotel.id}`} className="hotel-card-title">{hotel.name}</Link>
      <p>{hotel.description}</p>
      <div className="hotel-card-bottom"><span>From <strong>{money(Math.min(...(hotel.room_types || []).map((room) => Number(room.price)).filter(Number.isFinite), 219))}</strong> / night</span><Link to={`/hotels/${hotel.id}`} className="round-arrow" aria-label={`View ${hotel.name}`}><ArrowRight size={17} /></Link></div>
    </div>
  </article>;
}

function HotelsPage() {
  const [searchParams] = useSearchParams();
  const [hotels, setHotels] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [minimumRating, setMinimumRating] = useState('0');
  const [maximumPrice, setMaximumPrice] = useState('1000');
  const [amenity, setAmenity] = useState('');
  const [sortBy, setSortBy] = useState('recommended');
  const destination = searchParams.get('destination') || '';
  const checkIn = searchParams.get('checkIn') || '';
  const checkOut = searchParams.get('checkOut') || '';
  const guests = searchParams.get('guests') || '2';
  useEffect(() => {
    const params = new URLSearchParams({ destination, checkIn, checkOut, guests });
    api(`/hotels?${params}`).then((data) => setHotels(data.hotels)).catch((e) => setError(e.message)).finally(() => setLoading(false));
  }, [destination, checkIn, checkOut, guests]);
  const filteredHotels = hotels.filter((hotel) => {
    const prices = (hotel.room_types || []).map((room) => Number(room.price)).filter(Number.isFinite);
    const amenities = (hotel.room_types || []).flatMap((room) => room.amenities || []);
    return Number(hotel.rating) >= Number(minimumRating)
      && (!prices.length || Math.min(...prices) <= Number(maximumPrice))
      && (!amenity || amenities.includes(amenity));
  }).sort((left, right) => {
    if (sortBy === 'price-low') return minHotelPrice(left) - minHotelPrice(right);
    if (sortBy === 'price-high') return minHotelPrice(right) - minHotelPrice(left);
    if (sortBy === 'rating') return Number(right.rating) - Number(left.rating);
    return Number(right.rating) - Number(left.rating) || left.name.localeCompare(right.name);
  });
  return <main className="section-wrap listing-page">
    <div className="listing-title"><div><span className="eyebrow">YOUR NEXT ESCAPE</span><h1>{destination ? `Stays in ${destination}` : 'Explore our stays'}</h1><p>{datesLabel(checkIn, checkOut)} <span className="dot-separator">·</span> {guests} guests</p></div><button className="button button-outline filter-button" onClick={() => document.querySelector('.listing-search')?.scrollIntoView({ behavior: 'smooth' })}><SlidersHorizontal size={16} /> Edit search</button></div>
    <div className="listing-search"><SearchForm compact initialDestination={destination} initialCheckIn={checkIn || defaultCheckin()} initialCheckOut={checkOut || defaultCheckout()} initialGuests={guests} /></div>
    {loading ? <Loading /> : error ? <ErrorNotice message={error} /> : <><div className="listing-filter-row"><p className="result-count">{filteredHotels.length} lovely {filteredHotels.length === 1 ? 'stay' : 'stays'} to discover</p><div className="filter-selects">
      <label>Minimum rating<select value={minimumRating} onChange={(e) => setMinimumRating(e.target.value)}><option value="0">Any rating</option><option value="4.5">4.5 and up</option><option value="4.8">4.8 and up</option></select></label>
      <label>Max nightly price<select value={maximumPrice} onChange={(e) => setMaximumPrice(e.target.value)}><option value="1000">Any price</option><option value="200">Up to $200</option><option value="250">Up to $250</option><option value="350">Up to $350</option></select></label>
      <label>Facility<select value={amenity} onChange={(e) => setAmenity(e.target.value)}><option value="">Any facility</option><option>Wi-Fi</option><option>Breakfast</option><option>Ocean view</option><option>Lounge</option></select></label>
      <label>Sort by<select value={sortBy} onChange={(e) => setSortBy(e.target.value)}><option value="recommended">Recommended</option><option value="rating">Rating</option><option value="price-low">Price: low to high</option><option value="price-high">Price: high to low</option></select></label>
    </div></div>{filteredHotels.length ? <div className="hotel-grid">{filteredHotels.map((hotel) => <HotelCard key={hotel.id} hotel={hotel} />)}</div> : <EmptyState title="No stays match those filters" text="Try a higher price limit or a different facility." action={<button className="button button-primary" onClick={() => { setMinimumRating('0'); setMaximumPrice('1000'); setAmenity(''); }}>Clear filters</button>} />}</>}
  </main>;
}

function minHotelPrice(hotel) {
  const prices = (hotel.room_types || []).map((room) => Number(room.price)).filter(Number.isFinite);
  return prices.length ? Math.min(...prices) : Number.POSITIVE_INFINITY;
}

function HotelPage() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const [hotel, setHotel] = useState(null);
  const [rooms, setRooms] = useState([]);
  const [dates, setDates] = useState({ checkIn: params.get('checkIn') || defaultCheckin(), checkOut: params.get('checkOut') || defaultCheckout(), guests: params.get('guests') || '2' });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const { user } = useContext(AuthContext);
  const navigate = useNavigate();
  useEffect(() => {
    api(`/hotels/${id}`).then((data) => setHotel(data.hotel)).catch((e) => setError(e.message)).finally(() => setLoading(false));
  }, [id]);
  async function checkAvailability(event) {
    event.preventDefault();
    setError('');
    try {
      const query = new URLSearchParams({ hotelId: id, ...dates });
      const data = await api(`/rooms/availability?${query}`);
      setRooms(data.rooms);
    } catch (e) { setError(e.message); }
  }
  async function reserve(room) {
    if (!user) return navigate('/login');
    try {
      const data = await api('/bookings', { method: 'POST', body: { roomId: room.room_id, ...dates } });
      navigate(`/payment/${data.booking.id}`);
    } catch (e) { setError(e.message); }
  }
  if (loading) return <Loading />;
  if (error && !hotel) return <ErrorPage message={error} />;
  if (!hotel) return <ErrorPage message="This hotel is not available." />;
  const image = hotelImage(hotel);
  const roomTypes = Object.values(rooms.reduce((grouped, room) => {
    if (!grouped[room.room_type_id]) grouped[room.room_type_id] = { ...room, availableCount: 0 };
    grouped[room.room_type_id].availableCount += 1;
    return grouped;
  }, {}));
  return <main className="section-wrap hotel-detail-page">
    <div className="breadcrumb"><Link to="/">Home</Link><span>/</span><Link to="/hotels">Explore</Link><span>/</span><span>{hotel.name}</span></div>
    <div className="detail-cover"><img src={image} alt={hotel.name} /><div className="cover-gradient" /><div className="cover-title"><span className="eyebrow eyebrow-light"><MapPin size={14} /> {hotel.city}, {hotel.country}</span><h1>{hotel.name}</h1><p><Star size={16} fill="currentColor" /> {Number(hotel.rating).toFixed(1)} · A GrandStay verified property</p></div></div>
    <div className="detail-columns">
      <div className="detail-main">
        <section className="detail-intro"><span className="eyebrow">A STAY TO REMEMBER</span><h2>Welcome to {hotel.name}</h2><p>{hotel.description}</p><div className="amenity-row"><span><ShieldCheck size={17} /> Verified property</span><span><MapPin size={17} /> {hotel.address || hotel.city}</span></div></section>
        <section className="room-section" id="rooms"><div className="section-heading section-heading-tight"><div><span className="eyebrow">YOUR ROOM, YOUR WAY</span><h2>Choose your room</h2></div></div>
          <form className="availability-form" onSubmit={checkAvailability}>
            <label>Check-in<input type="date" min={dateOffset(0)} required value={dates.checkIn} onChange={(e) => setDates({ ...dates, checkIn: e.target.value })} /></label>
            <label>Check-out<input type="date" min={dates.checkIn} required value={dates.checkOut} onChange={(e) => setDates({ ...dates, checkOut: e.target.value })} /></label>
            <label>Guests<select value={dates.guests} onChange={(e) => setDates({ ...dates, guests: e.target.value })}><option value="1">1 guest</option><option value="2">2 guests</option><option value="3">3 guests</option><option value="4">4 guests</option></select></label>
            <button className="button button-primary" type="submit"><Search size={16} /> Check rooms</button>
          </form>
          {error && <ErrorNotice message={error} />}
          {roomTypes.length ? <div className="room-list">{roomTypes.map((room) => <article className="room-card" key={room.room_type_id}><div className="room-icon"><DoorOpen size={24} /></div><div className="room-info"><h3>{room.name}</h3><p>{room.description}</p><div className="amenity-chips">{(room.amenities || []).map((item) => <span key={item}>{item}</span>)}<span>Up to {room.capacity} guests</span><span>{room.availableCount} {room.availableCount === 1 ? 'room' : 'rooms'} available</span></div></div><div className="room-book"><strong>{money(room.price)}</strong><small>per night</small><button className="button button-primary button-small" onClick={() => reserve(room)}>Reserve</button></div></article>)}</div> : <div className="room-empty"><DoorOpen size={22} /><span>Choose your dates to see rooms available for your stay.</span></div>}
        </section>
      </div>
      <aside className="detail-aside"><div className="aside-card"><span className="eyebrow">WHY GRANDSTAY</span><h3>Good stays start with trust.</h3><p>Every GrandStay hotel is reviewed and approved before it welcomes guests.</p><div className="trust-line"><ShieldCheck size={17} /><span>Verified by our hospitality team</span></div><div className="trust-line"><CreditCard size={17} /><span>Secure, sandbox checkout</span></div></div></aside>
    </div>
  </main>;
}

function AuthPage({ register = false }) {
  const { signIn, user } = useContext(AuthContext);
  const navigate = useNavigate();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  useEffect(() => { if (user) navigate(roleHome(user.role), { replace: true }); }, [user, navigate]);
  async function submit(event) {
    event.preventDefault();
    setLoading(true);
    setError('');
    const form = new FormData(event.currentTarget);
    const body = Object.fromEntries(form.entries());
    try {
      const data = await api(`/auth/${register ? 'register' : 'login'}`, { method: 'POST', body });
      signIn(data);
      navigate(roleHome(data.user.role));
    } catch (e) { setError(e.message); } finally { setLoading(false); }
  }
  return <main className="auth-page">
    <div className="auth-side-image"><img src="/images/harborview.png" alt="" /><div className="auth-image-shade" /><div className="auth-quote"><span className="eyebrow eyebrow-light">WELCOME TO GRANDSTAY</span><h2>Go somewhere<br />that feels like<br /><em>you.</em></h2><p>Thoughtful stays for every kind of journey.</p></div></div>
    <section className="auth-main"><div className="auth-box"><Link className="brand auth-brand" to="/"><span className="brand-mark"><Hotel size={19} /></span><span>Grand<span>Stay</span></span></Link>
      <span className="eyebrow">{register ? 'YOUR NEXT CHAPTER STARTS HERE' : 'GOOD TO HAVE YOU BACK'}</span><h1>{register ? 'Create your account' : 'Welcome back'}</h1><p className="auth-subtitle">{register ? 'Join GrandStay and find your next memorable stay.' : 'Log in to continue your journey.'}</p>
      {error && <ErrorNotice message={error} />}
      <form className="form-stack" onSubmit={submit}>
        {register && <label>Full name<input name="name" placeholder="Your name" autoComplete="name" required /></label>}
        <label>Email address<input name="email" type="email" placeholder="you@example.com" autoComplete="email" required /></label>
        <label>Password<input name="password" type="password" placeholder="At least 8 characters" minLength={8} autoComplete={register ? 'new-password' : 'current-password'} required /></label>
        {!register && <div className="demo-tip">Demo: <strong>guest@grandstay.test</strong> · <strong>GrandStay2026!</strong></div>}
        <button className="button button-primary button-full" disabled={loading}>{loading ? 'Please wait…' : register ? 'Create account' : 'Log in'} <ArrowRight size={17} /></button>
      </form>
      {register && <p className="auth-subtitle">All new accounts start as guests. You can apply to register a hotel after signing in.</p>}
      <p className="auth-switch">{register ? 'Already with us?' : 'New to GrandStay?'} <Link to={register ? '/login' : '/register'}>{register ? 'Log in' : 'Create an account'}</Link></p>
    </div></section>
  </main>;
}

function PaymentPage() {
  const { bookingId } = useParams();
  const [booking, setBooking] = useState(null);
  const [payment, setPayment] = useState(null);
  const [provider, setProvider] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const navigate = useNavigate();
  useEffect(() => { api(`/bookings/${bookingId}`).then((data) => setBooking(data.booking)).catch((e) => setError(e.message)); }, [bookingId]);
  async function pay() {
    setBusy(true);
    setError('');
    try {
      const started = payment ? { payment } : await api('/payments', { method: 'POST', body: { bookingId: Number(bookingId) } });
      setPayment(started.payment);
      setProvider(started.provider || started.payment.provider || '');
      if (started.checkoutUrl) {
        window.location.assign(started.checkoutUrl);
        return;
      }
      const result = await api(`/payments/${started.payment.id}/verify`, { method: 'POST', body: {} });
      if (result.booking.status === 'CONFIRMED') navigate(`/confirmation/${bookingId}`);
      else {
        setBooking(result.booking);
        setPayment(result.payment);
        setError(result.payment.status === 'PENDING'
          ? 'Your payment is still processing. Check its status again shortly.'
          : `Payment ${String(result.payment.status || 'failed').toLowerCase()}. The reservation may have been released; please check your bookings.`);
      }
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  if (!booking && !error) return <Loading />;
  const chapaEnabled = provider === 'Chapa';
  return <main className="section-wrap checkout-page">
    <div className="breadcrumb"><Link to="/">Home</Link><span>/</span><Link to="/hotels">Explore</Link><span>/</span><span>Secure checkout</span></div>
    <div className="checkout-heading"><span className="eyebrow">THE LAST LITTLE STEP</span><h1>Confirm your stay</h1><p>Payments are securely processed by our configured provider.</p></div>
    {error && <ErrorNotice message={error} />}
    {booking && <div className="checkout-grid">
      <section className="checkout-card payment-card"><span className="step-label"><span>1</span> Payment method</span><h2>{chapaEnabled ? 'Chapa hosted checkout' : 'Secure checkout'}</h2><p>{chapaEnabled ? 'You will complete payment on Chapa’s secure hosted checkout.' : 'This demo uses GrandStay’s simulated payment provider; no real money is processed.'}</p><div className="mock-payment"><span className="payment-brand"><CreditCard size={22} /></span><div><strong>{chapaEnabled ? 'Chapa · ETB' : 'GrandStay demo checkout'}</strong><small>{chapaEnabled ? 'Secure hosted checkout' : 'Sandbox · No real money will be charged'}</small></div><Check className="payment-check" size={18} /></div><div className="secure-note"><ShieldCheck size={17} /><span>Payment status is verified by the server before your booking is confirmed.</span></div><button className="button button-primary button-full" disabled={busy || booking.status !== 'PENDING'} onClick={pay}>{busy ? 'Starting secure checkout…' : booking.status === 'CONFIRMED' ? 'Already confirmed' : `Pay ${money(booking.total)}`} <ArrowRight size={17} /></button><p className="fine-print">Your reservation amount is taken from the booking record and charged in ETB.</p></section>
      <aside className="checkout-card summary-card"><span className="eyebrow">YOUR STAY</span><h2>{booking.hotel_name}</h2><p><MapPin size={15} /> {booking.city}</p><div className="summary-line"><span>Dates</span><strong>{datesLabel(booking.check_in?.slice(0, 10), booking.check_out?.slice(0, 10))}</strong></div><div className="summary-line"><span>Room</span><strong>{booking.room_type}</strong></div><div className="summary-line"><span>Guests</span><strong>{booking.guests}</strong></div><div className="summary-line total-line"><span>Total</span><strong>{money(booking.total)}</strong></div><span className="booking-reference">Reference · {booking.reference}</span></aside>
    </div>}
  </main>;
}

function PaymentReturnPage() {
  const { bookingId } = useParams();
  const [searchParams] = useSearchParams();
  const paymentId = searchParams.get('paymentId');
  const [payment, setPayment] = useState(null);
  const [booking, setBooking] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  async function checkPayment() {
    if (!paymentId) {
      setError('Payment reference is missing. Check your bookings for the current status.');
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const result = await api(`/payments/${paymentId}/verify`, { method: 'POST', body: {} });
      setPayment(result.payment);
      setBooking(result.booking);
    } catch (checkError) {
      setError(checkError.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void checkPayment(); }, [paymentId]);

  if (loading) return <Loading />;
  const status = payment?.status;
  const cancelled = status === 'CANCELLED';
  const succeeded = status === 'SUCCEEDED' || booking?.status === 'CONFIRMED';
  return <main className="confirmation-page"><div className="confirmation-card">
    <div className="success-mark">{succeeded ? <Check size={28} /> : <CreditCard size={26} />}</div>
    <span className="eyebrow">PAYMENT STATUS</span>
    <h1>{succeeded ? 'Your stay is booked.' : cancelled ? 'Payment cancelled' : status === 'PENDING' ? 'Payment is processing' : 'Payment not completed'}</h1>
    <p>{succeeded
      ? 'Chapa verified your payment and your reservation is confirmed.'
      : cancelled
        ? 'Chapa reports that this payment was cancelled. You have not been charged for this attempt.'
        : status === 'PENDING'
          ? 'We have not received final confirmation yet. You can check again in a moment.'
          : error || 'The provider did not confirm this payment. Check your bookings before starting another attempt.'}</p>
    {payment && <div className="confirmation-details"><div><span>Payment status</span><strong>{payment.status}</strong></div><div><span>Amount</span><strong>{money(payment.amount)}</strong></div><div><span>Booking</span><strong className="mono">{bookingId}</strong></div></div>}
    {error && !payment && <ErrorNotice message={error} />}
    <div className="confirmation-actions">
      {succeeded
        ? <Link className="button button-primary" to={`/confirmation/${bookingId}`}>View confirmation <ArrowRight size={16} /></Link>
        : status === 'PENDING'
          ? <button className="button button-primary" onClick={() => void checkPayment()}>Check status again</button>
          : <Link className="button button-primary" to="/bookings">View my bookings <ArrowRight size={16} /></Link>}
      <Link className="text-button" to="/hotels">Return to stays</Link>
    </div>
  </div></main>;
}

function ConfirmationPage() {
  const { bookingId } = useParams();
  const [booking, setBooking] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    setLoading(true);
    setError('');
    api(`/bookings/${bookingId}`).then((data) => setBooking(data.booking))
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [bookingId]);
  if (loading) return <Loading />;
  if (error) return <ErrorPage message={error} />;
  if (!booking) return <ErrorPage message="We couldn't find that booking." />;
  return <main className="confirmation-page"><div className="confirmation-card"><div className="success-mark"><Check size={28} /></div><span className="eyebrow">IT'S OFFICIAL</span><h1>Your stay is booked.</h1><p>We can't wait for you to experience {booking.hotel_name}.</p><div className="confirmation-details"><div><span>Confirmation</span><strong className="mono">{booking.reference}</strong></div><div><span>Dates</span><strong>{datesLabel(booking.check_in?.slice(0, 10), booking.check_out?.slice(0, 10))}</strong></div><div><span>Hotel</span><strong>{booking.hotel_name}</strong></div><div><span>Total paid</span><strong>{money(booking.total)}</strong></div></div><div className="confirmation-actions"><Link className="button button-primary" to="/bookings">View my bookings <ArrowRight size={16} /></Link><Link className="text-button" to="/hotels">Discover more stays</Link></div></div></main>;
}

function BookingsPage() {
  const [bookings, setBookings] = useState([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  async function refresh() {
    setLoading(true);
    try { const data = await api('/bookings/my'); setBookings(data.bookings); setError(''); } catch (e) { setError(e.message); }
    finally { setLoading(false); }
  }
  useEffect(() => { refresh(); }, []);
  async function cancel(id) {
    if (!window.confirm('Cancel this reservation?')) return;
    try { await api(`/bookings/${id}/cancel`, { method: 'PATCH', body: {} }); await refresh(); } catch (e) { setError(e.message); }
  }
  return <main className="section-wrap account-page"><div className="page-heading"><span className="eyebrow">YOUR JOURNEYS</span><h1>My bookings</h1><p>All your GrandStay moments, in one place.</p></div>
    {loading ? <Loading /> : error ? <ErrorNotice message={error} /> : !bookings.length ? <EmptyState title="No bookings yet" text="Your next memorable stay is just around the corner." action={<Link className="button button-primary" to="/hotels">Find a stay</Link>} /> : <div className="booking-list">{bookings.map((booking) => <article className="booking-card" key={booking.id}><img src={localImage(booking)} alt="" /><div className="booking-content"><span className={`status-badge status-${booking.status.toLowerCase()}`}>{booking.status}</span><h2><Link to={`/bookings/${booking.id}`}>{booking.hotel_name}</Link></h2><p><MapPin size={15} /> {booking.city}</p><div className="booking-meta"><span><CalendarDays size={15} /> {datesLabel(booking.check_in?.slice(0, 10), booking.check_out?.slice(0, 10))}</span><span className="mono">{booking.reference}</span></div></div><div className="booking-actions"><strong>{money(booking.total)}</strong><Link className="button button-outline button-small" to={`/bookings/${booking.id}`}>Details</Link>{booking.status === 'PENDING' && <Link className="button button-primary button-small" to={`/payment/${booking.id}`}>Complete payment</Link>}{booking.status === 'CONFIRMED' && booking.check_in?.slice(0, 10) > new Date().toISOString().slice(0, 10) && <button className="text-button danger-text" onClick={() => cancel(booking.id)}>Cancel booking</button>}</div></article>)}</div>}
  </main>;
}

function ProfilePage() {
  const { user, updateUser } = useContext(AuthContext);
  const [name, setName] = useState(user.name);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  async function save(event) {
    event.preventDefault();
    setMessage('');
    setError('');
    try { const data = await api('/auth/me', { method: 'PATCH', body: { name } }); updateUser(data.user); setMessage('Your profile has been updated.'); } catch (e) { setError(e.message); }
  }
  return <main className="section-wrap account-page"><div className="page-heading"><span className="eyebrow">ACCOUNT SETTINGS</span><h1>Your profile</h1><p>Keep your details up to date.</p></div><form className="profile-form" onSubmit={save}><label>Full name<input value={name} onChange={(e) => setName(e.target.value)} required /></label><label>Email address<input value={user.email} disabled /></label><label>Account type<input value={user.role.replace('_', ' ')} disabled /></label>{message && <p className="success-message">{message}</p>}{error && <ErrorNotice message={error} />}<button className="button button-primary">Save changes</button></form></main>;
}

function ManagerPortal() {
  const { user, signOut } = useContext(AuthContext);
  const [dashboard, setDashboard] = useState(null);
  const [rooms, setRooms] = useState([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('overview');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [hotelForm, setHotelForm] = useState({ name: '', city: '', address: '', description: '' });
  const [roomForm, setRoomForm] = useState({ name: '', description: '', capacity: 2, price: 180, unitCount: 1 });
  const navigate = useNavigate();
  async function load() {
    setLoading(true);
    try {
      const data = await api('/dashboard');
      setDashboard(data);
      if (data.hotel?.status === 'APPROVED') setRooms((await api('/rooms/mine')).rooms);
    } catch (e) { setError(e.message); }
    finally { setLoading(false); }
  }
  useEffect(() => { load(); }, []);
  async function submitHotel(event) {
    event.preventDefault();
    try { await api('/hotels', { method: 'POST', body: hotelForm }); setNotice('Hotel submitted to the GrandStay team for approval.'); load(); } catch (e) { setError(e.message); }
  }
  async function addRoom(event) {
    event.preventDefault();
    try {
      await api('/room-types', { method: 'POST', body: roomForm });
      setNotice('Room type added.');
      setRoomForm({ name: '', description: '', capacity: 2, price: 180, unitCount: 1 });
      load();
    } catch (e) { setError(e.message); }
  }
  async function toggleRoom(room) {
    try {
      await api(`/rooms/${room.room_id}`, { method: 'PATCH', body: { isActive: !room.is_active } });
      setRooms((current) => current.map((item) => item.room_id === room.room_id ? { ...item, is_active: !item.is_active } : item));
    } catch (e) { setError(e.message); }
  }
  async function saveRate(room, price) {
    try {
      await api(`/rooms/${room.room_id}`, { method: 'PATCH', body: { price: Number(price) } });
      setNotice('Room rate updated.');
      await load();
    } catch (e) { setError(e.message); }
  }
  const hotel = dashboard?.hotel;
  const links = [['overview', 'Overview', LayoutDashboard], ['hotel', 'Hotel profile', Building2], ['rooms', 'Rooms & rates', DoorOpen], ['reservations', 'Reservations', ClipboardList], ['reports', 'Reports', TrendingUp]];
  if (loading && !dashboard) return <Loading />;
  if (!dashboard && error) return <ErrorPage message={error} />;
  return <div className="portal-layout">
    <aside className="portal-sidebar"><Link className="brand" to="/"><span className="brand-mark"><Hotel size={19} /></span><span>Grand<span>Stay</span></span></Link><span className="sidebar-caption">MANAGER PORTAL</span>{links.map(([key, label, Icon]) => <button key={key} className={`sidebar-link ${tab === key ? 'active' : ''}`} onClick={() => { setTab(key); setError(''); }}><Icon size={18} />{label}</button>)}<div className="sidebar-spacer" /><Link className="sidebar-link" to="/profile"><Users size={18} />My profile</Link><button className="sidebar-link sidebar-signout" onClick={() => { signOut(); navigate('/'); }}><LogOut size={18} />Sign out</button></aside>
    <section className="portal-main"><header className="portal-topbar"><div><span className="eyebrow">{hotel?.name || 'HOTEL MANAGER'}</span><h1>{links.find(([key]) => key === tab)?.[1]}</h1></div><div className="portal-user"><NotificationsMenu /><span className="avatar">{user.name.slice(0, 1).toUpperCase()}</span><span>{user.name}</span></div></header>
      <main className="portal-content">{error && <ErrorNotice message={error} />}{notice && <p className="success-message">{notice}</p>}
        {!hotel ? <section className="portal-card onboarding-card"><span className="eyebrow">WELCOME TO GRANDSTAY</span><h2>Let's get your property started.</h2><p>Submit your hotel for review. Once approved, you can add rooms and welcome guests.</p><form className="form-stack" onSubmit={submitHotel}><label>Hotel name<input required value={hotelForm.name} onChange={(e) => setHotelForm({ ...hotelForm, name: e.target.value })} /></label><label>City<input required value={hotelForm.city} onChange={(e) => setHotelForm({ ...hotelForm, city: e.target.value })} /></label><label>Address<input value={hotelForm.address} onChange={(e) => setHotelForm({ ...hotelForm, address: e.target.value })} /></label><label>About your hotel<textarea rows="3" value={hotelForm.description} onChange={(e) => setHotelForm({ ...hotelForm, description: e.target.value })} /></label><button className="button button-primary">Submit property for approval <ArrowRight size={16} /></button></form></section>
          : hotel.status === 'PENDING' ? <section className="portal-card onboarding-card"><span className="status-badge status-pending">UNDER REVIEW</span><h2>{hotel.name} is in review</h2><p>The GrandStay team will review your property and send you a notification when a decision is made.</p><Link className="button button-outline" to="/profile">Review profile</Link></section>
          : hotel.status === 'REJECTED' ? <section className="portal-card onboarding-card"><span className="status-badge status-cancelled">CHANGES REQUESTED</span><h2>Let's get your listing ready.</h2><p>Your hotel registration was not approved. Contact our support team for guidance.</p></section>
          : tab === 'overview' ? <ManagerOverview dashboard={dashboard} setTab={setTab} />
          : tab === 'hotel' ? <ManagerHotelProfile hotel={hotel} onSaved={() => { setNotice('Hotel profile updated.'); load(); }} />
          : tab === 'rooms' ? <><section className="portal-card"><div className="portal-card-heading"><div><span className="eyebrow">PROPERTY INVENTORY</span><h2>Rooms & rates</h2></div><span className="subtle-label">{rooms.length} rooms</span></div><form className="room-add-form" onSubmit={addRoom}><label>Room type<input placeholder="e.g. Garden Suite" required value={roomForm.name} onChange={(e) => setRoomForm({ ...roomForm, name: e.target.value })} /></label><label>Capacity<input type="number" min="1" max="12" required value={roomForm.capacity} onChange={(e) => setRoomForm({ ...roomForm, capacity: e.target.value })} /></label><label>Price / night<input type="number" min="0" required value={roomForm.price} onChange={(e) => setRoomForm({ ...roomForm, price: e.target.value })} /></label><label>Units<input type="number" min="1" max="50" required value={roomForm.unitCount} onChange={(e) => setRoomForm({ ...roomForm, unitCount: e.target.value })} /></label><label>Description<input placeholder="A few words about the room" value={roomForm.description} onChange={(e) => setRoomForm({ ...roomForm, description: e.target.value })} /></label><button className="button button-primary">Add room type & units</button></form><div className="table-wrap"><table><thead><tr><th>Room</th><th>Room type</th><th>Capacity</th><th>Price / night</th><th>Status</th><th>Action</th></tr></thead><tbody>{rooms.map((room) => <tr key={room.room_id}><td className="mono">{room.room_number}</td><td><strong>{room.name}</strong></td><td>{room.capacity} guests</td><td><form className="inline-rate-form" onSubmit={(event) => { event.preventDefault(); saveRate(room, new FormData(event.currentTarget).get('price')); }}><input key={room.price} aria-label={`Nightly price for ${room.name}`} name="price" type="number" min="0" step="0.01" defaultValue={room.price} /><button className="text-button">Save</button></form></td><td><span className={`status-badge status-${room.is_active ? 'confirmed' : 'cancelled'}`}>{room.is_active ? 'Available' : 'Paused'}</span></td><td><button className="text-button" onClick={() => toggleRoom(room)}>{room.is_active ? 'Pause' : 'Activate'}</button></td></tr>)}</tbody></table></div></section><RoomTypeManagement rooms={rooms} onChanged={load} /><RoomCalendar /></>
          : tab === 'reservations' ? <ReservationsTable bookings={dashboard?.bookings || []} />
          : <ReportPanel manager />}
      </main>
    </section>
  </div>;
}

function ManagerHotelProfile({ hotel, onSaved }) {
  const [form, setForm] = useState({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    setForm({
      name: hotel.name || '',
      city: hotel.city || '',
      address: hotel.address || '',
      description: hotel.description || '',
      imageUrl: hotel.image_url || ''
    });
  }, [hotel]);
  async function submit(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      await api(`/hotels/${hotel.id}`, { method: 'PATCH', body: form });
      onSaved();
    } catch (e) { setError(e.message); } finally { setSaving(false); }
  }
  return <section className="portal-card onboarding-card"><div className="portal-card-heading"><div><span className="eyebrow">PROPERTY DETAILS</span><h2>Hotel profile</h2></div><span className={`status-badge status-${hotel.status.toLowerCase()}`}>{hotel.status}</span></div><p>Keep your public listing information accurate and welcoming.</p>{error && <ErrorNotice message={error} />}<form className="form-stack" onSubmit={submit}>
    <label>Hotel name<input required value={form.name || ''} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
    <label>City<input required value={form.city || ''} onChange={(e) => setForm({ ...form, city: e.target.value })} /></label>
    <label>Address<input value={form.address || ''} onChange={(e) => setForm({ ...form, address: e.target.value })} /></label>
    <label>About your hotel<textarea rows="4" value={form.description || ''} onChange={(e) => setForm({ ...form, description: e.target.value })} /></label>
    <label>Listing image URL<input type="text" placeholder="https://… or /images/…" value={form.imageUrl || ''} onChange={(e) => setForm({ ...form, imageUrl: e.target.value })} /></label>
    <button className="button button-primary" disabled={saving}>{saving ? 'Saving…' : 'Save hotel profile'}</button>
  </form></section>;
}

function ManagerOverview({ dashboard, setTab }) {
  const stats = dashboard?.stats || {};
  return <><div className="stats-grid"><StatCard icon={ClipboardList} label="Reservations" value={stats.reservations || 0} note="All-time bookings" /><StatCard icon={Check} label="Confirmed stays" value={stats.confirmed || 0} note="Ready to welcome" /><StatCard icon={Wallet} label="Room revenue" value={money(stats.revenue)} note="Confirmed bookings" /><StatCard icon={DoorOpen} label="Active rooms" value={stats.rooms || 0} note="Available inventory" /></div><section className="portal-card"><div className="portal-card-heading"><div><span className="eyebrow">LATEST ACTIVITY</span><h2>Recent reservations</h2></div><button className="text-button" onClick={() => setTab('reservations')}>View all <ArrowRight size={15} /></button></div><ReservationsTable bookings={dashboard?.bookings || []} compact /></section></>;
}

function ReservationsTable({ bookings, compact = false }) {
  return <section className="portal-card"><div className="portal-card-heading"><div><span className="eyebrow">GUEST STAYS</span><h2>{compact ? 'Latest reservations' : 'Reservations'}</h2></div></div>{!bookings.length ? <p className="empty-inline">Reservations will appear here when guests book your rooms.</p> : <div className="table-wrap"><table><thead><tr><th>Guest / reference</th><th>Room</th><th>Dates</th><th>Total</th><th>Status</th></tr></thead><tbody>{bookings.map((booking) => <tr key={booking.id}><td><Link to={`/manager/reservations/${booking.id}`}><strong>{booking.customer_name || booking.guest_name}</strong></Link><small className="table-sub mono">{booking.reference}</small></td><td>{booking.room_type} <small className="table-sub">Room {booking.room_number}</small></td><td>{datesLabel(booking.check_in?.slice(0, 10), booking.check_out?.slice(0, 10))}</td><td className="tabular">{money(booking.total)}</td><td><span className={`status-badge status-${booking.status.toLowerCase()}`}>{booking.status}</span></td></tr>)}</tbody></table></div>}</section>;
}

function AdminPortal() {
  const [dashboard, setDashboard] = useState(null);
  const [hotels, setHotels] = useState([]);
  const [users, setUsers] = useState([]);
  const [activity, setActivity] = useState([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('overview');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [hotelSearch, setHotelSearch] = useState('');
  const [hotelStatus, setHotelStatus] = useState('ALL');
  const [userSearch, setUserSearch] = useState('');
  const [userRole, setUserRole] = useState('ALL');
  const [userActive, setUserActive] = useState('ALL');
  const { user, signOut } = useContext(AuthContext);
  const navigate = useNavigate();
  async function load() {
    setLoading(true);
    try {
      const [dash, hotelsData, usersData, activityData] = await Promise.all([
        api('/dashboard'), api('/admin/hotels'), api('/admin/users'), api('/admin/activity')
      ]);
      setDashboard(dash); setHotels(hotelsData.hotels); setUsers(usersData.users); setActivity(activityData.activity);
    } catch (e) { setError(e.message); }
    finally { setLoading(false); }
  }
  useEffect(() => { load(); }, []);
  async function decide(hotelId, decision) {
    const reason = decision === 'reject' ? window.prompt('Enter a reason for rejecting this application:') : '';
    if (decision === 'reject' && !reason?.trim()) return;
    try {
      await api(`/hotels/${hotelId}/${decision}`, { method: 'PATCH', body: decision === 'reject' ? { reason: reason.trim() } : {} });
      setNotice(`Hotel ${decision === 'approve' ? 'approved' : 'rejected'}. The manager has been notified.`);
      await load();
    } catch (e) { setError(e.message); }
  }
  async function changeRole(id, role) {
    try { await api(`/admin/users/${id}/role`, { method: 'PATCH', body: { role } }); setNotice('User role updated.'); await load(); } catch (e) { setError(e.message); }
  }
  async function toggleActive(item) {
    try {
      const isActive = !item.is_active;
      await api(`/admin/users/${item.id}/status`, { method: 'PATCH', body: { isActive } });
      if (!isActive && String(item.id) === String(user.id)) {
        signOut();
        navigate('/login', { replace: true });
        return;
      }
      setNotice(`Account ${item.is_active ? 'deactivated' : 'activated'}.`);
      await load();
    } catch (e) { setError(e.message); }
  }
  const visibleHotels = hotels.filter((hotel) => (hotelStatus === 'ALL' || hotel.status === hotelStatus)
    && (!hotelSearch || `${hotel.name} ${hotel.city} ${hotel.manager_name || ''} ${hotel.manager_email || ''}`.toLowerCase().includes(hotelSearch.toLowerCase())));
  const visibleUsers = users.filter((item) => (userRole === 'ALL' || item.role === userRole)
    && (userActive === 'ALL' || String(item.is_active) === userActive)
    && (!userSearch || `${item.name} ${item.email}`.toLowerCase().includes(userSearch.toLowerCase())));
  const links = [['overview', 'Overview', LayoutDashboard], ['hotels', 'Hotel approvals', Building2], ['users', 'User management', Users], ['bookings', 'Platform bookings', ClipboardList], ['reports', 'Reports & analytics', TrendingUp], ['activity', 'Activity log', ShieldCheck]];
  if (loading && !dashboard) return <Loading />;
  if (!dashboard && error) return <ErrorPage message={error} />;
  return <div className="portal-layout">
    <aside className="portal-sidebar admin-sidebar"><Link className="brand" to="/"><span className="brand-mark"><Hotel size={19} /></span><span>Grand<span>Stay</span></span></Link><span className="sidebar-caption">ADMIN CONSOLE</span>{links.map(([key, label, Icon]) => <button key={key} className={`sidebar-link ${tab === key ? 'active' : ''}`} onClick={() => { setTab(key); setError(''); }}><Icon size={18} />{label}{key === 'hotels' && dashboard?.stats?.pending_hotels > 0 && <span className="sidebar-count">{dashboard.stats.pending_hotels}</span>}</button>)}<Link className="sidebar-link" to="/admin/settings"><ShieldCheck size={18} />System settings</Link><div className="sidebar-spacer" /><Link className="sidebar-link" to="/profile"><Users size={18} />My profile</Link><button className="sidebar-link sidebar-signout" onClick={() => { signOut(); navigate('/'); }}><LogOut size={18} />Sign out</button></aside>
    <section className="portal-main"><header className="portal-topbar"><div><span className="eyebrow">PLATFORM ADMINISTRATION</span><h1>{links.find(([key]) => key === tab)?.[1]}</h1></div><div className="portal-user"><NotificationsMenu /><span className="avatar">{user.name.slice(0, 1).toUpperCase()}</span><span>{user.name}</span></div></header>
      <main className="portal-content">{error && <ErrorNotice message={error} />}{notice && <p className="success-message">{notice}</p>}
        {tab === 'overview' && <><div className="stats-grid">
          <StatCard icon={Users} label="Registered users" value={dashboard?.stats?.users || 0} note={`${dashboard?.stats?.customers || 0} customers · ${dashboard?.stats?.managers || 0} managers`} />
          <StatCard icon={ShieldCheck} label="Platform admins" value={dashboard?.stats?.admins || 0} note={`${dashboard?.stats?.active_users || 0} active accounts`} />
          <StatCard icon={Building2} label="Hotels" value={dashboard?.stats?.hotels || 0} note={`${dashboard?.stats?.pending_hotels || 0} pending · ${dashboard?.stats?.approved_hotels || 0} approved · ${dashboard?.stats?.rejected_hotels || 0} rejected`} />
          <StatCard icon={ClipboardList} label="Bookings" value={dashboard?.stats?.bookings || 0} note={`${dashboard?.stats?.confirmed_bookings || 0} confirmed · ${dashboard?.stats?.pending_bookings || 0} pending`} />
          <StatCard icon={Check} label="Confirmed bookings" value={dashboard?.stats?.confirmed_bookings || 0} note={`${dashboard?.stats?.cancelled_bookings || 0} cancelled · ${dashboard?.stats?.expired_bookings || 0} expired`} />
          <StatCard icon={Wallet} label="Successful payments" value={dashboard?.paymentSummary?.succeeded_count || 0} note={money(dashboard?.paymentSummary?.succeeded_amount)} />
          <StatCard icon={CreditCard} label="Refunds requiring action" value={dashboard?.paymentSummary?.refund_required_count || 0} note={money(dashboard?.paymentSummary?.refund_required_amount)} />
          <StatCard icon={CreditCard} label="Payments awaiting result" value={dashboard?.paymentSummary?.pending_count || 0} note={money(dashboard?.paymentSummary?.pending_amount)} />
        </div>
        <section className="portal-card"><div className="portal-card-heading"><div><span className="eyebrow">NEEDS YOUR ATTENTION</span><h2>Hotel applications</h2></div><button className="text-button" onClick={() => setTab('hotels')}>Manage applications <ArrowRight size={15} /></button></div><HotelApprovalTable hotels={(dashboard?.pendingHotels || []).slice(0, 5)} decide={decide} /></section>
        <section className="portal-card"><div className="portal-card-heading"><div><span className="eyebrow">PLATFORM ACTIVITY</span><h2>Recent administrative activity</h2></div><button className="text-button" onClick={() => setTab('activity')}>View activity <ArrowRight size={15} /></button></div>
          {!dashboard?.activity?.length ? <p className="empty-inline">No recent administrative activity.</p> : <div className="table-wrap"><table><thead><tr><th>Action</th><th>Description</th><th>Administrator</th><th>Time</th></tr></thead><tbody>{dashboard.activity.map((item) => <tr key={item.id}><td>{item.action.replaceAll('_', ' ')}</td><td>{item.metadata?.description || item.metadata?.reason || `${item.entity} ${item.entity_id || ''}`}</td><td>{item.actor_name || 'System'}</td><td>{new Date(item.created_at).toLocaleString()}</td></tr>)}</tbody></table></div>}
        </section></>}
        {tab === 'hotels' && <section className="portal-card"><div className="portal-card-heading"><div><span className="eyebrow">PROPERTY GOVERNANCE</span><h2>Hotel applications & listings</h2></div></div>
          <div className="filter-selects admin-filters"><label>Search<input type="search" value={hotelSearch} onChange={(event) => setHotelSearch(event.target.value)} placeholder="Hotel, city, applicant" /></label><label>Status<select value={hotelStatus} onChange={(event) => setHotelStatus(event.target.value)}><option value="ALL">All statuses</option><option value="PENDING">Pending</option><option value="APPROVED">Approved</option><option value="REJECTED">Rejected</option></select></label></div>
          <HotelApprovalTable hotels={visibleHotels} decide={decide} all /></section>}
        {tab === 'users' && <section className="portal-card"><div className="portal-card-heading"><div><span className="eyebrow">PLATFORM ACCOUNTS</span><h2>User management</h2></div></div>
          <div className="filter-selects admin-filters"><label>Search<input type="search" value={userSearch} onChange={(event) => setUserSearch(event.target.value)} placeholder="Name or email" /></label><label>Role<select value={userRole} onChange={(event) => setUserRole(event.target.value)}><option value="ALL">All roles</option><option>CUSTOMER</option><option>HOTEL_MANAGER</option><option>ADMIN</option></select></label><label>Account status<select value={userActive} onChange={(event) => setUserActive(event.target.value)}><option value="ALL">All accounts</option><option value="true">Active</option><option value="false">Inactive</option></select></label></div>
          <div className="table-wrap"><table><thead><tr><th>User</th><th>Email</th><th>Bookings</th><th>Role</th><th>Status</th><th>Joined</th><th>Action</th></tr></thead><tbody>{visibleUsers.map((item) => <tr key={item.id}><td><Link to={`/admin/users/${item.id}`}><strong>{item.name}</strong></Link></td><td>{item.email}</td><td>{item.bookings}</td><td>{item.role === 'HOTEL_MANAGER' ? item.role : <select className="role-select" value={item.role} onChange={(event) => changeRole(item.id, event.target.value)}><option>CUSTOMER</option><option>ADMIN</option></select>}</td><td><span className={`status-badge status-${item.is_active ? 'confirmed' : 'cancelled'}`}>{item.is_active ? 'ACTIVE' : 'INACTIVE'}</span></td><td>{new Date(item.created_at).toLocaleDateString()}</td><td><button className="text-button" onClick={() => toggleActive(item)}>{item.is_active ? 'Deactivate' : 'Activate'}</button></td></tr>)}</tbody></table></div>
          {!visibleUsers.length && <p className="empty-inline">No users match those filters.</p>}
        </section>}
        {tab === 'bookings' && <PlatformBookings hotels={hotels} />}
        {tab === 'reports' && <ReportPanel />}
        {tab === 'activity' && <section className="portal-card"><div className="portal-card-heading"><div><span className="eyebrow">SYSTEM HISTORY</span><h2>Administrative activity</h2></div></div>{!activity.length ? <p className="empty-inline">No administrative activity recorded.</p> : <div className="table-wrap"><table><thead><tr><th>Action</th><th>Resource</th><th>Description</th><th>Administrator</th><th>Time</th></tr></thead><tbody>{activity.map((item) => <tr key={item.id}><td><strong>{item.action.replaceAll('_', ' ')}</strong></td><td>{item.entity} {item.entity_id}</td><td>{item.metadata?.description || item.metadata?.reason || item.metadata?.newRole || '—'}</td><td>{item.actor_name || 'System'}</td><td>{new Date(item.created_at).toLocaleString()}</td></tr>)}</tbody></table></div>}</section>}
      </main>
    </section>
  </div>;
}

function HotelApprovalTable({ hotels, decide, all = false }) {
  const list = all ? hotels : hotels.filter((hotel) => hotel.status === 'PENDING');
  return !list.length ? <p className="empty-inline">No hotel applications match the selected filters.</p> : <div className="table-wrap"><table><thead><tr><th>Hotel</th><th>Applicant / manager</th><th>Location</th><th>Status</th><th>Action</th></tr></thead><tbody>{list.map((hotel) => <tr key={hotel.id}><td><Link to={`/admin/hotels/${hotel.id}`}><strong>{hotel.name}</strong></Link><small className="table-sub">{hotel.description}</small>{hotel.rejection_reason && <small className="table-sub">Reason: {hotel.rejection_reason}</small>}</td><td>{hotel.manager_name || hotel.applicant_name || 'Unassigned'}<small className="table-sub">{hotel.manager_email || hotel.applicant_email || ''}</small></td><td>{hotel.city}, {hotel.country}</td><td><span className={`status-badge status-${hotel.status.toLowerCase()}`}>{hotel.status}</span></td><td>{hotel.status === 'PENDING' ? <div className="table-actions"><button className="text-button success-text" onClick={() => decide(hotel.id, 'approve')}>Approve</button><button className="text-button danger-text" onClick={() => decide(hotel.id, 'reject')}>Reject</button></div> : <span className="subtle-label">Reviewed</span>}</td></tr>)}</tbody></table></div>;
}

function PlatformBookings({ hotels }) {
  const [bookings, setBookings] = useState([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [hotelId, setHotelId] = useState('');
  const [paymentStatus, setPaymentStatus] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  useEffect(() => {
    let active = true;
    const query = new URLSearchParams({ search, status, hotelId, paymentStatus, from, to });
    setLoading(true);
    api(`/admin/bookings?${query}`).then((data) => { if (active) { setBookings(data.bookings); setError(''); } })
      .catch((e) => { if (active) setError(e.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [search, status, hotelId, paymentStatus, from, to]);
  return <section className="portal-card"><div className="portal-card-heading"><div><span className="eyebrow">PLATFORM ACTIVITY</span><h2>All bookings</h2></div><ExportButton rows={bookings} filename="grandstay-platform-bookings.csv" /></div>
    <div className="filter-selects admin-filters"><label>Search<input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Reference, guest, hotel" /></label><label>Booking status<select value={status} onChange={(event) => setStatus(event.target.value)}><option value="">All statuses</option>{['PENDING','CONFIRMED','CANCELLED','EXPIRED'].map((value) => <option key={value}>{value}</option>)}</select></label><label>Hotel<select value={hotelId} onChange={(event) => setHotelId(event.target.value)}><option value="">All hotels</option>{hotels.map((hotel) => <option key={hotel.id} value={hotel.id}>{hotel.name}</option>)}</select></label><label>Payment status<select value={paymentStatus} onChange={(event) => setPaymentStatus(event.target.value)}><option value="">All payments</option>{['UNPAID','PENDING','SUCCEEDED','FAILED','CANCELLED','INCOMPLETE','BLOCKED','REFUNDED','REFUND_REQUIRED'].map((value) => <option key={value}>{value}</option>)}</select></label><label>Check-in from<input type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></label><label>Check-in to<input type="date" value={to} onChange={(event) => setTo(event.target.value)} /></label></div>
    {error && <ErrorNotice message={error} />}{loading ? <Loading /> : !bookings.length ? <p className="empty-inline">No bookings match the selected filters.</p> : <div className="table-wrap"><table><thead><tr><th>Reference</th><th>Guest</th><th>Hotel / room</th><th>Dates</th><th>Total</th><th>Booking</th><th>Payment</th></tr></thead><tbody>{bookings.map((item) => <tr key={item.id}><td className="mono">{item.reference}</td><td>{item.customer_name}<small className="table-sub">{item.customer_email}</small></td><td>{item.hotel_name}<small className="table-sub">{item.room_type} · {item.room_number}</small></td><td>{datesLabel(item.check_in?.slice(0, 10), item.check_out?.slice(0, 10))}</td><td>{money(item.total)}</td><td><span className={`status-badge status-${item.status.toLowerCase()}`}>{item.status}</span></td><td>{item.payment_status}</td></tr>)}</tbody></table></div>}</section>;
}

function ReportPanel({ manager = false }) {
  const [rows, setRows] = useState([]);
  const [platformReport, setPlatformReport] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    api(manager ? '/reports/bookings' : '/admin/reports').then((data) => {
      if (manager) setRows(data.bookings);
      else setPlatformReport(data);
    })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [manager]);
  if (loading) return <Loading />;
  if (!manager) {
    const report = platformReport;
    if (!report) return error ? <ErrorNotice message={error} /> : <Loading />;
    const bookingTrend = report.bookingsByMonth.map((item) => ({
      month: item.month,
      revenue: Number(item.confirmed_booking_total)
    }));
    const bookingCount = report.bookingsByMonth.reduce((sum, item) => sum + Number(item.bookings), 0);
    const confirmedCount = report.bookingsByMonth.reduce((sum, item) => sum + Number(item.confirmed), 0);
    return <>{error && <ErrorNotice message={error} />}
      <div className="stats-grid report-stats">
        <StatCard icon={ClipboardList} label="Bookings in trend" value={bookingCount} note="Rolling 12 months" />
        <StatCard icon={Check} label="Confirmed bookings" value={confirmedCount} note="Rolling 12 months" />
        <StatCard icon={Wallet} label="Successful payment volume" value={money(report.paymentSummary.succeeded_amount)} note={`${report.paymentSummary.succeeded_count} successful payments`} />
        <StatCard icon={Building2} label="Hotel applications" value={Number(report.hotelApprovals.pending) + Number(report.hotelApprovals.approved) + Number(report.hotelApprovals.rejected)} note={`${report.hotelApprovals.pending} pending · ${report.hotelApprovals.approved} approved · ${report.hotelApprovals.rejected} rejected`} />
      </div>
      <section className="portal-card"><div className="portal-card-heading"><div><span className="eyebrow">BOOKING TREND</span><h2>Confirmed booking value by month</h2></div><ExportButton rows={report.bookingsByMonth} filename="grandstay-booking-trends.csv" /></div>
        {bookingTrend.length ? <div className="chart-wrap"><Suspense fallback={<Loading />}><RevenueChart data={bookingTrend} formatCurrency={money} /></Suspense></div> : <p className="empty-inline">Booking trends will appear as the platform records reservations.</p>}
      </section>
      <section className="portal-card"><div className="portal-card-heading"><div><span className="eyebrow">USER GROWTH</span><h2>Registrations by month</h2></div><ExportButton rows={report.registrationsByMonth} filename="grandstay-user-registrations.csv" /></div>
        {!report.registrationsByMonth.length ? <p className="empty-inline">No registrations are available for this period.</p> : <div className="table-wrap"><table><thead><tr><th>Month</th><th>Customers</th><th>Managers</th><th>Administrators</th></tr></thead><tbody>{report.registrationsByMonth.map((row) => <tr key={row.month}><td>{row.month}</td><td>{row.customers}</td><td>{row.managers}</td><td>{row.admins}</td></tr>)}</tbody></table></div>}
      </section>
      <section className="portal-card"><div className="portal-card-heading"><div><span className="eyebrow">PROPERTY PERFORMANCE</span><h2>Hotel performance</h2></div><ExportButton rows={report.hotelPerformance} filename="grandstay-hotel-performance.csv" /></div>
        {!report.hotelPerformance.length ? <p className="empty-inline">No hotel performance data yet.</p> : <div className="table-wrap"><table><thead><tr><th>Hotel</th><th>Status</th><th>Bookings</th><th>Confirmed</th><th>Successful payments</th></tr></thead><tbody>{report.hotelPerformance.map((row) => <tr key={row.id}><td>{row.name}<small className="table-sub">{row.city}</small></td><td>{row.status}</td><td>{row.bookings}</td><td>{row.confirmed_bookings}</td><td>{money(row.revenue)}</td></tr>)}</tbody></table></div>}
      </section>
      <section className="portal-card"><div className="portal-card-heading"><div><span className="eyebrow">PAYMENT MONITORING</span><h2>Payment summary</h2></div></div>
        <div className="stats-grid report-stats"><StatCard icon={CreditCard} label="Pending" value={report.paymentSummary.pending_count} note={money(report.paymentSummary.pending_amount)} /><StatCard icon={Check} label="Succeeded" value={report.paymentSummary.succeeded_count} note={money(report.paymentSummary.succeeded_amount)} /><StatCard icon={X} label="Failed" value={report.paymentSummary.failed_count} note="Payments declined or failed" /><StatCard icon={Wallet} label="Refunded" value={report.paymentSummary.refunded_count} note={money(report.paymentSummary.refunded_amount)} /><StatCard icon={CreditCard} label="Refund required" value={report.paymentSummary.refund_required_count} note={money(report.paymentSummary.refund_required_amount)} /></div>
      </section>
    </>;
  }
  const totals = rows.reduce((acc, row) => {
    const month = new Date(row.check_in).toLocaleDateString('en-US', { month: 'short' });
    acc[month] = (acc[month] || 0) + (row.status === 'CONFIRMED' ? Number(row.total) : 0);
    return acc;
  }, {});
  const chart = Object.entries(totals).map(([month, revenue]) => ({ month, revenue })).slice(-6);
  const revenue = rows.filter((row) => row.status === 'CONFIRMED').reduce((sum, row) => sum + Number(row.total), 0);
  return <><div className="stats-grid report-stats"><StatCard icon={Wallet} label="Confirmed revenue" value={money(revenue)} note={manager ? 'Your property' : 'Platform-wide'} /><StatCard icon={ClipboardList} label="Total reservations" value={rows.length} note="Bookings in report" /><StatCard icon={Check} label="Confirmed" value={rows.filter((row) => row.status === 'CONFIRMED').length} note="Verified payments" /></div>{error && <ErrorNotice message={error} />}<section className="portal-card"><div className="portal-card-heading"><div><span className="eyebrow">REVENUE OVER TIME</span><h2>Booking revenue</h2></div><ExportButton rows={rows} filename={manager ? 'hotel-report.csv' : 'grandstay-report.csv'} /></div>{chart.length ? <div className="chart-wrap"><Suspense fallback={<Loading />}><RevenueChart data={chart} formatCurrency={money} /></Suspense></div> : <p className="empty-inline">Revenue charts appear as confirmed stays are recorded.</p>}</section></>;
}

function ExportButton({ rows, filename }) {
  function download() {
    if (!rows.length) return;
    const columns = Object.keys(rows[0]);
    const escape = (value) => `"${String(value ?? '').replaceAll('"', '""')}"`;
    const content = [columns.join(','), ...rows.map((row) => columns.map((column) => escape(row[column])).join(','))].join('\n');
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }));
    link.download = filename;
    link.click();
    URL.revokeObjectURL(link.href);
  }
  return <button className="button button-outline button-small" disabled={!rows.length} onClick={download}><Download size={15} /> Export CSV</button>;
}

function StatCard({ icon: Icon, label, value, note }) {
  return <article className="stat-card"><div className="stat-icon"><Icon size={19} /></div><span>{label}</span><strong>{value}</strong><small>{note}</small></article>;
}
function AccessDenied() { return <ErrorPage message="You don't have access to this portal. Log in with an account that has the right role." />; }
function NotFound() { return <ErrorPage message="We couldn't find that page. Let's get you back to the good stuff." />; }
function ErrorPage({ message }) { return <main className="error-page"><div className="empty-icon"><CircleHelp /></div><span className="eyebrow">A LITTLE DETOUR</span><h1>That didn't quite work.</h1><p>{message}</p><Link className="button button-primary" to="/">Back to GrandStay</Link></main>; }
function Loading() { return <div className="loading-state"><span className="spinner" /><span>Just a moment…</span></div>; }
function EmptyState({ title, text, action }) { return <div className="empty-state"><div className="empty-icon"><Hotel size={23} /></div><h2>{title}</h2><p>{text}</p>{action}</div>; }
function ErrorNotice({ message }) { return <div className="error-notice" role="alert"><CircleHelp size={17} /><span>{message}</span></div>; }

function roleHome(role) {
  if (role === 'ADMIN') return '/admin';
  if (role === 'HOTEL_MANAGER') return '/manager';
  return '/dashboard';
}

export default App;
