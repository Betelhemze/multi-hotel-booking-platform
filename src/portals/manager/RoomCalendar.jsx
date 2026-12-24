import { useEffect, useMemo, useState } from 'react';
import { CalendarDays } from 'lucide-react';
import { api, dateOffset } from '../../shared/api.js';
import { ErrorNotice } from '../../shared/PageFeedback.jsx';

function plusDays(date, days) {
  const value = new Date(`${date}T12:00:00`);
  value.setDate(value.getDate() + days);
  return value.toISOString().slice(0, 10);
}

export default function RoomCalendar() {
  const [startDate, setStartDate] = useState(dateOffset(0));
  const [endDate, setEndDate] = useState(dateOffset(13));
  const [calendar, setCalendar] = useState([]);
  const [selection, setSelection] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(false);
  const dates = useMemo(() => {
    if (!startDate || !endDate || endDate < startDate) return [];
    const count = Math.min(31, (Date.parse(`${endDate}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`)) / 86400000 + 1);
    return Array.from({ length: count }, (_, index) => plusDays(startDate, index));
  }, [startDate, endDate]);

  async function load() {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ startDate, endDate });
      const result = await api(`/rooms/calendar?${params}`);
      setCalendar(result.calendar);
    } catch (reason) { setError(reason.message); } finally { setLoading(false); }
  }
  useEffect(() => { load(); }, []);

  const rooms = useMemo(() => {
    const grouped = new Map();
    for (const item of calendar) {
      if (!grouped.has(item.room_id)) grouped.set(item.room_id, { ...item, days: {} });
      grouped.get(item.room_id).days[item.date.slice(0, 10)] = item;
    }
    return Array.from(grouped.values());
  }, [calendar]);

  async function save(event) {
    event.preventDefault();
    if (!selection) return;
    setError('');
    setNotice('');
    try {
      await api(`/rooms/${selection.roomId}/availability`, {
        method: 'PATCH',
        body: {
          date: selection.date,
          isAvailable: selection.isAvailable,
          priceOverride: selection.priceOverride === '' ? null : Number(selection.priceOverride)
        }
      });
      setNotice('Room availability and date-specific rate saved.');
      setSelection(null);
      await load();
    } catch (reason) { setError(reason.message); }
  }

  return <section className="portal-card room-calendar-card">
    <div className="portal-card-heading"><div><span className="eyebrow">DATE-BASED INVENTORY</span><h2><CalendarDays size={20} /> Availability & pricing calendar</h2></div></div>
    <p className="subtle-label">Select a day for a room to block/unblock it or set a nightly price. Confirmed reservations cannot be blocked.</p>
    <form className="calendar-range" onSubmit={(event) => { event.preventDefault(); load(); }}>
      <label>From<input type="date" min={dateOffset(0)} value={startDate} onChange={(event) => setStartDate(event.target.value)} required /></label>
      <label>Through<input type="date" min={startDate} value={endDate} onChange={(event) => setEndDate(event.target.value)} required /></label>
      <button className="button button-outline button-small" disabled={loading}>Load dates</button>
    </form>
    {error && <ErrorNotice message={error} />}
    {notice && <p className="success-message">{notice}</p>}
    {selection && <form className="calendar-edit-form" onSubmit={save}>
      <strong>{selection.roomNumber} · {new Date(`${selection.date}T12:00:00`).toLocaleDateString()}</strong>
      <label className="calendar-check"><input type="checkbox" checked={selection.isAvailable} onChange={(event) => setSelection({ ...selection, isAvailable: event.target.checked })} /> Available for new bookings</label>
      <label>Nightly price override<input type="number" min="0" step="0.01" placeholder="Use room type's base price" value={selection.priceOverride} onChange={(event) => setSelection({ ...selection, priceOverride: event.target.value })} /></label>
      <button className="button button-primary button-small">Save date</button>
      <button className="text-button" type="button" onClick={() => setSelection(null)}>Dismiss</button>
    </form>}
    {loading ? <p className="empty-inline">Loading calendar…</p> : !rooms.length ? <p className="empty-inline">No rooms are available to manage yet.</p> :
      <div className="calendar-scroll"><table className="availability-calendar"><thead><tr><th>Room</th>{dates.map((date) => <th key={date}>{new Date(`${date}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'numeric', day: 'numeric' })}</th>)}</tr></thead>
        <tbody>{rooms.map((room) => <tr key={room.room_id}><th><strong>{room.room_number}</strong><small>{room.room_type}</small></th>{dates.map((date) => {
          const day = room.days[date];
          if (!day) return <td key={date}>—</td>;
          const booked = day.is_booked;
          return <td key={date}><button type="button" disabled={booked} title={booked ? 'Active reservation' : 'Edit availability and price'} className={`calendar-day ${booked ? 'booked' : day.is_available ? 'available' : 'blocked'}`} onClick={() => setSelection({
            roomId: room.room_id,
            roomNumber: room.room_number,
            date,
            isAvailable: day.is_available,
            priceOverride: day.price_override == null ? '' : String(day.price_override)
          })}>{booked ? 'Booked' : day.is_available ? `$${Number(day.price).toFixed(0)}` : 'Blocked'}</button></td>;
        })}</tr>)}</tbody></table></div>}
  </section>;
}
