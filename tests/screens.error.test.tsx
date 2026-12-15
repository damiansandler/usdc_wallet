// @vitest-environment jsdom
/** What the user sees when a screen breaks or the address doesn't exist. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ErrorPage from '@/app/error';
import NotFound from '@/app/not-found';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('error screen', () => {
  it('offers to try again and to check Activity, without claiming what happened to the money', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const retry = vi.fn();
    const error = new Error('Cannot read properties of undefined');
    const { container } = render(<ErrorPage error={error} retry={retry} />);

    expect(screen.getByRole('alert').textContent).toMatch(/check Activity before sending again/);
    expect(container.textContent).not.toMatch(/No money was moved|Cannot read properties/);
    expect(screen.getByRole('link', { name: 'Open Activity' }).getAttribute('href')).toBe('/transactions');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalledOnce();
    expect(log).toHaveBeenCalledWith(error);
  });
});

describe('page not found', () => {
  it('leads back to Home', () => {
    render(<NotFound />);
    expect(screen.getByRole('link', { name: 'Go to Home' }).getAttribute('href')).toBe('/');
  });
});
