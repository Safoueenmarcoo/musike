import { ArrowRightIcon, LinkIcon, MagnifyingGlassIcon, WarningCircleIcon } from "@phosphor-icons/react";
import { useRemote } from "../hooks/useRemote";
import { useI18n } from "../i18n";
import { api } from "../lib/api";
import type { AlbumPage } from "../lib/types";
import { Link, useNavigate } from "react-router";
import { foundTracks, spotifyTitle, useSpotify } from "../hooks/useSpotify";
import { useT } from "../i18n";
import { paths } from "../lib/routes";
import { Artwork } from "./Artwork";
import { EmptyState } from "./Page";
import { TrackList, TrackListSkeleton } from "./TrackList";

/**
 * Search with a Spotify link pasted in: a song is looked for on YouTube and shown as a result; an album, playlist
 * or artist shows as a card that opens its page, where its songs are looked for.
 */
export function SpotifyResult({ link }: { link: string }) {
  const t = useT();
  const navigate = useNavigate();
  const isSong = /(^spotify:track:|\/track\/)/i.test(link);
  // Albums and playlists are only read here (one request); their songs are looked for once opened.
  const s = useSpotify(link, isSong);
  const e = s.entity;

  if (s.status === "error" && !e) {
    return <EmptyState icon={<WarningCircleIcon size={28} />} title={t.spotify.openFailed} body={s.message ?? ""} />;
  }
  if (!e) return <TrackListSkeleton rows={1} />;

  if (e.kind === "track" || isSong) {
    const song = e.songs[0];
    const found = foundTracks(s);
    if (found.length) {
      return (
        <div className="flex flex-col gap-2">
          <p className="flex items-center gap-1.5 px-3 text-xs font-medium text-accent-text">
            <LinkIcon size={14} /> {t.spotify.kind.track}
          </p>
          <TrackList tracks={found} header={false} showAlbum />
        </div>
      );
    }
    if (!s.done) return <p className="px-3 py-6 text-sm text-fg-2">{t.spotify.looking(song?.title ?? e.title)}</p>;
    return (
      <EmptyState
        icon={<MagnifyingGlassIcon size={28} />}
        title={t.spotify.notOnYouTube(song?.title ?? e.title, song?.artist ?? e.subtitle)}
        body={t.spotify.notOnYouTubeBody}
        action={
          <button
            type="button"
            onClick={() => navigate(`${paths.search}?q=${encodeURIComponent(`${(song?.artist ?? "").split(",")[0]} ${song?.title ?? e.title}`.trim())}`)}
            className="mt-2 h-11 rounded-full bg-surface-3 px-6 text-sm font-medium hover:bg-surface-4"
          >
            {t.spotify.searchByName}
          </button>
        }
      />
    );
  }

  return (
    <div className="px-2 md:px-3">
      <Link
        to={paths.spotify(e.kind, e.id)}
        state={{ name: spotifyTitle(e) }}
        className="flex w-full items-center gap-4 rounded-[16px] bg-surface-2 p-3 text-left ring-1 ring-line transition-colors hover:bg-surface-3"
      >
        <Artwork src={e.cover} className="size-20 shrink-0 rounded-[12px] md:size-24" />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5 text-xs font-medium text-accent-text">
            <LinkIcon size={14} /> {t.spotify.kind[e.kind]}
          </span>
          <span className="mt-1 line-clamp-2 font-semibold">{spotifyTitle(e)}</span>
          <span className="block truncate text-xs text-fg-2">
            {[e.kind === "album" || e.kind === "artist" ? "" : e.subtitle, t.spotify.songs(e.songs.length)].filter(Boolean).join(" · ")}
          </span>
        </span>
        <span className="flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-accent px-4 text-sm font-semibold text-accent-ink">
          {t.spotify.open} <ArrowRightIcon size={16} />
        </span>
      </Link>
    </div>
  );
}

/** A pasted YouTube or YouTube Music playlist or album link: a card that opens its page (Save, Download, Play). */
export function YouTubeCollectionCard({ kind, id }: { kind: "playlist" | "album"; id: string }) {
  const t = useT();
  const lang = useI18n((s) => s.lang);
  const page = useRemote<AlbumPage>(`${kind === "album" ? "album" : "playlist"}:${lang}:${id}`, (signal) =>
    kind === "album" ? api.album(id, signal) : api.youtubePlaylist(id, signal),
  );
  if (page.status === "error") {
    return <EmptyState icon={<WarningCircleIcon size={28} />} title={t.youtubePlaylist.openFailed} body={t.youtubePlaylist.linkFailedBody} />;
  }
  if (page.status !== "ok") return <TrackListSkeleton rows={1} />;
  const p = page.data;
  const to = kind === "album" ? paths.album(id) : paths.youtubePlaylist(id);
  return (
    <div className="px-2 md:px-3">
      <Link to={to} state={{ name: p.title }} className="flex w-full items-center gap-4 rounded-[16px] bg-surface-2 p-3 text-left ring-1 ring-line transition-colors hover:bg-surface-3">
        <Artwork src={p.art} fallback={p.thumb} className="size-20 shrink-0 rounded-[12px] md:size-24" />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5 text-xs font-medium text-accent-text">
            <LinkIcon size={14} /> {kind === "album" ? t.youtubePlaylist.albumLink : t.youtubePlaylist.link}
          </span>
          <span className="mt-1 line-clamp-2 font-semibold">{p.title}</span>
          <span className="block truncate text-xs text-fg-2">{[p.artist, t.spotify.songs(p.tracks.length)].filter(Boolean).join(" · ")}</span>
        </span>
        <span className="flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-accent px-4 text-sm font-semibold text-accent-ink">
          {t.spotify.open} <ArrowRightIcon size={16} />
        </span>
      </Link>
    </div>
  );
}
