import { config } from "./config.js";
import type { Lang } from "./i18n.js";
import { search } from "./search.js";
import type { Track } from "./types.js";

/**
 * Spotify links: a song, album, playlist or artist link pasted in search is read from Spotify's public embed page
 * (the one websites show in their pages; no account or developer key), and each song is then found on YouTube Music,
 * where Musike plays it. Spotify gives up to 100 songs of a playlist or album this way.
 */

export type SpotifyKind = "track" | "album" | "playlist" | "artist";

export interface SpotifyRef {
  kind: SpotifyKind;
  id: string;
}

/** A song as Spotify lists it. */
export interface SpotifySong {
  title: string;
  artist: string;
  album?: string;
  /** Seconds; 0 when unknown. */
  duration: number;
}

export interface SpotifyEntity extends SpotifyRef {
  title: string;
  /** Who: the artists of a song or album, a playlist's description. */
  subtitle: string;
  cover: string;
  songs: SpotifySong[];
}

const ID = /^[A-Za-z0-9]{22}$/;
const KINDS = new Set<SpotifyKind>(["track", "album", "playlist", "artist"]);

/** The song, album, playlist or artist a Spotify link or URI points at; null when the text isn't one. */
export function parseSpotifyLink(text: string): SpotifyRef | null {
  const s = text.trim();
  const uri = /^spotify:(track|album|playlist|artist):([A-Za-z0-9]{22})$/.exec(s);
  if (uri) return { kind: uri[1] as SpotifyKind, id: uri[2]! };
  let url: URL;
  try {
    url = new URL(s);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.hostname !== "open.spotify.com" && url.hostname !== "play.spotify.com") return null;
  // /intl-fr/track/ID, /embed/album/ID, /track/ID?si=…
  const parts = url.pathname.split("/").filter(Boolean).filter((p) => !/^intl-[a-z-]+$/i.test(p) && p !== "embed");
  const kind = parts[0] as SpotifyKind;
  const id = parts[1] ?? "";
  return KINDS.has(kind) && ID.test(id) ? { kind, id } : null;
}

/** Spotify's short share links (spotify.link/…, spotify.app.link/…) lead to an open.spotify.com address. */
export const isShortLink = (text: string) => /^https?:\/\/(spotify\.link|spotify\.app\.link)\/[\w-]+\/?$/i.test(text.trim());

const doFetch = (url: string) =>
  (config.fetch ?? fetch)(url, {
    headers: {
      // The embed page answers browsers; a plain client gets a page without the data.
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
      "Accept-Language": "en",
    },
  });

/** Where a short link leads, read from the page it answers with (whether or not the redirect was followed). */
export async function resolveShortLink(link: string): Promise<SpotifyRef | null> {
  const res = await doFetch(link.trim());
  const direct = res.url ? parseSpotifyLink(res.url) : null;
  if (direct) return direct;
  const html = await res.text();
  const m = /https:\/\/open\.spotify\.com\/(?:intl-[a-z-]+\/)?(track|album|playlist|artist)\/([A-Za-z0-9]{22})/i.exec(html);
  return m ? { kind: m[1]!.toLowerCase() as SpotifyKind, id: m[2]! } : null;
}

const decodeBase64 = (b64: string): string => {
  if (typeof Buffer !== "undefined") return Buffer.from(b64, "base64").toString("utf8");
  const bin = atob(b64);
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
};

/** The entity in an embed page: in its Next.js data, or (older pages) base64 in a "resource" or "initial-state" script. */
export function entityFromEmbed(html: string): Record<string, any> | null {
  const script = (id: string) => new RegExp(`<script[^>]*\\bid="${id}"[^>]*>([\\s\\S]*?)</script>`).exec(html)?.[1]?.trim();
  try {
    const next = script("__NEXT_DATA__");
    if (next) {
      const entity = JSON.parse(next)?.props?.pageProps?.state?.data?.entity;
      if (entity) return entity;
    }
    const resource = script("resource");
    if (resource) return JSON.parse(decodeBase64(resource));
    const initial = script("initial-state");
    if (initial) return JSON.parse(decodeBase64(initial))?.data?.entity ?? null;
  } catch {
    return null;
  }
  return null;
}

const clean = (s: unknown) => (typeof s === "string" ? s.replace(/\s+/g, " ").trim() : "");
const names = (artists: unknown) =>
  Array.isArray(artists) ? artists.map((a) => clean((a as { name?: unknown })?.name)).filter(Boolean).join(", ") : "";
const seconds = (ms: unknown) => (typeof ms === "number" && ms > 0 ? Math.round(ms / 1000) : 0);

function biggestImage(e: Record<string, any>): string {
  const list: { url?: string; width?: number }[] = e.coverArt?.sources ?? e.images ?? e.visualIdentity?.image ?? [];
  const best = Array.isArray(list) ? list.filter((i) => typeof i?.url === "string").sort((a, b) => (b.width ?? 0) - (a.width ?? 0))[0] : undefined;
  return best?.url?.startsWith("https://") ? best.url : "";
}

/** The pieces of an embed page's entity Musike uses. */
export function toEntity(ref: SpotifyRef, e: Record<string, any>): SpotifyEntity {
  const title = clean(e.name ?? e.title);
  const cover = biggestImage(e);
  if (ref.kind === "track") {
    const artist = names(e.artists) || clean(e.subtitle);
    return { ...ref, title, subtitle: artist, cover, songs: title ? [{ title, artist, duration: seconds(e.duration ?? e.duration_ms) }] : [] };
  }
  const subtitle = clean(e.subtitle) || names(e.artists) || clean(e.description);
  const songs: SpotifySong[] = (Array.isArray(e.trackList) ? e.trackList : [])
    .map((t: Record<string, any>) => ({
      title: clean(t.title ?? t.name),
      artist: clean(t.subtitle) || names(t.artists),
      ...(ref.kind === "album" && title ? { album: title } : {}),
      duration: seconds(t.duration ?? t.duration_ms),
    }))
    .filter((s: SpotifySong) => s.title)
    .slice(0, 100);
  return { ...ref, title, subtitle, cover, songs };
}

const entities = new Map<string, { at: number; entity: SpotifyEntity }>();

/** What a Spotify link points at, from its embed page. Kept for half an hour. */
export async function spotifyEntity(ref: SpotifyRef): Promise<SpotifyEntity> {
  const key = `${ref.kind}:${ref.id}`;
  const hit = entities.get(key);
  if (hit && Date.now() - hit.at < 30 * 60_000) return hit.entity;
  const res = await doFetch(`https://open.spotify.com/embed/${ref.kind}/${ref.id}`);
  if (res.status === 404) throw Object.assign(new Error("not found"), { status: 404 });
  if (!res.ok) throw Object.assign(new Error(`Spotify answered ${res.status}`), { status: 502 });
  const raw = entityFromEmbed(await res.text());
  if (!raw) throw Object.assign(new Error("unreadable"), { status: 502 });
  const entity = toEntity(ref, raw);
  entities.set(key, { at: Date.now(), entity });
  if (entities.size > 200) entities.delete(entities.keys().next().value!);
  return entity;
}

// ---- finding a Spotify song on YouTube Music ----

/** Lower case, no accents, no "(feat. …)", "- Remastered 2011" or other bracketed extras. */
export function core(s: string): string {
  return s
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/\s[-–—]\s.*$/, "")
    .replace(/[([{][^)\]}]*[)\]}]/g, " ")
    .replace(/\b(feat|ft|featuring|with)\b\.?.*$/, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

const words = (s: string) => new Set(core(s).split(" ").filter(Boolean));

/** How much of `want`'s words `got` has (0 to 1). */
function overlap(want: string, got: string): number {
  const w = words(want);
  if (!w.size) return 0;
  const g = words(got);
  let n = 0;
  for (const x of w) if (g.has(x)) n++;
  return n / w.size;
}

/** How well a YouTube track fits a Spotify song: title, artist and length. Higher is better; below 1.6 isn't it. */
export function fit(song: SpotifySong, t: Track): number {
  const title = overlap(song.title, t.title);
  const sameTitle = core(song.title) === core(t.title) ? 0.5 : 0;
  const firstArtist = song.artist.split(",")[0] ?? "";
  const artist = Math.max(overlap(firstArtist, t.artist), overlap(firstArtist, t.title) * 0.8);
  let length = 0;
  if (song.duration && t.duration) {
    const diff = Math.abs(song.duration - t.duration);
    length = diff <= 3 ? 1 : diff <= 8 ? 0.6 : diff <= 20 ? 0 : -1.5;
  }
  return title * 1.5 + sameTitle + artist + length;
}

const MATCH_THRESHOLD = 1.6;
const matches = new Map<string, Track | null>();

/** The song on YouTube Music (a song first, then a music video), or null when nothing fits well enough. */
export async function findOnYouTube(song: SpotifySong, lang: Lang): Promise<Track | null> {
  const key = `${core(song.title)}|${core(song.artist)}|${song.duration}`;
  if (matches.has(key)) return matches.get(key)!;
  const query = `${song.artist.split(",")[0] ?? ""} ${song.title}`.trim();
  let best: { t: Track; score: number } | null = null;
  for (const type of ["song", "video"] as const) {
    const found = await search(query, type, lang).catch(() => [] as Track[]);
    for (const t of found.slice(0, 8)) {
      const score = fit(song, t) - (type === "video" ? 0.2 : 0);
      if (!best || score > best.score) best = { t, score };
    }
    if (best && best.score >= MATCH_THRESHOLD + 0.8) break;
  }
  const result = best && best.score >= MATCH_THRESHOLD ? best.t : null;
  matches.set(key, result);
  if (matches.size > 5000) matches.delete(matches.keys().next().value!);
  return result;
}

/** Finds several songs, a few at a time, in order. */
export async function findAllOnYouTube(songs: SpotifySong[], lang: Lang, parallel = 4): Promise<(Track | null)[]> {
  const out: (Track | null)[] = new Array(songs.length).fill(null);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(parallel, songs.length) }, async () => {
      while (next < songs.length) {
        const i = next++;
        out[i] = await findOnYouTube(songs[i]!, lang);
      }
    }),
  );
  return out;
}

/** A song from a client: only the fields used, of the right types and sizes. */
export function cleanSong(v: unknown): SpotifySong | null {
  if (!v || typeof v !== "object") return null;
  const r = v as Record<string, unknown>;
  const title = clean(r.title).slice(0, 300);
  const artist = clean(r.artist).slice(0, 300);
  const duration = typeof r.duration === "number" && Number.isFinite(r.duration) && r.duration > 0 && r.duration < 86_400 ? Math.round(r.duration) : 0;
  const album = clean(r.album).slice(0, 300);
  return title ? { title, artist, duration, ...(album ? { album } : {}) } : null;
}
