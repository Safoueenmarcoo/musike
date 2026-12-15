import { QueueIcon, XIcon } from "@phosphor-icons/react";
import { useT } from "../i18n";
import { cn, formatTime } from "../lib/format";
import { usePlayer } from "../player/player";
import type { RemotePeer } from "../lib/apiTypes";
import type { Track } from "../lib/types";
import { useActivePeer } from "../stores/remote";
import { Artwork } from "./Artwork";
import { Equalizer } from "./Brand";
import { SortableList, useSortableRow, type SortableRow } from "./Sortable";

interface QueueRowProps {
  track: Track;
  i: number;
  isCurrent: boolean;
  live: boolean;
  sortable?: SortableRow;
}

function QueueRow({ track, i, isCurrent, live, sortable }: QueueRowProps) {
  const t = useT();
  const jumpTo = usePlayer((s) => s.jumpTo);
  const removeAt = usePlayer((s) => s.removeAt);
  return (
    <li
      ref={sortable?.ref}
      style={sortable?.style}
      className={cn(
        "group relative flex items-center gap-3 rounded-xl px-2 py-1.5 hover:bg-surface-3",
        sortable?.dragging && "bg-surface-3 shadow-[0_12px_32px_rgb(0_0_0/0.35)]",
      )}
    >
      <button type="button" onClick={() => jumpTo(i)} className="absolute inset-0 rounded-xl" aria-label={t.common.playX(track.title)} />
      {sortable?.handle}
      <Artwork src={track.thumb} trackId={track.id} className="pointer-events-none size-10 rounded-[8px]" />
      <div className="pointer-events-none min-w-0 flex-1">
        <p className={cn("truncate text-sm font-medium", isCurrent ? "text-accent-text" : "text-fg")}>{track.title}</p>
        <p className="truncate text-xs text-fg-2">{track.artist}</p>
      </div>
      {isCurrent ? (
        <Equalizer live={live} className="mr-2" />
      ) : (
        <>
          <span className="pointer-events-none font-mono text-xs text-fg-3 tabular-nums group-hover:hidden">
            {track.duration ? formatTime(track.duration) : ""}
          </span>
          <button
            type="button"
            onClick={() => removeAt(i)}
            aria-label={t.queue.removeX(track.title)}
            title={t.queue.remove}
            className="relative z-10 hidden size-8 place-items-center rounded-full text-fg-2 hover:bg-surface-4 hover:text-fg group-hover:grid max-md:grid"
          >
            <XIcon size={16} />
          </button>
        </>
      )}
    </li>
  );
}

function SortableQueueRow(props: QueueRowProps & { id: string }) {
  const t = useT();
  const sortable = useSortableRow(props.id, t.reorder.handle(props.track.title));
  return <QueueRow {...props} sortable={sortable} />;
}

/** The queue of the device that's playing, as far as it shares it (the next few songs), read-only here. */
function RemoteQueue({ peer }: { peer: RemotePeer }) {
  const t = useT();
  const state = peer.state;
  const next = state?.next ?? [];
  return (
    <div className="flex flex-col gap-4 py-2">
      {state && (
        <section>
          <h3 className="px-2 pb-2 text-xs font-medium text-fg-3">{t.queue.nowPlaying}</h3>
          <div className="flex items-center gap-3 rounded-xl px-2 py-1.5">
            <Artwork src={state.track.thumb} trackId={state.track.id} className="size-10 rounded-[8px]" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-accent-text">{state.track.title}</p>
              <p className="truncate text-xs text-fg-2">{state.track.artist}</p>
            </div>
          </div>
        </section>
      )}
      <section>
        <h3 className="px-2 pb-2 text-xs font-medium text-fg-3">{t.remote.queueThere(peer.name)}</h3>
        {next.length ? (
          <ul>
            {next.map((track, i) => (
              <li key={`${track.id}-${i}`} className="flex items-center gap-3 rounded-xl px-2 py-1.5">
                <Artwork src={track.thumb} trackId={track.id} className="size-10 rounded-[8px]" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{track.title}</p>
                  <p className="truncate text-xs text-fg-2">{track.artist}</p>
                </div>
              </li>
            ))}
          </ul>
        ) : null}
        <p className="px-2 pt-2 text-xs text-fg-3">{t.remote.queueThereEmpty(peer.name)}</p>
      </section>
    </div>
  );
}

export function QueueList({ compact = false }: { compact?: boolean }) {
  const peer = useActivePeer();
  if (peer) return <RemoteQueue peer={peer} />;
  return <LocalQueue compact={compact} />;
}

function LocalQueue({ compact = false }: { compact?: boolean }) {
  const t = useT();
  const queue = usePlayer((s) => s.queue);
  const index = usePlayer((s) => s.index);
  const live = usePlayer((s) => s.status === "playing" || s.status === "loading");
  const moveInQueue = usePlayer((s) => s.moveInQueue);
  const clearUpcoming = usePlayer((s) => s.clearUpcoming);
  const autoRadio = usePlayer((s) => s.autoRadio);
  const setAutoRadio = usePlayer((s) => s.setAutoRadio);

  const current = queue[index];
  const upcoming = queue.slice(index + 1);

  if (!current) {
    return (
      <div className="flex flex-col items-center gap-3 px-6 py-16 text-center">
        <span className="grid size-14 place-items-center rounded-[14px] bg-surface-3 text-fg-3">
          <QueueIcon size={26} />
        </span>
        <p className="font-medium">{t.queue.emptyTitle}</p>
        <p className="max-w-[28ch] text-sm text-fg-2">{t.queue.emptyBody}</p>
      </div>
    );
  }

  // The same song can be queued twice: each copy gets its own id for dragging.
  const seen = new Map<string, number>();
  const upcomingIds = upcoming.map((track) => {
    const n = (seen.get(track.id) ?? 0) + 1;
    seen.set(track.id, n);
    return `${track.id}:${n}`;
  });

  return (
    <div className={cn("flex flex-col gap-4", compact ? "" : "pb-4")}>
      <section>
        <h3 className="px-2 pb-1.5 text-xs font-medium text-fg-3">{t.queue.nowPlaying}</h3>
        <ul>
          <QueueRow track={current} i={index} isCurrent live={live} />
        </ul>
      </section>

      <section>
        <div className="flex items-center justify-between px-2 pb-1.5">
          <h3 className="text-xs font-medium text-fg-3">
            {t.queue.upNext} <span className="font-mono">{upcoming.length}</span>
          </h3>
          {upcoming.length > 0 && (
            <button type="button" onClick={clearUpcoming} className="text-xs font-medium text-fg-2 hover:text-fg">
              {t.queue.clear}
            </button>
          )}
        </div>
        {upcoming.length ? (
          <SortableList
            ids={upcomingIds}
            nameOf={(id) => upcoming[upcomingIds.indexOf(id)]?.title ?? ""}
            onMove={(from, to) => moveInQueue(index + 1 + from, index + 1 + to)}
          >
            <ul>
              {upcoming.map((track, k) => (
                <SortableQueueRow key={upcomingIds[k]} id={upcomingIds[k]!} track={track} i={index + 1 + k} isCurrent={false} live={live} />
              ))}
            </ul>
          </SortableList>
        ) : (
          <p className="px-2 text-sm text-fg-2">
            {t.queue.nothingQueued} {autoRadio ? t.queue.radioContinues : ""}
          </p>
        )}
      </section>

      <label className="mx-2 flex cursor-pointer items-center justify-between gap-3 rounded-xl bg-surface-1 px-3 py-2.5 ring-1 ring-line">
        <span>
          <span className="block text-sm font-medium">{t.queue.autoRadio}</span>
          <span className="block text-xs text-fg-2">{t.queue.autoRadioBody}</span>
        </span>
        <input
          type="checkbox"
          checked={autoRadio}
          onChange={(e) => setAutoRadio(e.target.checked)}
          className="peer sr-only"
        />
        <span
          aria-hidden="true"
          className={cn(
            "relative h-6 w-10 shrink-0 rounded-full transition-colors duration-200 peer-focus-visible:outline-2 peer-focus-visible:outline-accent",
            autoRadio ? "bg-accent" : "bg-surface-4",
          )}
        >
          <span
            className={cn(
              "absolute top-1 left-1 size-4 rounded-full transition-transform duration-200 ease-out-expo",
              autoRadio ? "translate-x-4 bg-accent-ink" : "bg-fg-2",
            )}
          />
        </span>
      </label>
    </div>
  );
}
