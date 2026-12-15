import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["pdfkit", "ffmpeg-static"],
  outputFileTracingIncludes: {
    "/api/stt": ["./node_modules/ffmpeg-static/ffmpeg"],
    "/api/records/*/pdf": ["./assets/fonts/NotoSansKR-Regular.otf", "./assets/fonts/OFL.txt"],
  },
};

export default nextConfig;
