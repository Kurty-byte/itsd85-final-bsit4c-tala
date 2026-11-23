import React, { useState } from 'react';
import { Search } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { CircleMarker, MapContainer, TileLayer, useMap, useMapEvents } from 'react-leaflet';

const FALLBACK: [number, number] = [7.8596, 125.0515];

function MapSync({ point, onPick }: { point: [number, number] | null; onPick: (lat: number, lng: number) => void }) {
  const map = useMap();
  useMapEvents({ click: (e) => onPick(e.latlng.lat, e.latlng.lng) });
  React.useEffect(() => {
    // The map mounts inside an animating modal: recompute its size once it settles.
    const t = setTimeout(() => map.invalidateSize(), 250);
    return () => clearTimeout(t);
  }, [map]);
  React.useEffect(() => {
    if (point) map.setView(point, Math.max(map.getZoom(), 17));
  }, [point, map]);
  return null;
}

/** Click the map to pin a laboratory, or search a place; `point` pans the map when set from outside (typed or GPS). */
export const LocationPicker: React.FC<{
  point: [number, number] | null;
  onPick: (lat: number, lng: number) => void;
}> = ({ point, onPick }) => {
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);

  // Nominatim policy: one request per submit, never per keystroke.
  const search = async () => {
    const q = query.trim();
    if (!q) return;
    setSearching(true);
    try {
      const res = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(q)}`);
      const hits: { lat: string; lon: string }[] = await res.json();
      if (hits.length === 0) toast.error('No place found. Try a more specific name.');
      else onPick(Number(hits[0].lat), Number(hits[0].lon));
    } catch {
      toast.error('Place search failed. Check the connection and try again.');
    } finally {
      setSearching(false);
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void search(); } }}
          placeholder="Search a place or address"
          aria-label="Search a place"
          className="w-full h-8 px-2.5 text-xs bg-surface border-outline rounded-lg text-ink"
        />
        <Button type="button" variant="subtle" size="sm" className="text-xs gap-1.5" onClick={() => void search()} disabled={searching || !query.trim()}>
          {searching ? <Spinner className="w-3.5 h-3.5" /> : <Search className="w-3.5 h-3.5" />}
          Search
        </Button>
      </div>
      <div className="h-56 w-full rounded-lg overflow-hidden border border-hairline relative z-0">
        <MapContainer center={point ?? FALLBACK} zoom={point ? 17 : 13} className="h-full w-full">
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          />
          <MapSync point={point} onPick={onPick} />
          {point && <CircleMarker center={point} radius={9} pathOptions={{ color: '#FFFFFF', weight: 3, fillColor: '#0F2A4A', fillOpacity: 1 }} />}
        </MapContainer>
      </div>
    </div>
  );
};
