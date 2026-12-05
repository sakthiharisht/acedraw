import { useEffect, useState } from 'react';
import type { AceDrawApi } from '../../shared/api';
import type { ClubState } from '../../shared/types';

declare global {
  interface Window {
    acedraw: AceDrawApi;
  }
}

export const api = window.acedraw;

/** The club state, kept live by the main process. */
export function useClubState(): ClubState | null {
  const [state, setState] = useState<ClubState | null>(null);
  useEffect(() => {
    let live = true;
    void api.getState().then((s) => live && setState(s));
    const off = api.onState(setState);
    return () => {
      live = false;
      off();
    };
  }, []);
  return state;
}

/** The club logo as an image URL, refetched only when it changes. */
export function useClubLogo(version: number | null): string | null {
  const [logo, setLogo] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    if (version === null) setLogo(null);
    else void api.getClubLogo().then((l) => live && setLogo(l));
    return () => {
      live = false;
    };
  }, [version]);
  return logo;
}

/** The current time, updated every interval. */
export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

/** The part of the URL after #/, e.g. "desk". */
export function useRoute(): string {
  const read = () => window.location.hash.replace(/^#\/?/, '') || 'checkin';
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const update = () => setRoute(read());
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  return route;
}

/** A readable message from an error thrown in the main process. */
export function errorMessage(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
}
