import { useEffect, useState } from "react";
import { create } from "zustand";
import { getT } from "../i18n";
import { api } from "../lib/api";
import type { ConnectSnapshot, RemoteAction, RemotePeer, RemoteSongs, RemoteState } from "../lib/apiTypes";
import type { Track } from "../lib/types";
import { systemMedia } from "../lib/api";
import { locally, selectCurrent, setPlaybackRouter, showSystemMediaElsewhere, usePlayer } from "../player/player";
import { toast } from "./ui";

/**
 * Playing across devices, like Spotify Connect: one device is the active one. When another device plays, this one's
 * player shows that device's song and controls it (play, pause, skip, seek, and a tap on a song plays it there),
 * until playback is moved with the device picker. Underneath: a long poll on the backend (server/src/connect.ts),
 * commands from the others done here, and this device's state sent when it changes.
 */

interface RemoteStore {
  snap: ConnectSnapshot | null;
  /** Commands sent from here, shown right away (the device confirms with its new state). */
  pending: Record<string, RemoteState["status"]>;
  /** The active device when it isn't this one: a peer's id. */
  target: string | null;
  command: (peer: RemotePeer, action: RemoteAction, position?: number, songs?: RemoteSongs) => Promise<boolean>;
  /** Moves playback to a device (null: this one): the song, where it is, and what comes next. */
  switchTo: (id: string | null) => void;
}

/** Where a remote song is now, worked out from when its state arrived. */
export function positionOf(state: NonNullable<RemotePeer["state"]>, now = Date.now()): number {
  const p = state.status === "playing" ? state.position + (now - state.receivedAt) / 1000 : state.position;
  return state.duration ? Math.min(p, state.duration) : p;
}

const peerById = (id: string | null) => (id ? (useRemote.getState().snap?.peers.find((p) => p.id === id) ?? null) : null);
const localPlaying = () => {
  const s = usePlayer.getState().status;
  return s === "playing" || s === "loading";
};

export const useRemote = create<RemoteStore>((set, get) => ({
  snap: null,
  pending: {},
  target: null,

  command: async (peer, action, position, songs) => {
    if (action === "play" || action === "pause") set((s) => ({ pending: { ...s.pending, [peer.id]: action === "play" ? "playing" : "paused" } }));
    if (action === "load") set((s) => ({ pending: { ...s.pending, [peer.id]: songs?.play === false ? "paused" : "playing" } }));
    const answered = await api.connectCommand(peer.id, action, position, songs).catch(() => false);
    set((s) => {
      const { [peer.id]: _done, ...pending } = s.pending;
      return { pending };
    });
    if (!answered) toast(getT().remote.notAnswering(peer.name), "error");
    return answered;
  },

  switchTo: (id) => {
    const from = peerById(get().target);
    if (id === get().target && (id !== null || !from)) return;

    // What plays now, wherever it is.
    let songs: Track[] = [];
    let position = 0;
    let wasPlaying = false;
    if (from?.state) {
      songs = [from.state.track, ...(from.state.next ?? [])];
      position = positionOf(from.state);
      wasPlaying = (get().pending[from.id] ?? from.state.status) === "playing";
    } else if (!from) {
      const p = usePlayer.getState();
      const current = selectCurrent(p);
      if (current) {
        songs = p.queue.slice(p.index, p.index + 200);
        position = p.position;
        wasPlaying = localPlaying();
      }
    }

    if (id === null) {
      set({ target: null });
      if (songs.length) {
        locally(() => {
          usePlayer.getState().playList(songs, 0);
          if (position > 1) usePlayer.getState().seek(position);
        });
      }
      if (from && wasPlaying) void get().command(from, "pause");
      return;
    }

    const to = peerById(id);
    if (!to) return;
    set({ target: id });
    if (songs.length) void get().command(to, "load", position, { tracks: songs, index: 0, play: wasPlaying || !from });
    if (from && from.id !== id && wasPlaying) void get().command(from, "pause");
    if (!from && localPlaying()) locally(() => usePlayer.getState().toggle());
  },
}));

// ---- What the player shows ----

export interface ActiveView {
  /** The device that's playing when it isn't this one. */
  peer: RemotePeer | null;
  track: Track | null;
  status: "idle" | "loading" | "playing" | "paused" | "error";
  position: number;
  duration: number;
}

/** Re-renders every second while `on`, for a remote song's moving position. */
function useTick(on: boolean) {
  const [, setN] = useState(0);
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => setN((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [on]);
}

/** The active device's peer, when it's another one. */
export function useActivePeer(): RemotePeer | null {
  return useRemote((s) => (s.target && s.snap?.enabled ? (s.snap.peers.find((p) => p.id === s.target) ?? null) : null));
}

/** What the player shows: this device's playback, or the active device's when it's another one. */
export function useActiveView(): ActiveView {
  const peer = useActivePeer();
  const pending = useRemote((s) => (peer ? s.pending[peer.id] : undefined));
  const local = usePlayer((s) => s.queue[s.index] ?? null);
  const status = usePlayer((s) => s.status);
  const position = usePlayer((s) => s.position);
  const duration = usePlayer((s) => s.duration);
  const remoteStatus = peer?.state ? (pending ?? peer.state.status) : null;
  useTick(remoteStatus === "playing");
  if (!peer) return { peer: null, track: local, status, position, duration };
  if (!peer.state) return { peer, track: null, status: "idle", position: 0, duration: 0 };
  return {
    peer,
    track: peer.state.track,
    status: remoteStatus === "playing" ? "playing" : "paused",
    position: positionOf(peer.state),
    duration: peer.state.duration || peer.state.track.duration,
  };
}

// ---- Routing this device's player to the active one ----

setPlaybackRouter({
  toggle() {
    const peer = peerById(useRemote.getState().target);
    if (!peer) return false;
    if (peer.state) {
      const playing = (useRemote.getState().pending[peer.id] ?? peer.state.status) === "playing";
      void useRemote.getState().command(peer, playing ? "pause" : "play");
    }
    return true;
  },
  setPlaying(on) {
    const peer = peerById(useRemote.getState().target);
    if (peer?.state) void useRemote.getState().command(peer, on ? "play" : "pause");
    return !!peer;
  },
  next() {
    const peer = peerById(useRemote.getState().target);
    if (peer) void useRemote.getState().command(peer, "next");
    return !!peer;
  },
  prev() {
    const peer = peerById(useRemote.getState().target);
    if (peer) void useRemote.getState().command(peer, "previous");
    return !!peer;
  },
  seek(seconds) {
    const peer = peerById(useRemote.getState().target);
    if (peer) void useRemote.getState().command(peer, "seek", Math.max(0, seconds));
    return !!peer;
  },
  playList(tracks, start) {
    const peer = peerById(useRemote.getState().target);
    if (peer) void useRemote.getState().command(peer, "load", 0, { tracks, index: start, play: true });
    return !!peer;
  },
  enqueue(track, asNext) {
    const peer = peerById(useRemote.getState().target);
    if (!peer) return false;
    void useRemote
      .getState()
      .command(peer, "enqueue", undefined, { tracks: [track], asNext })
      .then((ok) => ok && toast(asNext ? getT().remote.playsNextOn(track.title, peer.name) : getT().remote.queuedOn(track.title, peer.name)));
    return true;
  },
});

// ---- Listening ----

let since = -1;
let handled = 0;

function apply(cmd: ConnectSnapshot["commands"][number]) {
  // Commands from another device are for this device's own player.
  locally(() => {
    const p = usePlayer.getState();
    const playing = p.status === "playing" || p.status === "loading";
    if (cmd.action === "play" && !playing) p.toggle();
    else if (cmd.action === "pause" && playing) p.toggle();
    else if (cmd.action === "next") p.next();
    else if (cmd.action === "previous") p.prev();
    else if (cmd.action === "seek" && typeof cmd.position === "number") p.seek(cmd.position);
    else if (cmd.action === "load" && cmd.tracks?.length) {
      p.playList(cmd.tracks, Math.min(cmd.index ?? 0, cmd.tracks.length - 1));
      if (typeof cmd.position === "number" && cmd.position > 1) usePlayer.getState().seek(cmd.position);
      if (cmd.play === false) setTimeout(() => locally(() => usePlayer.getState().status === "playing" && usePlayer.getState().toggle()), 300);
    } else if (cmd.action === "enqueue" && cmd.tracks?.length) {
      // Next: in reverse, so they end up in order right after the current song.
      if (cmd.asNext) for (const t of [...cmd.tracks].reverse()) usePlayer.getState().playNext(t);
      else for (const t of cmd.tracks) usePlayer.getState().addToQueue(t);
    }
  });
  // This device is the active one again: it was told what to play.
  if (cmd.action === "load") useRemote.setState({ target: null });
  // The new state is the answer. When nothing changed (already paused), send it anyway, so the other device knows
  // this one heard: once the player has settled, and only if no state went out meanwhile.
  const before = sent;
  setTimeout(() => sent === before && report(true), 800);
}

/**
 * Follows the active device: one that starts playing while this one doesn't becomes it; one that goes away (or
 * the link) hands it back to this device.
 */
function follow(prev: ConnectSnapshot | null, snap: ConnectSnapshot) {
  const { target } = useRemote.getState();
  if (target && (!snap.enabled || !snap.peers.some((p) => p.id === target))) {
    useRemote.setState({ target: null });
    return;
  }
  if (localPlaying()) return;
  // Just opened: the device that plays, or, when nothing is loaded here, the one with a song paused most lately.
  if (!prev && !target) {
    const withSong = snap.peers.filter((p) => p.state).sort((a, b) => b.state!.receivedAt - a.state!.receivedAt);
    const pick = withSong.find((p) => p.state!.status === "playing") ?? (selectCurrent(usePlayer.getState()) ? null : withSong[0]);
    if (pick) useRemote.setState({ target: pick.id });
    return;
  }
  const wasPlaying = (id: string, track?: string) =>
    prev?.peers.some((p) => p.id === id && p.state?.status === "playing" && p.state.track.id === track) ?? false;
  const started = snap.peers.find((p) => p.state?.status === "playing" && !wasPlaying(p.id, p.state.track.id));
  if (started && started.id !== target) useRemote.setState({ target: started.id });
}

async function listen() {
  for (;;) {
    try {
      const snap = await api.connectWait(since);
      // The first answer only says where things stand: commands from before this app opened aren't for now.
      if (since < 0) handled = Math.max(handled, ...snap.commands.map((c) => c.seq), 0);
      since = snap.seq;
      const prev = useRemote.getState().snap;
      useRemote.setState({ snap });
      follow(prev, snap);
      for (const cmd of snap.commands) {
        if (cmd.seq <= handled) continue;
        handled = cmd.seq;
        apply(cmd);
      }
    } catch {
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
}

// ---- Telling the others ----

let last: { id: string; status: RemoteState["status"]; position: number; at: number; next: string } | null = null;
let sent = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

/** Sends this device's state if it changed in a way the others would see (song, play/pause, a jump, what's next). */
function report(force = false) {
  if (!useRemote.getState().snap?.enabled) return;
  const s = usePlayer.getState();
  const track = s.queue[s.index];
  if (!track || s.status === "idle") {
    if (last || force) {
      sent++;
      void api.connectState(null).catch(() => {});
    }
    last = null;
    return;
  }
  // A song that is loading is about to play.
  const status: RemoteState["status"] = s.status === "playing" || s.status === "loading" ? "playing" : "paused";
  const upcoming = s.queue.slice(s.index + 1, s.index + 6);
  const nextIds = upcoming.map((t) => t.id).join(",");
  const now = Date.now();
  const expected = last ? last.position + (last.status === "playing" ? (now - last.at) / 1000 : 0) : 0;
  const same = last && last.id === track.id && last.status === status && last.next === nextIds && Math.abs(s.position - expected) < 4;
  if (same && !force) return;
  last = { id: track.id, status, position: s.position, at: now, next: nextIds };
  sent++;
  void api.connectState({ track, status, position: s.position, duration: s.duration || track.duration, next: upcoming }).catch(() => {});
}

usePlayer.subscribe((now, before) => {
  // Starting here makes this the active device and pauses the others: one device plays at a time.
  const wasPlaying = before.status === "playing" || before.status === "loading";
  if (now.status === "playing" && !wasPlaying) {
    useRemote.setState({ target: null });
    for (const peer of useRemote.getState().snap?.peers ?? []) {
      if (peer.state?.status === "playing") void useRemote.getState().command(peer, "pause");
    }
  }
  clearTimeout(timer);
  timer = setTimeout(() => report(), 400);
});

// When the link comes on (or the app opens linked), the others learn what plays here.
useRemote.subscribe((now, before) => {
  if (now.snap?.enabled && !before.snap?.enabled) report(true);
});

// ---- The phone's notification and lock screen ----

/** What the system's media controls should show for the active device, or null when this device's own player. */
export function remoteMediaView(peer: RemotePeer | null, pending: "playing" | "paused" | undefined, now = Date.now()) {
  if (!peer?.state) return null;
  const s = peer.state;
  const status = pending ?? s.status;
  const t = getT();
  return {
    key: `${peer.id}:${s.track.id}`,
    track: {
      title: s.track.title,
      artist: s.track.artist,
      album: s.track.album ?? "",
      artwork: s.track.art || s.track.thumb,
      device: status === "playing" ? t.remote.playingOn(peer.name) : t.remote.pausedOn(peer.name),
    },
    state: { playing: status === "playing", position: positionOf(s, now), duration: s.duration || s.track.duration },
  };
}

let mediaShown = "";
function syncSystemMedia() {
  if (!systemMedia) return;
  const { target, pending } = useRemote.getState();
  const view = remoteMediaView(peerById(target), target ? pending[target] : undefined);
  if (!view) {
    if (mediaShown) {
      mediaShown = "";
      showSystemMediaElsewhere(false);
    }
    return;
  }
  showSystemMediaElsewhere(true);
  // A new song, or the line under it changing (playing / paused): the whole entry again.
  const key = `${view.key}:${view.track.device}`;
  if (key !== mediaShown) {
    mediaShown = key;
    systemMedia.setTrack(view.track);
  }
  systemMedia.setState(view.state);
}
if (systemMedia) useRemote.subscribe(syncSystemMedia);

void listen();
