import { useEffect, useState } from 'react';
import { ArrowLeft, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import { api } from '../../shared/api.js';
import { ErrorNotice, Loading } from '../../shared/PageFeedback.jsx';

export default function SystemSettingsPage() {
  const [settings, setSettings] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api('/admin/settings').then((result) => setSettings(result.settings)).catch((reason) => setError(reason.message));
  }, []);
  return <main className="section-wrap account-page admin-detail-page">
    <Link className="text-button" to="/admin"><ArrowLeft size={16} /> Admin console</Link>
    <div className="page-heading"><span className="eyebrow">PLATFORM CONFIGURATION</span><h1>System settings</h1><p>Read-only operational settings for this GrandStay deployment.</p></div>
    {error && <ErrorNotice message={error} />}
    {!settings && !error ? <Loading /> : settings && <section className="portal-card settings-card">
      <div className="portal-card-heading"><div><span className="eyebrow">SAFE, NON-SECRET SETTINGS</span><h2><ShieldCheck size={20} /> Runtime configuration</h2></div><span className="subtle-label">Read only</span></div>
      <dl className="settings-list">{Object.entries(settings).filter(([, value]) => !Array.isArray(value)).map(([key, value]) => <div key={key}><dt>{key.replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`).replace(/^./, (letter) => letter.toUpperCase())}</dt><dd>{value}</dd></div>)}</dl>
      <div className="settings-roles"><strong>Supported roles</strong><div>{settings.roles?.map((role) => <span className="status-badge status-confirmed" key={role}>{role}</span>)}</div></div>
      <p className="subtle-label">Secrets, credentials, and mutable infrastructure controls are intentionally not exposed by this page.</p>
    </section>}
  </main>;
}
