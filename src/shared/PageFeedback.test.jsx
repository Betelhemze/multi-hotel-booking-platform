import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ErrorNotice, Loading, StatusBadge } from './PageFeedback.jsx';

describe('shared page feedback components', () => {
  it('announces loading and error states accessibly', () => {
    const { rerender } = render(<Loading />);
    expect(screen.getByText('Just a moment…')).toBeTruthy();

    rerender(<ErrorNotice message="Could not load bookings" />);
    expect(screen.getByRole('alert').textContent).toContain('Could not load bookings');
  });

  it('renders a status label with a status-specific class', () => {
    const { container } = render(<StatusBadge status="CONFIRMED" />);
    expect(container.querySelector('.status-confirmed')?.textContent).toBe('CONFIRMED');
  });
});
