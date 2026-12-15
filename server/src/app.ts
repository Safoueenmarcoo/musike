import { createReadStream, existsSync } from "node:fs";
import { createServer } from "node:net";
import fastifyStatic from "@fastify/static";
import Fastify from "fastify";
import { cleanSong, findAllOnYouTube, isShortLink, parseSpotifyLink, resolveShortLink, spotifyEntity, type SpotifySong } from "./spotify.js";
import { ALBUM_ID, album, ARTIST_ID, artist, GENRE_ID, genre, genreArtists, genres, PLAYLIST_ID, playlist, searchAlbums, searchPlaylists } from "./browse.js";
import { config } from "./config.js";
import * as downloads from "./downloads.js";
import { downloadPath, fileDownloads } from "./downloadsFile.js";
import * as library from "./library.js";
import { fileStorage, fileStore } from "./libraryFile.js";
import * as sync from "./sync.js";
import * as connect from "./connect.js";
import { lanUrls, startLanHost, stopLanHost } from "./connectLan.js";
import { hostname } from "node:os";
import { findVideoFor, radio, search, suggestions } from "./search.js";
import { proxyStream, serveFile } from "./stream.js";
import { langOf, msg, tr } from "./i18n.js";
import { presentJob, startJob, systemInfo, type Channel } from "./system.js";
import { refreshTools, type Tools } from "./tools.js";
import { HttpError, VIDEO_ID, type Track } from "./types.js";
import { downloadHd, pruneCache, resolveStreams } from "./ytdlp.js";

function videoId(params: unknown): string {
  const id = (params as { id?: string }).id ?? "";
  if (!VIDEO_ID.test(id)) throw new HttpError(400, msg("invalidVideoId"));
  return id;
}

function query(q: unknown): string {
  const s = typeof q === "string" ? q.trim() : "";
  if (!s) throw new HttpError(400, msg("emptyQuery"));
  return s.slice(0, 200);
}

export interface StartOptions {
  port?: number;
  host?: string;
  /** Try the next ports when the preferred one is taken (the desktop app does this). */
  portFallback?: boolean;
}

export interface RunningServer {
  port: number;
  tools: Tools;
  close: () => Promise<void>;
}

/** Builds the Musike HTTP server (API + web app) and starts listening. */
export async function startServer(opts: StartOptions = {}): Promise<RunningServer> {
  library.useLibraryStorage(fileStorage());
  downloads.useDownloadsBackend(fileDownloads());
  sync.useSync({ storage: fileStore(), api: config.githubApi });
  const found = await refreshTools();
  const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? "warn" } });

  app.setErrorHandler((err, req, reply) => {
    const e = err as Error & { statusCode?: number };
    const status = e instanceof HttpError ? e.status : e.statusCode ?? 500;
    if (status >= 500) app.log.error(e);
    // Musike's own errors are translated into the language the app asked for.
    const error = e instanceof HttpError ? tr(langOf(req), e.text) : e.message;
    if (!reply.sent) reply.code(status).send({ error, code: e instanceof HttpError ? e.code : undefined });
  });

  app.get("/api/health", async () => ({ ok: true }));

  // System: yt-dlp status and one-click update

  app.get("/api/system", (req) => systemInfo(langOf(req)));

  app.post("/api/system/ytdlp", async (req) => {
    const { channel } = (req.body ?? {}) as { channel?: string };
    return presentJob(startJob((channel === "nightly" ? "nightly" : "stable") satisfies Channel), langOf(req));
  });

  // Discovery

  app.get("/api/search", async (req) => {
    const { q, type } = req.query as { q?: string; type?: string };
    return { tracks: await search(query(q), type === "video" ? "video" : "song", langOf(req)) };
  });

  /** A pasted Spotify link: what it points at, read from Spotify's public embed page. */
  app.get("/api/spotify", async (req) => {
    const { link } = req.query as { link?: string };
    const text = typeof link === "string" ? link.slice(0, 500) : "";
    const ref = parseSpotifyLink(text) ?? (isShortLink(text) ? await resolveShortLink(text).catch(() => null) : null);
    if (!ref) throw new HttpError(400, msg("spotifyBadLink"));
    try {
      return await spotifyEntity(ref);
    } catch (e) {
      throw new HttpError((e as { status?: number }).status === 404 ? 404 : 502, msg((e as { status?: number }).status === 404 ? "spotifyNotFound" : "spotifyUnavailable"));
    }
  });

  /** Spotify songs found on YouTube Music (null where none fits): `{ songs: [{ title, artist, duration }] }`, 10 at most. */
  app.post("/api/spotify/match", async (req) => {
    const { songs } = (req.body ?? {}) as { songs?: unknown };
    if (!Array.isArray(songs)) throw new HttpError(400, msg("spotifyBadLink"));
    const list = songs.slice(0, 10).map(cleanSong);
    const found = await findAllOnYouTube(list.filter((s): s is SpotifySong => !!s), langOf(req));
    let k = 0;
    return { tracks: list.map((s) => (s ? found[k++] ?? null : null)) };
  });

  app.get("/api/suggest", async (req) => {
    const { q } = req.query as { q?: string };
    if (!q?.trim()) return { suggestions: [] };
    return { suggestions: await suggestions(q.trim().slice(0, 100), langOf(req)).catch(() => []) };
  });

  app.get("/api/radio/:id", async (req) => ({ tracks: await radio(videoId(req.params)) }));

  // Browse by genre: genre → its artists or all its songs → an artist's top songs

  app.get("/api/genres", async (req) => ({ genres: await genres(langOf(req)) }));

  app.get("/api/genres/:gid", async (req) => {
    const { gid } = req.params as { gid: string };
    if (!GENRE_ID.test(gid)) throw new HttpError(400, msg("invalidGenre"));
    return genre(gid, langOf(req));
  });

  /** "Load more" for a genre's artists: `offset` is how many the app already shows. */
  app.get("/api/genres/:gid/artists", async (req) => {
    const { gid } = req.params as { gid: string };
    const offset = Number((req.query as { offset?: string }).offset ?? 0);
    if (!GENRE_ID.test(gid)) throw new HttpError(400, msg("invalidGenre"));
    if (!Number.isInteger(offset) || offset < 0 || offset > 1000) throw new HttpError(400, msg("invalidOffset"));
    return genreArtists(gid, offset, langOf(req));
  });

  app.get("/api/artists/:aid", async (req) => {
    const { aid } = req.params as { aid: string };
    if (!ARTIST_ID.test(aid)) throw new HttpError(400, msg("invalidArtist"));
    return artist(aid, langOf(req));
  });

  app.get("/api/albums/:alid", async (req) => {
    const { alid } = req.params as { alid: string };
    if (!ALBUM_ID.test(alid)) throw new HttpError(400, msg("invalidAlbum"));
    return album(alid, langOf(req));
  });

  app.get("/api/search/albums", async (req) => {
    const { q } = req.query as { q?: string };
    return { albums: await searchAlbums(query(q), langOf(req)) };
  });

  /** A YouTube playlist (not one of the library's: those live under /api/playlists). */
  app.get("/api/youtube-playlists/:plid", async (req) => {
    const { plid } = req.params as { plid: string };
    if (!PLAYLIST_ID.test(plid)) throw new HttpError(400, msg("invalidPlaylist"));
    return playlist(plid, langOf(req));
  });

  app.get("/api/search/playlists", async (req) => {
    const { q } = req.query as { q?: string };
    return { playlists: await searchPlaylists(query(q), langOf(req)) };
  });

  /** The music video for a song, so "Vídeo" mode can show the clip instead of a still cover. */
  app.get("/api/video-for/:id", async (req) => {
    const { title, artist, duration } = req.query as { title?: string; artist?: string; duration?: string };
    if (!title?.trim()) throw new HttpError(400, msg("missingTitle"));
    const track = await findVideoFor(videoId(req.params), title.slice(0, 200), (artist ?? "").slice(0, 200), Number(duration) || 0);
    return { track };
  });

  // Playback

  /** Resolves stream URLs ahead of time so the next track starts instantly. */
  app.post("/api/prepare/:id", async (req) => {
    const id = videoId(req.params);
    // A downloaded song has nothing to resolve (and may be all there is to play, with no internet).
    const saved = await downloads.downloadOf(id);
    if (saved) return { id, title: saved.track.title, duration: saved.track.duration, hasSdVideo: false };
    const r = await resolveStreams(id);
    return { id: r.id, title: r.title, duration: r.duration, hasSdVideo: !!r.video };
  });

  app.get("/api/stream/:id/audio", async (req, reply) => {
    const id = videoId(req.params);
    // A downloaded song plays from disk: at once, and with no internet at all.
    const saved = await downloads.downloadOf(id);
    if (saved) {
      const file = downloadPath(saved.file);
      if (existsSync(file)) return serveFile(req, reply, file, saved.mime);
      // The file was deleted by hand: forget the download and stream the song again.
      await downloads.forgetDownload(id);
    }
    return proxyStream(req, reply, id, "audio");
  });

  app.get("/api/stream/:id/video", async (req, reply) => {
    const id = videoId(req.params);
    const { q } = req.query as { q?: string };
    if (q === "hd") return serveFile(req, reply, await downloadHd(id), "video/mp4");
    const resolved = await resolveStreams(id);
    if (!resolved.video) return serveFile(req, reply, await downloadHd(id), "video/mp4");
    return proxyStream(req, reply, id, "video");
  });

  // Downloads: songs saved for offline listening

  app.get("/api/downloads", (req) => downloads.getDownloads(langOf(req)));

  /** Queues `{ tracks: [...] }` for download and answers at once; the app follows the progress with GET. */
  app.post("/api/downloads", async (req) => {
    const { tracks } = (req.body ?? {}) as { tracks?: unknown };
    return downloads.enqueue(tracks, langOf(req));
  });

  /** `{ ids: [...] }` removes those songs (cancelling the ones still downloading); without `ids`, every download goes. */
  app.post("/api/downloads/remove", async (req) => {
    const { ids } = (req.body ?? {}) as { ids?: unknown };
    if (ids !== undefined && !(Array.isArray(ids) && ids.every((id) => typeof id === "string" && VIDEO_ID.test(id)))) {
      throw new HttpError(400, msg("invalidVideoId"));
    }
    return downloads.removeDownloads((ids as string[] | undefined) ?? null, langOf(req));
  });

  /** Keeps a whole collection downloaded, or stops: `{ favorites: boolean }` or `{ playlist: { id, on } }`. */
  app.post("/api/downloads/offline", async (req) => {
    const body = (req.body ?? {}) as { favorites?: unknown; playlist?: { id?: unknown; on?: unknown } };
    const change: { favorites?: boolean; playlist?: { id: string; on: boolean } } = {};
    if (typeof body.favorites === "boolean") change.favorites = body.favorites;
    if (body.playlist && typeof body.playlist.id === "string" && typeof body.playlist.on === "boolean") {
      change.playlist = { id: body.playlist.id, on: body.playlist.on };
    }
    return downloads.setOffline(change, langOf(req));
  });

  /** A downloaded song's cover, so the library still has its artwork with no internet. */
  app.get("/api/downloads/:id/cover", async (req, reply) => {
    const saved = await downloads.downloadOf(videoId(req.params));
    const file = saved?.cover ? downloadPath(saved.cover) : null;
    if (!file || !existsSync(file)) return reply.code(404).send({ error: tr(langOf(req), msg("routeNotFound")) });
    reply.header("content-type", "image/jpeg");
    reply.header("cache-control", "private, max-age=86400");
    return reply.send(createReadStream(file));
  });

  // Sync between devices, through a GitHub gist

  app.get("/api/sync", (req) => sync.syncStatus(langOf(req)));

  /** `{ token }`: links this Musike to the user's GitHub and syncs. */
  app.post("/api/sync", async (req) => {
    await sync.connect(((req.body ?? {}) as { token?: unknown }).token);
    return sync.syncStatus(langOf(req));
  });

  app.post("/api/sync/now", async (req) => {
    await sync.syncNow();
    return sync.syncStatus(langOf(req));
  });

  app.delete("/api/sync", async (req) => {
    await sync.disconnect();
    return sync.syncStatus(langOf(req));
  });

  // Remote playback between devices (connect.ts)

  /** Long poll: answers when something newer than `since` happens (a device appears, a state, a command), or after 25 s. */
  app.get("/api/connect", async (req) => {
    const since = Number((req.query as { since?: string }).since ?? 0);
    return connect.waitConnect(Number.isFinite(since) ? since : 0);
  });

  /** This device's playback, sent by the app when it changes. */
  app.post("/api/connect/state", async (req) => {
    const { state } = (req.body ?? {}) as { state?: unknown };
    await connect.setLocalState(cleanPlayState(state));
    return { ok: true };
  });

  app.post("/api/connect/command", async (req) => {
    const { to, action, position, songs } = (req.body ?? {}) as { to?: unknown; action?: unknown; position?: unknown; songs?: unknown };
    if (typeof to !== "string" || !connect.ACTIONS.includes(action as connect.Action)) {
      throw new HttpError(400, msg("routeNotFound"));
    }
    const answered = await connect.sendCommand(to, action as connect.Action, typeof position === "number" ? position : undefined, cleanSongs(songs));
    return { answered };
  });

  // Library

  app.get("/api/library", () => library.getLibrary());

  /** Restores a backup file exported by any Musike instance. Big libraries need more than the 1 MB default body. */
  app.post("/api/library/import", { bodyLimit: 25 * 1024 * 1024 }, async (req) => {
    const body = (req.body ?? {}) as { backup?: { format?: unknown; version?: unknown; library?: unknown }; mode?: unknown };
    const backup = body.backup;
    if (backup?.format !== "musike-backup") throw new HttpError(400, msg("notBackup"));
    if (typeof backup.version !== "number" || backup.version > 1) {
      throw new HttpError(400, msg("newerBackup"));
    }
    return library.importLibrary(backup.library, body.mode === "replace" ? "replace" : "merge");
  });

  /** Favorites in a new order: `{ ids: [video ids] }`. */
  app.put("/api/favorites/order", async (req) => {
    const { ids } = (req.body ?? {}) as { ids?: unknown };
    if (!Array.isArray(ids)) throw new HttpError(400, msg("invalidTrack"));
    return {
      favorites: await library.reorderFavorites(ids.slice(0, 20000).filter((id): id is string => typeof id === "string" && VIDEO_ID.test(id))),
    };
  });

  app.put("/api/favorites/:id", async (req) => {
    const track = library.sanitizeTrack(req.body);
    if (track.id !== videoId(req.params)) throw new HttpError(400, msg("idMismatch"));
    return { favorites: await library.addFavorite(track) };
  });

  /** Bulk add, e.g. from the list search. */
  app.post("/api/favorites", async (req) => {
    const { tracks } = (req.body ?? {}) as { tracks?: unknown };
    if (!Array.isArray(tracks)) throw new HttpError(400, msg("tracksRequired"));
    return { favorites: await library.addFavorites(tracks.slice(0, 500).map(library.sanitizeTrack)) };
  });

  app.delete("/api/favorites/:id", async (req) => ({ favorites: await library.removeFavorite(videoId(req.params)) }));

  app.post("/api/history", async (req) => ({ history: await library.pushHistory(library.sanitizeTrack(req.body)) }));

  app.post("/api/playlists", async (req) => {
    const body = (req.body ?? {}) as { name?: unknown; tracks?: unknown };
    const tracks = Array.isArray(body.tracks) ? body.tracks.slice(0, 500).map(library.sanitizeTrack) : [];
    return library.createPlaylist(typeof body.name === "string" ? body.name : "", tracks);
  });

  app.patch("/api/playlists/:pid", async (req) => {
    const { pid } = req.params as { pid: string };
    const { name } = (req.body ?? {}) as { name?: unknown };
    return library.renamePlaylist(pid, typeof name === "string" ? name : "");
  });

  app.delete("/api/playlists/:pid", async (req, reply) => {
    await library.deletePlaylist((req.params as { pid: string }).pid);
    return reply.code(204).send();
  });

  /** One track, or `{ tracks: [...] }` to add many at once. */
  app.post("/api/playlists/:pid/tracks", async (req) => {
    const body = (req.body ?? {}) as { tracks?: unknown };
    const tracks = Array.isArray(body.tracks) ? body.tracks.slice(0, 500).map(library.sanitizeTrack) : library.sanitizeTrack(req.body);
    return library.addToPlaylist((req.params as { pid: string }).pid, tracks);
  });

  /** The playlist's songs in a new order: `{ ids: [video ids] }`. */
  app.put("/api/playlists/:pid/order", async (req) => {
    const { ids } = (req.body ?? {}) as { ids?: unknown };
    if (!Array.isArray(ids)) throw new HttpError(400, msg("invalidTrack"));
    return library.reorderPlaylist(
      (req.params as { pid: string }).pid,
      ids.slice(0, 5000).filter((id): id is string => typeof id === "string" && VIDEO_ID.test(id)),
    );
  });

  app.delete("/api/playlists/:pid/tracks/:id", async (req) =>
    library.removeFromPlaylist((req.params as { pid: string }).pid, videoId(req.params)),
  );

  // Web app (production build)

  if (existsSync(config.webDist)) {
    // Wildcard mode resolves files per request, so rebuilding the web app never needs a server restart.
    await app.register(fastifyStatic, { root: config.webDist });
    app.setNotFoundHandler((req, reply) => {
      if (req.method === "GET" && !req.url.startsWith("/api/")) return reply.sendFile("index.html");
      reply.code(404).send({ error: tr(langOf(req), msg("routeNotFound")) });
    });
  }

  const host = opts.host ?? config.host;
  const preferred = opts.port ?? config.port;
  const port = opts.portFallback ? await freePort(preferred, host) : preferred;
  await app.listen({ port, host });

  pruneCache().catch(() => {});
  // Songs the library says to keep downloaded, including any that failed last time.
  void downloads.reconcile("all").catch(() => {});
  sync.startAutoSync();
  // Remote playback runs while this device is linked (it shares the sync token's secret).
  const startRemote = async (token: string | null) => {
    if (!token) return connect.stopConnect();
    const lan = process.env.MUSIKE_CONNECT_LAN !== "0" && (await startLanHost()) > 0;
    await connect.startConnect({
      token,
      store: fileStore(),
      name: config.deviceName || hostname() || "Computer",
      kind: config.binDir ? "desktop" : "web",
      relayUrl: config.relayUrl,
      fetch: (...args) => fetch(...args),
      ...(lan ? { host: { urls: lanUrls } } : {}),
    });
  };
  const unlink = sync.onSyncLink((token) => void startRemote(token).catch(() => {}));
  void sync.syncToken().then(startRemote).catch(() => {});
  return {
    port,
    tools: found,
    close: () => {
      sync.stopAutoSync();
      unlink();
      connect.stopConnect();
      stopLanHost();
      return app.close();
    },
  };
}

/** A play state from the app, checked: a valid track, a status, numbers. */
function cleanPlayState(input: unknown): connect.PlayState | null {
  if (!input || typeof input !== "object") return null;
  const s = input as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0);
  const next = Array.isArray(s.next) ? cleanTrackList(s.next, 10) : [];
  return {
    track: library.sanitizeTrack(s.track),
    status: s.status === "playing" ? "playing" : "paused",
    position: num(s.position),
    duration: num(s.duration),
    ...(next.length ? { next } : {}),
  };
}

/** Valid songs from a list, the rest dropped. */
function cleanTrackList(list: unknown[], max: number): Track[] {
  return list.slice(0, max).flatMap((t) => {
    try {
      return [library.sanitizeTrack(t)];
    } catch {
      return [];
    }
  });
}

/** The songs of a "load" or "enqueue" command. */
function cleanSongs(input: unknown): connect.CommandSongs | undefined {
  if (!input || typeof input !== "object") return undefined;
  const s = input as Record<string, unknown>;
  const tracks = Array.isArray(s.tracks) ? cleanTrackList(s.tracks, 500) : [];
  if (!tracks.length) return undefined;
  return {
    tracks,
    ...(typeof s.index === "number" && Number.isInteger(s.index) && s.index >= 0 ? { index: s.index } : {}),
    ...(typeof s.play === "boolean" ? { play: s.play } : {}),
    ...(typeof s.asNext === "boolean" ? { asNext: s.asNext } : {}),
  };
}

/** First free port from `start` (up to 10 tries), so a second copy or a dev server doesn't block launch. */
async function freePort(start: number, host: string): Promise<number> {
  for (let port = start; port < start + 10; port++) {
    const free = await new Promise<boolean>((resolve) => {
      const probe = createServer()
        .once("error", () => resolve(false))
        .once("listening", () => probe.close(() => resolve(true)))
        .listen(port, host);
    });
    if (free) return port;
  }
  throw new HttpError(500, msg("noFreePort", { from: start, to: start + 9 }));
}
