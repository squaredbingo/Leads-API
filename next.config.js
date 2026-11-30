/** @type {import('next').NextConfig} */
const nextConfig = {
  // Avoid 308 trailing-slash redirects that can break POST/PATCH clients
  skipTrailingSlashRedirect: true,
};

export default nextConfig;
