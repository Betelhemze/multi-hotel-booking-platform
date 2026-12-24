import { CircleHelp } from 'lucide-react';

export function Loading() {
  return <div className="loading-state"><span className="spinner" /><span>Just a moment…</span></div>;
}

export function ErrorNotice({ message }) {
  return <div className="error-notice" role="alert"><CircleHelp size={17} /><span>{message}</span></div>;
}

export function StatusBadge({ status }) {
  return <span className={`status-badge status-${String(status).toLowerCase()}`}>{status}</span>;
}
