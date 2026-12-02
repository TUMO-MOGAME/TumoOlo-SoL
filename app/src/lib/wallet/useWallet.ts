"use client";

import { useEffect, useSyncExternalStore } from "react";
import { getServerSnapshot, getSnapshot, startWallets, subscribe, type WalletState } from "./store.ts";

/** The app's wallet session (see store.ts). Starts wallet discovery on first use. */
export function useWallet(): WalletState {
  useEffect(() => startWallets(), []);
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
