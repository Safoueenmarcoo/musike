import { ArrowCircleDownIcon, ArrowRightIcon, MusicNotesIcon, PauseIcon, PlayIcon, PlaylistIcon, ShuffleIcon, WarningCircleIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { Link, useLocation, useParams } from "react-router";
import { Artwork } from "../components/Artwork";
import { DownloadAllButton, ProgressRing } from "../components/Download";
import { IconButton, PlayDisc } from "../components/IconButton";
import { BackButton, EmptyState, PageHeader } from "../components/Page";
import { SelectableTrackList } from "../components/Selection";
import { TrackListSkeleton } from "../components/TrackList";
import { useRemote, type Remote } from "../hooks/useRemote";
import { asAlbumPage, missingSongs, spotifyLink, useSpotify } from "../hooks/useSpotify";
import { useI18n, useT } from "../i18n";
import { api, capabilities } from "../lib/api";
import { shuffled } from "../lib/format";
import { paths } from "../lib/routes";
import type { AlbumPage } from "../lib/types";
import { usePlayer } from "../player/player";
import { saveAndDownload, savedCopy } from "../lib/youtubePlaylists";
import { useDownloads } from "../stores/downloads";
import { useLibrary } from "../stores/library";

/**
 * An album, its tracks in their original order: play it whole, shuffle it, save it or pick from it. A YouTube
 * playlist (`source="playlist"`) opens here too, and so does a pasted Spotify link (`source="spotify"`), its songs
 * found on YouTube as the page loads. For both, Download saves it to the library and keeps that copy downloaded.
 */
export default function Album({ source = "album" }: { source?: "album" | "playlist" | "spotify" }) {
  const { id = "", kind: spotifyKind = "" } = useParams();
  const location = useLocation();
  const lang = useI18n((s) => s.lang);
  const t = useT();
  const isSpotify = source === "spotify";
  // Saved to the library and kept downloaded as a copy, rather than downloaded song by song.
  const isPlaylist = source === "playlist" || isSpotify;
  const remote = useRemote<AlbumPage>(
    `${source}:${lang}:${id}`,
    (signal) => (source === "playlist" ? api.youtubePlaylist(id, signal) : api.album(id, signal)),
    !isSpotify,
  );
  const spotify = useSpotify(isSpotify ? spotifyLink(spotifyKind, id) : null);
  const spotifyPage = isSpotify ? asAlbumPage(spotify) : null;
  const page: Remote<AlbumPage> & { retry: () => void } = !isSpotify
    ? remote
    : spotify.status === "error" && !spotifyPage
      ? { status: "error", message: spotify.message ?? "", retry: spotify.retry }
      : spotifyPage
        ? { status: "ok", data: spotifyPage, retry: spotify.retry }
        : { status: "loading", retry: spotify.retry };
  // Spotify songs are still being looked for on YouTube: saving now would leave some out.
  const pending = isSpotify && !spotify.done;
  const missing = isSpotify ? missingSongs(spotify) : [];
  const playList = usePlayer((s) => s.playList);
  const toggle = usePlayer((s) => s.toggle);
  const queue = usePlayer((s) => s.queue);
  const status = usePlayer((s) => s.status);
  const createPlaylist = useLibrary((s) => s.createPlaylist);
  const [saved, setSaved] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [keeping, setKeeping] = useState(false);

  const album = page.status === "ok" ? page.data : null;
  const tracks = album?.tracks ?? [];
  const title = album?.title || (location.state as { name?: string } | null)?.name || (isPlaylist ? t.youtubePlaylist.fallbackName : t.album.fallbackName);
  // A YouTube playlist saved earlier (here, from search, or on another synced device) and whether it's kept downloaded.
  const copy = useLibrary((s) => (isPlaylist && album ? savedCopy(s.playlists, title) : null));
  const kept = useDownloads((s) => !!copy && s.offline.playlists.includes(copy.id));
  // The queue holds exactly this album: the big button pauses and resumes instead of starting over.
  const isThisPlaying = tracks.length > 0 && queue.length === tracks.length && queue.every((q, i) => q.id === tracks[i]?.id);
  const playing = isThisPlaying && (status === "playing" || status === "loading");

  const save = async () => {
    if (!album) return;
    setSaving(true);
    const p = await createPlaylist(isPlaylist || !album.artist ? title : `${album.title} · ${album.artist}`, tracks);
    setSaving(false);
    if (p) setSaved(p.id);
  };

  return (
    <div className="pb-8">
      <PageHeader title={title} actions={<BackButton fallback={paths.search} />} />

      <div className="relative">
        <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 -top-20 h-72 bg-linear-to-b from-accent-soft to-transparent" />
        <div className="relative flex flex-col items-center gap-5 px-4 pt-2 pb-6 md:flex-row md:items-end md:gap-6 md:px-6 md:pt-6">
          {album ? (
            <Artwork
              src={album.art}
              fallback={album.thumb}
              iconSize={64}
              className="size-44 shrink-0 rounded-[18px] shadow-[0_24px_60px_rgb(0_0_0/0.4)] md:size-52"
            />
          ) : (
            <span className="skeleton size-44 shrink-0 rounded-[18px] md:size-52" />
          )}
          <div className="flex min-w-0 flex-col items-center gap-2 text-center md:items-start md:text-left">
            {album?.kind && <span className="text-xs font-medium text-fg-2">{album.kind}</span>}
            <h1 className="max-w-full text-[28px] leading-[1.1] font-bold tracking-tight break-words md:text-5xl">{title}</h1>
            {album?.artist &&
              (album.artistId ? (
                <Link to={paths.artist(album.artistId)} state={{ name: album.artist }} className="font-medium hover:underline">
                  {album.artist}
                </Link>
              ) : (
                <span className="font-medium">{album.artist}</span>
              ))}
            {album?.info && <p className="font-mono text-[13px] text-fg-2">{album.info}</p>}
          </div>
        </div>
      </div>

      {album && tracks.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 px-4 pb-4 md:px-6">
          <PlayDisc
            label={playing ? t.common.pause : t.album.play(album.title)}
            px={56}
            onClick={() => (isThisPlaying ? toggle() : playList(tracks, 0))}
          >
            {playing ? <PauseIcon size={24} weight="fill" /> : <PlayIcon size={24} weight="fill" />}
          </PlayDisc>
          <IconButton label={t.album.shuffle} size="lg" onClick={() => playList(shuffled(tracks), 0)}>
            <ShuffleIcon size={24} />
          </IconButton>
          {saved || copy ? (
            <Link
              to={paths.playlist(saved ?? copy!.id)}
              className="ml-1 flex h-11 items-center gap-2 rounded-full bg-accent-soft px-4 text-sm font-medium text-accent-text"
            >
              {t.album.openPlaylist} <ArrowRightIcon size={16} />
            </Link>
          ) : (
            <button
              type="button"
              disabled={saving || pending}
              title={pending ? t.spotify.waitForAll : undefined}
              onClick={() => void save()}
              className="ml-1 flex h-11 items-center gap-2 rounded-full bg-surface-3 px-4 text-sm font-medium transition-transform hover:bg-surface-4 active:scale-[0.97] disabled:opacity-60"
            >
              <PlaylistIcon size={18} /> {isPlaylist ? t.youtubePlaylist.save : t.album.saveAsPlaylist}
            </button>
          )}
          {!isPlaylist ? (
            <DownloadAllButton tracks={tracks} variant="pill" />
          ) : kept && copy ? (
            <DownloadAllButton tracks={copy.tracks} collection={{ kind: "playlist", id: copy.id }} variant="pill" />
          ) : (
            capabilities.downloads && (
              <button
                type="button"
                disabled={keeping || pending}
                title={pending ? t.spotify.waitForAll : t.youtubePlaylist.downloadHint}
                onClick={async () => {
                  setKeeping(true);
                  await saveAndDownload({ ...album, title });
                  setKeeping(false);
                }}
                className="flex h-11 items-center gap-2 rounded-full bg-accent px-4 text-sm font-semibold text-accent-ink transition-transform active:scale-[0.97] disabled:opacity-60"
              >
                {keeping ? <ProgressRing value={null} size={18} /> : <ArrowCircleDownIcon size={18} />} {t.youtubePlaylist.download}
              </button>
            )
          )}
        </div>
      )}

      {page.status === "loading" && <TrackListSkeleton />}

      {page.status === "error" && (
        <EmptyState
          icon={<WarningCircleIcon size={28} />}
          title={isSpotify ? t.spotify.openFailed : isPlaylist ? t.youtubePlaylist.openFailed : t.album.openFailed}
          body={page.message}
          action={
            <button
              type="button"
              onClick={page.retry}
              className="mt-2 h-11 rounded-full bg-surface-3 px-6 text-sm font-medium hover:bg-surface-4"
            >
              {t.common.retry}
            </button>
          }
        />
      )}

      {album &&
        (tracks.length ? (
          <SelectableTrackList key={id} tracks={tracks} numbered />
        ) : pending ? (
          <TrackListSkeleton rows={4} />
        ) : (
          <EmptyState icon={<MusicNotesIcon size={28} />} title={t.album.noTracks} body={isPlaylist ? t.youtubePlaylist.noTracksBody : t.album.noTracksBody} />
        ))}

      {pending && tracks.length > 0 && <TrackListSkeleton rows={2} />}

      {missing.length > 0 && (
        <details className="mx-4 mt-6 rounded-[16px] bg-surface-1 p-4 ring-1 ring-line md:mx-6">
          <summary className="cursor-pointer text-sm font-medium">{t.spotify.missingTitle(missing.length)}</summary>
          <p className="mt-1 text-xs text-fg-2">{t.spotify.missingBody}</p>
          <ul className="mt-3 flex flex-col gap-1">
            {missing.map((m, i) => (
              <li key={`${m.title}-${i}`}>
                <Link
                  to={`${paths.search}?q=${encodeURIComponent(`${m.artist.split(",")[0]} ${m.title}`)}`}
                  className="flex items-baseline gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-surface-3"
                >
                  <span className="truncate font-medium">{m.title}</span>
                  <span className="truncate text-xs text-fg-2">{m.artist}</span>
                </Link>
              </li>
            ))}
          </ul>
        </details>
      )}
      {isSpotify && spotify.done && (spotify.entity?.songs.length ?? 0) >= 100 && (
        <p className="mx-4 mt-4 text-xs text-fg-3 md:mx-6">{t.spotify.limit}</p>
      )}
    </div>
  );
}
