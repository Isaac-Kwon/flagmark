import { signal } from "@preact/signals";

export type OfflineState = "unsupported" | "preparing" | "ready" | "error";
export interface OfflineStatus {
  state: OfflineState;
  /** 0..100, meaningful while state === "preparing". */
  percent: number;
}

export const offlineStatus = signal<OfflineStatus>({ state: "unsupported", percent: 0 });
