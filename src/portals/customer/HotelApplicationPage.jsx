import { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, Building2, Clock3 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { api } from '../../shared/api.js';
import { ErrorNotice, Loading, StatusBadge } from '../../shared/PageFeedback.jsx';

export default function HotelApplicationPage() {
  const [applications, setApplications] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [form, setForm] = useState({
    name: '',
    city: '',
    country: 'United States',
    address: '',
    description: '',
    imageUrl: ''
  });

  async function load() {
    setLoading(true);
    try {
      const result = await api('/hotels/applications/mine');
      setApplications(result.applications);
      setError('');
    } catch (reason) {
      setError(reason.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, []);

  async function submit(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await api('/hotels/applications', { method: 'POST', body: form });
      setNotice('Your hotel application was submitted. We’ll notify you when it has been reviewed.');
      setForm({ name: '', city: '', country: 'United States', address: '', description: '', imageUrl: '' });
      await load();
    } catch (reason) {
      setError(reason.message);
    } finally {
      setSaving(false);
    }
  }

  const pending = applications.some((application) => application.status === 'PENDING');
  return <main className="section-wrap account-page">
    <Link className="text-button" to="/dashboard"><ArrowLeft size={16} /> Customer dashboard</Link>
    <div className="page-heading"><span className="eyebrow">GRANDSTAY PARTNER PROGRAM</span><h1>Register your hotel</h1><p>Submit your property for review. Manager access is granted only after administrator approval.</p></div>
    {error && <ErrorNotice message={error} />}
    {notice && <p className="success-message">{notice}</p>}
    {loading ? <Loading /> : <>
      {applications.length > 0 && <section className="portal-card">
        <div className="portal-card-heading"><div><span className="eyebrow">YOUR SUBMISSIONS</span><h2>Application status</h2></div></div>
        <div className="application-list">{applications.map((application) => <article className="booking-card" key={application.id}>
          <div className="booking-content"><StatusBadge status={application.status} /><h2>{application.name}</h2><p>{application.city}, {application.country}</p>
            <small className="table-sub">Submitted {new Date(application.created_at).toLocaleDateString()}</small>
            {application.rejection_reason && <p className="error-notice">{application.rejection_reason}</p>}
          </div>
          <div className="booking-actions">{application.status === 'PENDING' ? <span className="subtle-label"><Clock3 size={15} /> Under review</span> : application.status === 'APPROVED' ? <span className="success-message">Approved</span> : <span className="subtle-label">Reviewed</span>}</div>
        </article>)}</div>
      </section>}
      {pending ? <div className="portal-card empty-state"><Building2 size={24} /><h2>Application in review</h2><p>You can submit another application after this one has been reviewed.</p></div> :
        <section className="portal-card onboarding-card">
          <div className="portal-card-heading"><div><span className="eyebrow">PROPERTY DETAILS</span><h2>Tell us about your hotel</h2></div></div>
          <form className="form-stack" onSubmit={submit}>
            <label>Hotel name<input required maxLength="160" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
            <label>City<input required maxLength="120" value={form.city} onChange={(event) => setForm({ ...form, city: event.target.value })} /></label>
            <label>Country<input required maxLength="120" value={form.country} onChange={(event) => setForm({ ...form, country: event.target.value })} /></label>
            <label>Address<input maxLength="300" value={form.address} onChange={(event) => setForm({ ...form, address: event.target.value })} /></label>
            <label>About your hotel<textarea rows="4" maxLength="2000" value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} /></label>
            <label>Listing image URL<input type="url" placeholder="https://…" maxLength="2000" value={form.imageUrl} onChange={(event) => setForm({ ...form, imageUrl: event.target.value })} /></label>
            <button className="button button-primary" disabled={saving}>{saving ? 'Submitting…' : 'Submit for review'} <ArrowRight size={16} /></button>
          </form>
        </section>
      }
    </>}
  </main>;
}
