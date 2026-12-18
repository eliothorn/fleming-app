/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Vendor logos are loaded from external hosts as plain <img>.
  //
  // Rental photos are the exception. The office uploads them at up to 5 MB each
  // and a listing can have 38, so they go through /_next/image to be shrunk to
  // phone size. Only Buildium's public listing photos are allowed through, and
  // only at these widths. Their ids never change, so a copy is kept for a month.
  images: {
    remotePatterns: [
      { protocol: "https", hostname: "fleming-realty.managebuilding.com", pathname: "/Resident/api/public/units/**" },
    ],
    deviceSizes: [828],
    imageSizes: [],
    minimumCacheTTL: 2678400,
  },
};

export default nextConfig;
