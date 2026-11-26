/** @type {import('next').NextConfig} */
const isDev = process.env.NODE_ENV !== 'production';
const api = process.env.API_ORIGIN ?? 'http://localhost:4000';

const config = {
  // Static export: deployed to S3 + CloudFront; /api and /ws are routed to the backend.
  ...(isDev ? {} : { output: 'export' }),
  trailingSlash: true,
  images: { unoptimized: true },
  reactStrictMode: true,
  transpilePackages: ['@stocksprout/shared'],
  poweredByHeader: false,
  ...(isDev
    ? { async rewrites() { return [{ source: '/api/:path*', destination: `${api}/api/:path*` }]; } }
    : {}),
};
export default config;
