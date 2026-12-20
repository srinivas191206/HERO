import type { NextConfig } from "next";
import os from "os";

const getLocalIPs = () => {
  const ips = ["localhost"];
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    const networkInterface = interfaces[name];
    if (networkInterface) {
      for (const net of networkInterface) {
        if (net.family === "IPv4" && !net.internal) {
          ips.push(net.address);
        }
      }
    }
  }
  return ips;
};

// Security headers applied to all routes for the Next.js dev server.
// Note: for the static export (output: 'export'), headers are served by
// the Capacitor/Electron shell or a reverse-proxy; they are defined here
// so a next dev or next start serving layer also sends them.
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    // Allow camera/microphone/geolocation for the police field app features
    value: "camera=self, microphone=self, geolocation=self",
  },
];

const nextConfig: NextConfig = {
  // Enable static export only for production builds so dynamic routes (e.g. /city/incidents/[id]) work in `next dev`.
  ...(process.env.NODE_ENV === 'production' ? { output: 'export' } : {}),
  images: {
    unoptimized: true,
  },
  allowedDevOrigins: getLocalIPs(),
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: securityHeaders,
      },
    ];
  },
};

export default nextConfig;

