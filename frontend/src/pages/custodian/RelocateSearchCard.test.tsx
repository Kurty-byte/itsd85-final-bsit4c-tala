// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RelocateSearchCard } from './RelocateSearchCard';

const PHOTON_RESPONSE = {
  features: [
    {
      geometry: { coordinates: [125.052, 7.861] },
      properties: {
        osm_id: 1,
        osm_type: 'W',
        name: 'Engineering Annex',
        city: 'Maramag',
        state: 'Bukidnon',
      },
    },
    {
      geometry: { coordinates: [125.055, 7.862] },
      properties: {
        osm_id: 2,
        osm_type: 'N',
        name: 'Engineering Library',
        city: 'Maramag',
        state: 'Bukidnon',
      },
    },
  ],
};

describe('RelocateSearchCard', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('shows the Relocate Laboratory button in idle state and calls onStartRelocate', () => {
    const onStartRelocate = vi.fn();
    render(
      <RelocateSearchCard
        relocating={false}
        hasMoved={false}
        movedDistanceM={0}
        bias={[7.8596, 125.0515]}
        onStartRelocate={onStartRelocate}
        onRequestCancel={vi.fn()}
        onSelectPlace={vi.fn()}
      />,
    );

    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /relocate laboratory/i }));
    expect(onStartRelocate).toHaveBeenCalledTimes(1);
  });

  it('shows live suggestions while typing and selects a suggestion on click', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify(PHOTON_RESPONSE), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const onSelectPlace = vi.fn();
    render(
      <RelocateSearchCard
        relocating={true}
        hasMoved={false}
        movedDistanceM={0}
        bias={[7.8596, 125.0515]}
        onStartRelocate={vi.fn()}
        onRequestCancel={vi.fn()}
        onSelectPlace={onSelectPlace}
      />,
    );

    const input = screen.getByRole('combobox', { name: /search new laboratory location/i });
    fireEvent.change(input, { target: { value: 'Engineering' } });

    const option = await screen.findByText('Engineering Annex');
    expect(screen.getByText('Engineering Library')).toBeInTheDocument();

    fireEvent.mouseDown(option);

    expect(onSelectPlace).toHaveBeenCalledWith({
      id: 'W-1-0',
      name: 'Engineering Annex',
      subtitle: 'Maramag, Bukidnon',
      lat: 7.861,
      lng: 125.052,
    });
  });

  it('selects the top match immediately when pressing Enter', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify(PHOTON_RESPONSE), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const onSelectPlace = vi.fn();
    render(
      <RelocateSearchCard
        relocating={true}
        hasMoved={false}
        movedDistanceM={0}
        bias={[7.8596, 125.0515]}
        onStartRelocate={vi.fn()}
        onRequestCancel={vi.fn()}
        onSelectPlace={onSelectPlace}
      />,
    );

    const input = screen.getByRole('combobox', { name: /search new laboratory location/i });
    fireEvent.change(input, { target: { value: 'Engineering' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() => {
      expect(onSelectPlace).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Engineering Annex', lat: 7.861, lng: 125.052 }),
      );
    });
  });

  it('shows moved distance when hasMoved is true and invokes onRequestCancel on Cancel', () => {
    const onRequestCancel = vi.fn();
    render(
      <RelocateSearchCard
        relocating={true}
        hasMoved={true}
        movedDistanceM={245.4}
        bias={[7.8596, 125.0515]}
        onStartRelocate={vi.fn()}
        onRequestCancel={onRequestCancel}
        onSelectPlace={vi.fn()}
      />,
    );

    expect(screen.getByText(/moved 245 m from saved location/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /cancel/i }));
    expect(onRequestCancel).toHaveBeenCalledTimes(1);
  });
});
