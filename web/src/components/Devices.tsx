import { CheckIcon, DesktopIcon, DeviceMobileIcon, DevicesIcon, GlobeIcon, SpeakerHighIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { useT } from "../i18n";
import type { RemotePeer } from "../lib/apiTypes";
import { cn } from "../lib/format";
import { selectCurrent, usePlayer } from "../player/player";
import { useActivePeer, useRemote } from "../stores/remote";
import { IconButton } from "./IconButton";
import { Modal } from "./Modal";

const DeviceIcon = ({ kind, size = 20 }: { kind: RemotePeer["kind"]; size?: number }) =>
  kind === "android" ? <DeviceMobileIcon size={size} /> : kind === "web" ? <GlobeIcon size={size} /> : <DesktopIcon size={size} />;

/** The list of devices to play on: this one and the linked ones that are open. Picking one moves playback there. */
function DeviceList({ onPicked }: { onPicked: () => void }) {
  const t = useT();
  const snap = useRemote((s) => s.snap);
  const target = useRemote((s) => s.target);
  const pending = useRemote((s) => s.pending);
  const switchTo = useRemote((s) => s.switchTo);
  const local = usePlayer(selectCurrent);
  const localStatus = usePlayer((s) => s.status);
  if (!snap?.self) return null;

  const row = (id: string | null, name: string, kind: RemotePeer["kind"], detail: string, playing: boolean) => {
    const active = target === id;
    return (
      <li key={id ?? "self"}>
        <button
          type="button"
          onClick={() => {
            switchTo(id);
            onPicked();
          }}
          aria-current={active ? "true" : undefined}
          className={cn("flex w-full items-center gap-3 rounded-[14px] px-3 py-3 text-left transition-colors hover:bg-surface-3", active && "bg-surface-2")}
        >
          <span className={cn("grid size-10 shrink-0 place-items-center rounded-full", active ? "bg-accent text-accent-ink" : "bg-surface-3 text-fg-2")}>
            <DeviceIcon kind={kind} />
          </span>
          <span className="min-w-0 flex-1">
            <span className={cn("block truncate text-sm font-medium", active && "text-accent-text")}>{name}</span>
            <span className="flex items-center gap-1 truncate text-xs text-fg-2">
              {playing && <SpeakerHighIcon size={12} weight="fill" className="shrink-0 text-accent-text" />}
              <span className="truncate">{detail}</span>
            </span>
          </span>
          {active && <CheckIcon size={20} weight="bold" className="shrink-0 text-accent-text" />}
        </button>
      </li>
    );
  };

  const localPlaying = localStatus === "playing" || localStatus === "loading";
  return (
    <ul className="-mx-1 flex flex-col gap-1">
      {row(null, `${t.remote.thisDeviceShort} · ${snap.self.name}`, snap.self.kind, local ? `${local.title} · ${local.artist}` : t.remote.idle, localPlaying)}
      {snap.peers.map((p) => {
        const status = pending[p.id] ?? p.state?.status;
        const where = p.via === "lan" ? t.remote.viaWifi : t.remote.viaInternet;
        return row(p.id, p.name, p.kind, `${p.state ? `${p.state.track.title} · ${p.state.track.artist}` : t.remote.idle} · ${where}`, status === "playing" && !!p.state);
      })}
    </ul>
  );
}

/** The devices button (Spotify's "Connect to a device"), shown when another linked device is open. */
export function DevicesButton({ size = "sm", className }: { size?: "sm" | "md" | "lg"; className?: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const peers = useRemote((s) => (s.snap?.enabled ? s.snap.peers.length : 0));
  const active = useActivePeer();
  if (!peers && !active) return null;
  return (
    <>
      <IconButton label={t.remote.pickDevice} size={size} active={!!active} onClick={() => setOpen(true)} className={className}>
        <DevicesIcon size={size === "lg" ? 24 : 19} />
      </IconButton>
      <Modal open={open} onClose={() => setOpen(false)} title={t.remote.playOn}>
        <DeviceList onPicked={() => setOpen(false)} />
      </Modal>
    </>
  );
}

/** "Playing on PC": under the song when another device is the active one (instead of the artist on phones). */
export function ActiveDeviceLine({ peer, playing, className }: { peer: RemotePeer; playing: boolean; className?: string }) {
  const t = useT();
  return (
    <span className={cn("flex items-center gap-1.5 truncate text-accent-text", className)}>
      <SpeakerHighIcon size={13} weight="fill" className="shrink-0" />
      <span className="truncate">{playing ? t.remote.playingOn(peer.name) : t.remote.pausedOn(peer.name)}</span>
    </span>
  );
}
