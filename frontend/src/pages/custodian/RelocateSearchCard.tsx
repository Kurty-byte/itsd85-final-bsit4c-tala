import React, { useEffect, useId, useRef, useState } from 'react';
import { Card, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Spinner } from '@/components/ui/spinner';
import { formatDistance, searchPlaces, type PlaceSuggestion } from '@/lib/geocode';
import { toast } from 'sonner';
import { MapPin, Navigation, Search, X } from 'lucide-react';

export interface RelocateSearchCardProps {
  relocating: boolean;
  hasMoved: boolean;
  movedDistanceM: number;
  bias: [number, number];
  onStartRelocate: () => void;
  onRequestCancel: () => void;
  onSelectPlace: (place: PlaceSuggestion) => void;
}

const DEBOUNCE_MS = 300;

interface RelocateSearchBodyProps {
  hasMoved: boolean;
  movedDistanceM: number;
  bias: [number, number];
  onSelectPlace: (place: PlaceSuggestion) => void;
}

const RelocateSearchBody: React.FC<RelocateSearchBodyProps> = ({
  hasMoved,
  movedDistanceM,
  bias,
  onSelectPlace,
}) => {
  const listboxId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const skipNextQueryRef = useRef<string | null>(null);

  const [query, setQuery] = useState('');
  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);

  const [biasLat, biasLng] = bias;

  // Abort any in-flight geocoding request on unmount (exiting Relocate mode)
  useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

  // Close suggestions dropdown on outside click
  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [open]);

  // Debounced live autocomplete via Photon
  useEffect(() => {
    const trimmed = query.trim();
    if (skipNextQueryRef.current !== null && trimmed === skipNextQueryRef.current) {
      skipNextQueryRef.current = null;
      return;
    }
    if (trimmed.length < 2) return;

    const timer = window.setTimeout(() => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setSearching(true);
      setSearchError(null);

      void searchPlaces(trimmed, { bias: [biasLat, biasLng], limit: 5, signal: controller.signal })
        .then((hits) => {
          if (controller.signal.aborted) return;
          setSuggestions(hits);
          setActiveIndex(hits.length > 0 ? 0 : -1);
          setOpen(true);
        })
        .catch((err: unknown) => {
          if (controller.signal.aborted) return;
          if (err instanceof DOMException && err.name === 'AbortError') return;
          setSuggestions([]);
          setSearchError('Could not load location suggestions. Check your connection.');
          setOpen(true);
        })
        .finally(() => {
          if (!controller.signal.aborted) setSearching(false);
        });
    }, DEBOUNCE_MS);

    return () => window.clearTimeout(timer);
  }, [query, biasLat, biasLng]);

  const handleQueryChange = (value: string) => {
    setQuery(value);
    if (value.trim().length < 2) {
      abortRef.current?.abort();
      setSuggestions([]);
      setSearching(false);
      setSearchError(null);
      setOpen(false);
      setActiveIndex(-1);
    }
  };

  const selectSuggestion = (place: PlaceSuggestion) => {
    abortRef.current?.abort();
    skipNextQueryRef.current = place.name.trim();
    setQuery(place.name);
    setSuggestions([]);
    setSearchError(null);
    setOpen(false);
    setActiveIndex(-1);
    onSelectPlace(place);
  };

  const handleEnter = async () => {
    const trimmed = query.trim();
    if (trimmed.length < 2) return;

    if (suggestions.length > 0) {
      const target = suggestions[activeIndex >= 0 ? activeIndex : 0];
      if (target) {
        selectSuggestion(target);
        return;
      }
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setSearching(true);
    setSearchError(null);

    try {
      const hits = await searchPlaces(trimmed, { bias: [biasLat, biasLng], limit: 5, signal: controller.signal });
      if (controller.signal.aborted) return;
      if (hits.length === 0) {
        setSuggestions([]);
        setOpen(true);
        toast.error('No matching location found. Try a more specific name.');
        return;
      }
      selectSuggestion(hits[0]);
    } catch (err: unknown) {
      if (controller.signal.aborted) return;
      if (err instanceof DOMException && err.name === 'AbortError') return;
      toast.error('Location search failed. Check your connection and try again.');
    } finally {
      if (!controller.signal.aborted) setSearching(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      if (suggestions.length === 0) return;
      e.preventDefault();
      setOpen(true);
      setActiveIndex((prev) => (prev + 1) % suggestions.length);
    } else if (e.key === 'ArrowUp') {
      if (suggestions.length === 0) return;
      e.preventDefault();
      setOpen(true);
      setActiveIndex((prev) => (prev <= 0 ? suggestions.length - 1 : prev - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      void handleEnter();
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  const clearQuery = () => {
    abortRef.current?.abort();
    setQuery('');
    setSuggestions([]);
    setSearching(false);
    setSearchError(null);
    setOpen(false);
    setActiveIndex(-1);
    inputRef.current?.focus();
  };

  return (
    <>
      <div ref={containerRef} className="relative">
        <div className="relative flex items-center">
          <Search className="w-3.5 h-3.5 text-ink-muted pointer-events-none absolute left-2.5" />
          <Input
            ref={inputRef}
            type="text"
            autoFocus
            role="combobox"
            aria-label="Search new laboratory location"
            aria-expanded={open}
            aria-controls={listboxId}
            aria-autocomplete="list"
            aria-activedescendant={open && activeIndex >= 0 && suggestions[activeIndex] ? `${listboxId}-${activeIndex}` : undefined}
            value={query}
            onChange={(e) => handleQueryChange(e.target.value)}
            onFocus={() => { if (suggestions.length > 0 || searchError) setOpen(true); }}
            onKeyDown={handleKeyDown}
            placeholder="Search a building, street, or campus…"
            className="w-full h-8 pl-8 pr-8 text-xs bg-surface border-outline rounded-lg text-ink placeholder:text-ink-muted hover:border-ink-muted focus-visible:border-navy focus-visible:ring-2 focus-visible:ring-action/25"
          />
          <div className="absolute right-2 flex items-center">
            {searching ? (
              <Spinner className="size-3.5 text-ink-muted" />
            ) : query.length > 0 ? (
              <button
                type="button"
                onClick={clearQuery}
                aria-label="Clear search"
                className="p-0.5 rounded text-ink-muted hover:text-ink focus:outline-none"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            ) : null}
          </div>
        </div>

        {open && (
          <div
            id={listboxId}
            role="listbox"
            className="absolute left-0 right-0 top-full mt-1 z-50 rounded-lg border border-outline bg-surface shadow-lg overflow-hidden"
          >
            {searchError ? (
              <div className="px-3 py-2.5 text-xs text-ink-muted">{searchError}</div>
            ) : suggestions.length === 0 ? (
              <div className="px-3 py-2.5 text-xs text-ink-muted">No matching places found.</div>
            ) : (
              <ul className="max-h-72 overflow-y-auto divide-y divide-hairline">
                {suggestions.map((place, index) => {
                  const active = index === activeIndex;
                  return (
                    <li
                      key={place.id}
                      id={`${listboxId}-${index}`}
                      role="option"
                      aria-selected={active}
                      onMouseEnter={() => setActiveIndex(index)}
                      onMouseDown={(e) => {
                        // Select before input blur
                        e.preventDefault();
                        selectSuggestion(place);
                      }}
                      className={`flex items-start gap-2 px-3 py-2 cursor-pointer text-xs transition-colors ${
                        active ? 'bg-action/10 text-ink' : 'text-ink hover:bg-surface-low'
                      }`}
                    >
                      <MapPin className="w-3.5 h-3.5 text-action shrink-0 mt-0.5" />
                      <div className="min-w-0">
                        <div className="font-medium text-ink truncate">{place.name}</div>
                        {place.subtitle && (
                          <div className="text-[11px] text-ink-muted truncate">{place.subtitle}</div>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
      </div>

      <p className="text-xs text-ink-muted leading-relaxed">
        Pick a suggestion or press <span className="font-medium text-ink-secondary">Enter</span> to jump there, then <strong>double-left-click</strong> the map to pinpoint the exact spot.
      </p>

      {hasMoved && (
        <div className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-status-blue-bg/60 border border-action/20 text-xs">
          <span className="text-status-blue-text font-medium">
            Moved {formatDistance(movedDistanceM)} from saved location
          </span>
          <span className="text-[11px] text-ink-muted">Unsaved</span>
        </div>
      )}
    </>
  );
};

export const RelocateSearchCard: React.FC<RelocateSearchCardProps> = ({
  relocating,
  hasMoved,
  movedDistanceM,
  bias,
  onStartRelocate,
  onRequestCancel,
  onSelectPlace,
}) => {
  return (
    <Card className={`overflow-visible ${relocating ? 'border-action/40 ring-1 ring-action/15' : ''}`}>
      <CardHeader className="px-4 py-3 border-b border-hairline bg-surface-low/50 flex flex-row items-center justify-between gap-2 space-y-0">
        <CardTitle className="flex items-center gap-2 font-display font-semibold text-sm text-ink">
          <Navigation className="w-4 h-4 text-action" />
          Relocate Laboratory
          {relocating && (
            <Badge variant="secondary" className="bg-status-blue-bg text-status-blue-text text-[11px] font-medium">
              Active
            </Badge>
          )}
        </CardTitle>

        {relocating && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onRequestCancel}
            className="h-7 px-2 text-xs text-ink-muted hover:text-ink"
          >
            Cancel
          </Button>
        )}
      </CardHeader>

      <div className="p-4 space-y-3">
        {!relocating ? (
          <>
            <p className="text-xs text-ink-muted leading-relaxed">
              Moving this laboratory to a different building or room? Enter Relocate mode to search a new place and pinpoint it on the map.
            </p>
            <Button
              type="button"
              variant="subtle"
              size="sm"
              onClick={onStartRelocate}
              className="w-full text-xs gap-1.5"
            >
              <Navigation className="w-3.5 h-3.5 text-action" />
              Relocate Laboratory
            </Button>
          </>
        ) : (
          <RelocateSearchBody
            hasMoved={hasMoved}
            movedDistanceM={movedDistanceM}
            bias={bias}
            onSelectPlace={onSelectPlace}
          />
        )}
      </div>
    </Card>
  );
};
