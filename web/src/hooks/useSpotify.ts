import { useEffect, useState } from "react";
import { getT } from "../i18n";
import { api } from "../lib/api";
import type { AlbumPage, SpotifyEntity, SpotifySong, Track } from "../lib/types";

/**
 * A pasted Spotify link opened: what it points at, then each of its songs found on YouTube Music, ten at a time,
 * so the page fills in as they're found. Kept for the session, so going back shows it at once.
 */

export interface SpotifyState {
  status: "loading" | "ok" | "error";
  message?: string;
  entity: SpotifyEntity | null;
  /** In Spotify's order: a track once found, null when YouTube has nothing that fits, undefined while looking. */
  found: (Track | null | undefined)[];
  done: boolean;
}

const memo = new Map<string, SpotifyState>();
const BATCH = 10;

export const spotifyLink = (kind: string, id: string) => `https://open.spotify.com/${kind}/${id}`;

/** The songs found so far, in order. */
export const foundTracks = (s: SpotifyState) => s.found.filter((t): t is Track => !!t);
/** The songs YouTube had nothing for. */
export const missingSongs = (s: SpotifyState): SpotifySong[] => (s.entity?.songs ?? []).filter((_, i) => s.found[i] === null);

/** The name a Spotify album, playlist or artist gets as a page and in the library. */
export function spotifyTitle(e: SpotifyEntity): string {
  const t = getT().spotify;
  if (e.kind === "album" && e.subtitle) return `${e.title} · ${e.subtitle}`;
  if (e.kind === "artist") return t.topSongs(e.title);
  return e.title;
}

/** The page shape the album view shows. */
export function asAlbumPage(s: SpotifyState): AlbumPage | null {
  const e = s.entity;
  if (!e) return null;
  const t = getT().spotify;
  return {
    id: e.id,
    title: spotifyTitle(e),
    artist: e.kind === "playlist" ? "" : e.kind === "artist" ? e.title : e.subtitle,
    artistId: null,
    kind: t.kind[e.kind],
    info: s.done ? t.foundOf(foundTracks(s).length, e.songs.length) : t.finding(s.found.filter((x) => x !== undefined).length, e.songs.length),
    thumb: e.cover,
    art: e.cover,
    tracks: foundTracks(s),
  };
}

/** `match`: look for the songs on YouTube too (off for a link only being previewed). */
export function useSpotify(link: string | null, match = true): SpotifyState & { retry: () => void } {
  const [state, setState] = useState<SpotifyState>(() => (link && memo.get(link)) || { status: "loading", entity: null, found: [], done: false });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!link) return;
    const hit = memo.get(link);
    if (hit?.done) return setState(hit);
    const ctrl = new AbortController();
    const put = (s: SpotifyState) => {
      memo.set(link, s);
      if (!ctrl.signal.aborted) setState(s);
    };
    setState({ status: "loading", entity: null, found: [], done: false });
    (async () => {
      const entity = await api.spotify(link, ctrl.signal);
      const found: (Track | null | undefined)[] = new Array(entity.songs.length).fill(undefined);
      put({ status: "ok", entity, found: found.slice(), done: entity.songs.length === 0 });
      if (!match) return;
      for (let i = 0; i < entity.songs.length; i += BATCH) {
        const batch = await api.spotifyMatch(entity.songs.slice(i, i + BATCH), ctrl.signal);
        batch.forEach((t, k) => (found[i + k] = t ?? null));
        put({ status: "ok", entity, found: found.slice(), done: i + BATCH >= entity.songs.length });
      }
    })().catch((e: Error) => {
      if (e.name === "AbortError") return;
      memo.delete(link);
      setState((s) => (s.entity ? { ...s, status: "error", message: e.message } : { status: "error", message: e.message, entity: null, found: [], done: false }));
    });
    return () => ctrl.abort();
  }, [link, attempt, match]);

  return { ...state, retry: () => setAttempt((n) => n + 1) };
}

/** Quick test for pasted text: a Spotify link or URI (the server says for sure). */
export const looksLikeSpotify = (text: string) =>
  /^(https?:\/\/(open\.spotify\.com|play\.spotify\.com|spotify\.link|spotify\.app\.link)\/\S+|spotify:(track|album|playlist|artist):[A-Za-z0-9]{22})$/i.test(text.trim());
