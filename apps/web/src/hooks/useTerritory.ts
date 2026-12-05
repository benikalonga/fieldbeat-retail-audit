import { useLiveQuery } from 'dexie-react-hooks';
import { formatMinor } from '@fieldbeat/shared';
import { db } from '../db/local';
import { useScope } from './useScope';

export const today = () => new Date().toISOString().slice(0, 10);

export function useTerritory() {
  const scope = useScope();
  const territory = useLiveQuery(() => db.territories.get(scope.code), [scope.code]);
  const fmt = (n: number) => formatMinor(n, territory?.currency ?? 'USD');
  return { ...scope, territory, fmt };
}

export interface Fix { lat: number; lng: number; accuracyM: number }

/** One GPS fix. Resolves null when location is off or times out, so check-in still works with a reason. */
export function getFix(timeoutMs = 15_000): Promise<Fix | null> {
  return new Promise((resolve) => {
    if (!('geolocation' in navigator)) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracyM: p.coords.accuracy }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 30_000 },
    );
  });
}
