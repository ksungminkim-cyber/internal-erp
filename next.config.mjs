/** @type {import('next').NextConfig} */
const nextConfig = {
  experimental: {
    optimizePackageImports: ['lucide-react', 'recharts'],
  },
  // 모듈 변환 최소화 + 압축
  compress: true,
  // SSR 응답에 캐시 힌트
  poweredByHeader: false,
  // 이미지 최적화
  images: {
    formats: ['image/avif', 'image/webp'],
  },
  // 녹턴 공개 랜딩 페이지(광고 도착지) — public/nocturne 의 정적 파일. ERP 레이아웃을 타지 않는다
  async rewrites() {
    return [
      { source: '/nocturne', destination: '/nocturne/index.html' },
      { source: '/nocturne/en', destination: '/nocturne/en/index.html' },
    ];
  },
};

export default nextConfig;
