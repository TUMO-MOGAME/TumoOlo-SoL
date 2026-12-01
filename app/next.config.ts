import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

/**
 * Hosts the browser may talk to. Devnet only: never add a mainnet RPC here.
 * - Solana devnet RPC (public + OrbitFlare), HTTPS for requests and WSS for confirmations.
 * - pm-AMM devnet faucet (test money).
 * - ElevenLabs voice agent: API + websocket, and its LiveKit WebRTC signalling host (default origins taken from
 *   @elevenlabs/client 1.38.0; EU/India data-residency hosts are not needed). Media itself flows over WebRTC/UDP,
 *   which CSP does not govern.
 * - Vercel Web Analytics is same-origin (/_vercel/insights); va.vercel-scripts.com only serves its debug script.
 */
export const CONNECT_HOSTS = [
  "https://api.devnet.solana.com",
  "wss://api.devnet.solana.com",
  "https://devnet.rpc.orbitflare.com",
  "wss://devnet.rpc.orbitflare.com",
  "https://pm-amm-devnet.vercel.app",
  "https://api.elevenlabs.io",
  "wss://api.elevenlabs.io",
  "https://livekit.rtc.elevenlabs.io",
  "wss://livekit.rtc.elevenlabs.io",
  "https://va.vercel-scripts.com",
] as const;

/**
 * Static CSP, not a nonce CSP. Why: the Next 16 CSP guide says nonces require every page to be dynamically
 * rendered (no static generation, no CDN caching). Our 8 locales are statically generated for speed (launch
 * standard: Lighthouse >= 90), so we ship a static header instead. Next's App Router injects inline bootstrap
 * scripts and styles, so script-src/style-src need 'unsafe-inline'; everything else is locked down and there is no
 * 'unsafe-eval' in production (React only needs it in dev). Revisit with experimental SRI if it becomes stable.
 * `blob:` in script-src/worker-src is for the ElevenLabs client's audio worklets, which it loads from blob URLs.
 * No upgrade-insecure-requests: it breaks `next start` on http://localhost; HSTS and Vercel's HTTPS redirect cover it.
 */
export function contentSecurityPolicy({ dev }: { dev: boolean }): string {
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    "script-src": ["'self'", "'unsafe-inline'", "blob:", "https://va.vercel-scripts.com", ...(dev ? ["'unsafe-eval'"] : [])],
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "data:", "blob:"],
    "font-src": ["'self'"],
    "connect-src": ["'self'", ...CONNECT_HOSTS, ...(dev ? ["ws://localhost:*", "ws://127.0.0.1:*"] : [])],
    "media-src": ["'self'", "blob:", "data:"],
    "worker-src": ["'self'", "blob:"],
    "manifest-src": ["'self'"],
    "frame-src": ["'self'"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    "frame-ancestors": ["'none'"],
  };
  return Object.entries(directives)
    .map(([k, v]) => `${k} ${v.join(" ")}`)
    .join("; ");
}

export function securityHeaders({ dev }: { dev: boolean }) {
  return [
    { key: "Content-Security-Policy", value: contentSecurityPolicy({ dev }) },
    { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    // geolocation for "Near me", microphone for the voice agent; nothing else.
    {
      key: "Permissions-Policy",
      value: "camera=(), microphone=(self), geolocation=(self), payment=(), usb=(), browsing-topics=()",
    },
    { key: "X-Frame-Options", value: "DENY" }, // older browsers; frame-ancestors covers modern ones
    // Allow popups (some wallets open one) while isolating our window from cross-origin openers.
    { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
  ];
}

const nextConfig: NextConfig = {
  poweredByHeader: false,
  turbopack: {
    rules: {
      "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" },
    },
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders({ dev: process.env.NODE_ENV === "development" }) }];
  },
};

export default withNextIntl(nextConfig);
