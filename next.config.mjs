/** @type {import('next').NextConfig} */
export default {
  output: "standalone",
  experimental: { serverActions: { bodySizeLimit: "25mb" } }, // county lists and exports can be large
};
