import { KeyboardIcon, QueueIcon, SidebarSimpleIcon } from "@phosphor-icons/react";
import { cn } from "../lib/format";
import { useT } from "../i18n";
import { useStatusText } from "../player/player";
import { useActiveView } from "../stores/remote";
import { useUi } from "../stores/ui";
import { Artwork } from "./Artwork";
import { FavoriteButton, ModeSwitch, Scrubber, SpeedChip, Transport, Volume } from "./Controls";
import { ActiveDeviceLine, DevicesButton } from "./Devices";
import { DownloadButton } from "./Download";
import { IconButton } from "./IconButton";

/** Desktop and tablet player: a floating island under the content. */
export function PlayerBar() {
  // This device's song, or the one playing on the active device.
  const view = useActiveView();
  const { track, status, peer } = view;
  const localStatusText = useStatusText();
  const statusText = peer ? null : localStatusText;
  const t = useT();
  const panelOpen = useUi((s) => s.panelOpen || s.drawerOpen);
  const panelTab = useUi((s) => s.panelTab);
  const togglePanel = useUi((s) => s.togglePanel);
  const setShortcutsOpen = useUi((s) => s.setShortcutsOpen);

  return (
    <div className="island shrink-0">
      <div className="island-core grid h-[84px] grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-4 px-3 lg:px-4">
        <div className="flex min-w-0 items-center gap-3">
          {track ? (
            <>
              <button
                type="button"
                onClick={() => togglePanel("playing")}
                aria-label={t.player.showNowPlaying}
                className="group relative shrink-0 rounded-[10px] transition-transform active:scale-[0.96]"
              >
                <Artwork src={track.thumb} trackId={track.id} className="size-14 rounded-[10px]" />
              </button>
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{track.title}</p>
                <p className={cn("truncate text-[13px]", status === "error" ? "text-danger" : "text-fg-2")}>
                  {statusText ?? track.artist}
                </p>
                {peer && <ActiveDeviceLine peer={peer} playing={status === "playing"} className="text-[12px]" />}
              </div>
              <FavoriteButton track={track} size="sm" />
              <DownloadButton track={track} size="sm" className="-ml-2 max-lg:hidden" />
            </>
          ) : (
            <p className="truncate pl-1 text-sm text-fg-3">{peer ? t.remote.nothingOn(peer.name) : t.player.nothingPlaying}</p>
          )}
        </div>

        <div className="flex w-[min(44vw,560px)] flex-col items-center gap-1">
          <Transport />
          <Scrubber className="w-full" />
        </div>

        <div className="flex items-center justify-end gap-1">
          <SpeedChip />
          <DevicesButton />
          <ModeSwitch className="max-2xl:hidden" />
          <IconButton
            label={t.player.queue}
            size="sm"
            active={panelOpen && panelTab === "queue"}
            onClick={() => togglePanel("queue")}
          >
            <QueueIcon size={18} />
          </IconButton>
          <IconButton
            label={t.player.nowPlayingPanel}
            size="sm"
            active={panelOpen && panelTab === "playing"}
            onClick={() => togglePanel("playing")}
          >
            <SidebarSimpleIcon size={18} mirrored />
          </IconButton>
          <Volume className="max-lg:hidden" />
          <IconButton label={t.player.shortcuts} size="sm" onClick={() => setShortcutsOpen(true)} className="max-xl:hidden">
            <KeyboardIcon size={18} />
          </IconButton>
        </div>
      </div>
    </div>
  );
}
