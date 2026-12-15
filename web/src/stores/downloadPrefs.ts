import { create } from "zustand";

/** Whether the phone downloads on mobile data (on by default). Kept on this device only. */
interface DownloadPrefs {
  mobileData: boolean;
  setMobileData: (on: boolean) => void;
}

const KEY = "musike:download-mobile-data";
const read = () => {
  try {
    return localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
};

export const useDownloadPrefs = create<DownloadPrefs>((set) => ({
  mobileData: read(),
  setMobileData: (mobileData) => {
    try {
      localStorage.setItem(KEY, mobileData ? "on" : "off");
    } catch {
      /* kept for this session */
    }
    set({ mobileData });
  },
}));

type Connection = EventTarget & { type?: string };
const connection = () => (navigator as Navigator & { connection?: Connection }).connection;

/** True when the phone says it's on mobile data (Android's web view reports the connection type). */
export const onMobileData = () => connection()?.type === "cellular";

/** Calls `fn` when the connection type changes (Wi-Fi to mobile data and back) or the setting does. */
export function onDownloadConditions(fn: () => void) {
  connection()?.addEventListener?.("change", fn);
  addEventListener("online", fn);
  useDownloadPrefs.subscribe((s, prev) => s.mobileData !== prev.mobileData && fn());
}
