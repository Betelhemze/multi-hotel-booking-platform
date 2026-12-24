import { useEffect, useState } from 'react';
import { api } from '../../shared/api.js';
import { ErrorNotice } from '../../shared/PageFeedback.jsx';

export default function RoomTypeManagement({ rooms, onChanged }) {
  const [types, setTypes] = useState([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [drafts, setDrafts] = useState({});
  const [unitCounts, setUnitCounts] = useState({});
  useEffect(() => {
    const unique = Array.from(new Map(rooms.map((room) => [room.id, room])).values());
    setTypes(unique);
    setDrafts(Object.fromEntries(unique.map((room) => [room.id, {
      name: room.name,
      description: room.description || '',
      capacity: room.capacity,
      price: room.price,
      amenities: (room.amenities || []).join(', ')
    }])));
  }, [rooms]);

  async function save(typeId) {
    setError('');
    setNotice('');
    const draft = drafts[typeId];
    try {
      await api(`/room-types/${typeId}`, {
        method: 'PATCH',
        body: { ...draft, capacity: Number(draft.capacity), price: Number(draft.price), amenities: draft.amenities.split(',').map((value) => value.trim()).filter(Boolean) }
      });
      setNotice('Room type details saved.');
      await onChanged();
    } catch (reason) { setError(reason.message); }
  }
  async function addUnits(typeId) {
    setError('');
    setNotice('');
    try {
      const result = await api(`/room-types/${typeId}/rooms`, { method: 'POST', body: { count: Number(unitCounts[typeId] || 1) } });
      setNotice(`${result.rooms.length} room unit${result.rooms.length === 1 ? '' : 's'} added.`);
      await onChanged();
    } catch (reason) { setError(reason.message); }
  }
  async function removeType(type) {
    if (!window.confirm(`Delete ${type.name}? The API will reject deletion if it has booking history or active units.`)) return;
    setError('');
    setNotice('');
    try {
      await api(`/room-types/${type.id}`, { method: 'DELETE' });
      setNotice('Unused room type deleted.');
      await onChanged();
    } catch (reason) { setError(reason.message); }
  }

  return <section className="portal-card room-type-management">
    <div className="portal-card-heading"><div><span className="eyebrow">ROOM-TYPE MANAGEMENT</span><h2>Edit room types & add units</h2></div></div>
    {error && <ErrorNotice message={error} />}
    {notice && <p className="success-message">{notice}</p>}
    {!types.length ? <p className="empty-inline">Create a room type to begin managing inventory.</p> : types.map((type) => <article className="room-type-editor" key={type.id}>
      <div className="room-type-editor-heading"><div><h3>{type.name}</h3><span className="subtle-label">{rooms.filter((room) => room.id === type.id).length} unit(s)</span></div><button className="text-button danger-text" onClick={() => removeType(type)}>Delete unused type</button></div>
      <div className="room-type-fields">
        <label>Name<input value={drafts[type.id]?.name || ''} onChange={(event) => setDrafts({ ...drafts, [type.id]: { ...drafts[type.id], name: event.target.value } })} /></label>
        <label>Capacity<input type="number" min="1" value={drafts[type.id]?.capacity || ''} onChange={(event) => setDrafts({ ...drafts, [type.id]: { ...drafts[type.id], capacity: event.target.value } })} /></label>
        <label>Base price / night<input type="number" min="0" step="0.01" value={drafts[type.id]?.price || ''} onChange={(event) => setDrafts({ ...drafts, [type.id]: { ...drafts[type.id], price: event.target.value } })} /></label>
        <label>Description<input value={drafts[type.id]?.description || ''} onChange={(event) => setDrafts({ ...drafts, [type.id]: { ...drafts[type.id], description: event.target.value } })} /></label>
        <label>Amenities (comma separated)<input value={drafts[type.id]?.amenities || ''} onChange={(event) => setDrafts({ ...drafts, [type.id]: { ...drafts[type.id], amenities: event.target.value } })} /></label>
      </div>
      <div className="room-type-actions"><button className="button button-outline button-small" onClick={() => save(type.id)}>Save type details</button>
        <label>Add units<input type="number" min="1" max="50" value={unitCounts[type.id] || 1} onChange={(event) => setUnitCounts({ ...unitCounts, [type.id]: event.target.value })} /></label>
        <button className="button button-primary button-small" onClick={() => addUnits(type.id)}>Add rooms</button>
      </div>
    </article>)}
  </section>;
}
