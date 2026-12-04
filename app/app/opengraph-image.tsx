import { ImageResponse } from 'next/og';
import { CALMER_BRAND } from '@/lib/calmer-public';
import { calmerShareImage } from '@/lib/seo-config';

export const alt = calmerShareImage.alt;
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default function Image() {
  return new ImageResponse(
    (
      <div style={{
        width: '100%', height: '100%', display: 'flex', flexDirection: 'column',
        alignItems: 'flex-start', background: '#f5f0e4', color: '#17382d',
        border: '24px solid #215641', padding: '53px 67px', fontFamily: 'sans-serif',
      }}>
        <div style={{ fontSize: 30, letterSpacing: 2, fontWeight: 700 }}>{CALMER_BRAND.name}</div>
        <div style={{ fontSize: 79, fontWeight: 800, marginTop: 36, letterSpacing: -2 }}>{CALMER_BRAND.serviceName}</div>
        <div style={{ fontSize: 37, marginTop: 17, maxWidth: 970 }}>{CALMER_BRAND.tagline}</div>
        <div style={{ display: 'flex', height: 6, width: 122, marginTop: 45, background: '#b48a43' }} />
        <div style={{ fontSize: 29, marginTop: 23, fontWeight: 700 }}>{CALMER_BRAND.area}</div>
        <div style={{ fontSize: 24, marginTop: 19 }}>Home tasks · Tech help · Personal projects</div>
      </div>
    ),
    size,
  );
}
