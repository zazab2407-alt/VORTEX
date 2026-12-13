import { useEffect, useState, type CSSProperties, type ImgHTMLAttributes } from 'react';
import { mediaUrl } from '../utils/media';

type Props = ImgHTMLAttributes<HTMLImageElement> & {
  /** Shown if `src` is missing or fails to load (for products: the product's placeholder, see utils/productFallback.ts). */
  fallbackSrc?: string;
};

/**
 * A product placeholder is a branded card drawn for the product (client/public/images/products/placeholders/<slug>.webp).
 * It is not a photograph, so it is always shown WHOLE (object-fit: contain) and its letterbox matches its dark artwork.
 * Cropping it (object-cover) would cut off the wordmark or product drawing when the box has a different shape.
 * Real photos keep the caller's object-cover: this rule is per image type, not global.
 */
export const isPlaceholderSrc = (src: string | undefined): boolean => !!src && src.includes('/images/products/placeholders/');
const PLACEHOLDER_STYLE: CSSProperties = { objectFit: 'contain', backgroundColor: '#0A0A0A' };

/**
 * A real product photo that is much WIDER than its box (a 1376x768 landscape photo in a portrait 4:5 slot) would be cut down to its
 * middle third by object-cover, which looks like a zoomed-in fragment. Such a photo is shown whole instead (object-contain on the
 * neutral studio grey these photos are shot on). Photos that already fit the box keep the caller's object-cover, and wide boxes
 * (hero banners) are never changed. Decided when the file has loaded, from its real size and the size of the box it is drawn in.
 */
export const isProductPhotoSrc = (src: string | undefined): boolean => !!src && !isPlaceholderSrc(src) && /\/(?:images\/products|uploads)\//.test(src);
export const WIDE_PHOTO_RATIO = 1.15;
export const shouldShowWhole = (naturalWidth: number, naturalHeight: number, boxWidth: number, boxHeight: number): boolean =>
  naturalWidth > 0 && naturalHeight > 0 && boxWidth > 0 && boxHeight > 0 && naturalWidth / naturalHeight > WIDE_PHOTO_RATIO && boxWidth / boxHeight <= 1.05;
const WHOLE_PHOTO_BACKGROUND = '#D4D4D4';

/**
 * The letterbox above and below a photo shown whole should look like the photo's own studio backdrop, not a flat grey with a visible
 * seam. The photo's own top two pixel rows give the colour of the top half of the box and its bottom two rows the bottom half
 * (the photo covers the middle, so the join is never seen). Falls back to the flat grey if the canvas cannot be read.
 */
export function wholePhotoBackground(img: HTMLImageElement): string {
  try {
    if (typeof document === 'undefined') return WHOLE_PHOTO_BACKGROUND;
    const canvas = document.createElement('canvas');
    canvas.width = 16;
    canvas.height = 2;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return WHOLE_PHOTO_BACKGROUND;
    // Canvas row 0 = the photo's own top two pixel rows, row 1 = its bottom two (not a blurred average of the whole photo).
    const { naturalWidth: w, naturalHeight: h } = img;
    ctx.drawImage(img, 0, 0, w, 2, 0, 0, 16, 1);
    ctx.drawImage(img, 0, h - 2, w, 2, 0, 1, 16, 1);
    const row = (y: number) => {
      const px = ctx.getImageData(0, y, 16, 1).data;
      let r = 0, g = 0, b = 0;
      for (let i = 0; i < 16; i++) { r += px[i * 4]; g += px[i * 4 + 1]; b += px[i * 4 + 2]; }
      return `rgb(${Math.round(r / 16)}, ${Math.round(g / 16)}, ${Math.round(b / 16)})`;
    };
    return `linear-gradient(to bottom, ${row(0)} 50%, ${row(1)} 50%)`;
  } catch {
    return WHOLE_PHOTO_BACKGROUND;
  }
}

/**
 * Image with layered fallbacks so a dead URL never breaks the layout:
 * the photo, then `fallbackSrc` if given, then a plain branded block.
 */
export default function Img({ src, alt = '', className = '', fallbackSrc, style, onLoad, ...rest }: Props) {
  const [failures, setFailures] = useState(0);
  useEffect(() => setFailures(0), [src, fallbackSrc]);
  const primary = mediaUrl(src);
  const fallback = mediaUrl(fallbackSrc);
  const sources = [primary, fallback].filter((s, i, all): s is string => !!s && all.indexOf(s) === i);
  const current = sources[failures];
  if (!current) {
    // The wordmark scales with the box it sits in (container query units), so it is never cut off in a small thumbnail.
    return (
      <div role="img" aria-label={alt} style={{ containerType: 'inline-size' }} className={`flex items-center justify-center overflow-hidden bg-gradient-to-br from-neutral-800 to-neutral-950 ${className}`}>
        <span className="font-display font-bold text-white/25" style={{ fontSize: 'min(1.5rem, 14cqw)', letterSpacing: '0.2em', whiteSpace: 'nowrap', lineHeight: 1 }}>VORTEX</span>
      </div>
    );
  }
  const placeholder = isPlaceholderSrc(current);
  return (
    <img
      key={current}
      src={current}
      alt={alt}
      loading="lazy"
      data-fallback={current !== primary ? 'true' : undefined}
      onError={() => {
        // A saved upload that will not load is a real defect (deleted file, wrong path, no route): say which one, then fall back.
        if (/^\/uploads\//.test(current) || /\/uploads\//.test(current)) console.error(`[image] failed to load uploaded photo: ${current}`);
        setFailures((n) => n + 1);
      }}
      onLoad={(e) => {
        const img = e.currentTarget;
        if (isProductPhotoSrc(current) && shouldShowWhole(img.naturalWidth, img.naturalHeight, img.clientWidth, img.clientHeight)) {
          img.style.objectFit = 'contain';
          img.style.background = wholePhotoBackground(img);
          img.dataset.whole = 'true';
        }
        onLoad?.(e);
      }}
      className={className}
      {...rest}
      style={placeholder || style ? { ...(placeholder ? PLACEHOLDER_STYLE : {}), ...style } : undefined}
    />
  );
}
