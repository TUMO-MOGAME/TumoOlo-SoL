"use client";

// "Near me": reads the browser's location once, picks the nearest listed city right here in the browser, and puts
// only that city's id in the URL. The coordinates are never sent anywhere and never stored.

import { useState } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/i18n/navigation";
import { nearestCity } from "@/lib/geo";

export type CityPoint = { id: string; name: string; lat: number; lon: number };
type Status = "idle" | "locating" | "denied" | "unavailable" | "found";

export function NearMeButton({ cities, noteId }: { cities: CityPoint[]; noteId?: string }) {
  const t = useTranslations("city");
  const router = useRouter();
  const [status, setStatus] = useState<Status>("idle");
  const [found, setFound] = useState("");

  function locate() {
    if (!("geolocation" in navigator)) {
      setStatus("unavailable");
      return;
    }
    setStatus("locating");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const city = nearestCity(cities, pos.coords.latitude, pos.coords.longitude);
        setFound(city.name);
        setStatus("found");
        router.push({ pathname: "/", query: { city: city.id } });
      },
      (err) => setStatus(err.code === err.PERMISSION_DENIED ? "denied" : "unavailable"),
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 10 * 60_000 },
    );
  }

  const message =
    status === "locating" ? t("locating") : status === "denied" ? t("denied") : status === "unavailable" ? t("unavailable") : status === "found" ? t("found", { city: found }) : "";

  return (
    <>
      <button
        type="button"
        onClick={locate}
        aria-describedby={noteId}
        aria-busy={status === "locating"}
        title={t("nearMeLabel")}
        className="min-h-12 rounded-pill bg-pill px-4 py-3 text-label backdrop-blur"
      >
        <span aria-hidden="true">◎ </span>
        {t("nearMe")}
      </button>
      <p role="status" className="order-last w-full text-label text-muted empty:hidden">
        {message}
      </p>
    </>
  );
}
