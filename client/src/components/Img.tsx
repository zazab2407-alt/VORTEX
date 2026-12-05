import { useEffect, useState, type ImgHTMLAttributes } from 'react';
import { mediaUrl } from '../utils/media';

type Props = ImgHTMLAttributes<HTMLImageElement> & {
  /** Shown if `src` is missing or fails to load (for products: the product's own fallback, see utils/productFallback.ts). */
  fallbackSrc?: string;
};

/**
 * Image with layered fallbacks so a dead URL never breaks the layout:
 * the photo, then `fallbackSrc` if given, then a plain branded block.
 */
export default function Img({ src, alt = '', className = '', fallbackSrc, ...rest }: Props) {
  const [failures, setFailures] = useState(0);
  useEffect(() => setFailures(0), [src, fallbackSrc]);
  const primary = mediaUrl(src);
  const fallback = mediaUrl(fallbackSrc);
  const sources = [primary, fallback].filter((s, i, all): s is string => !!s && all.indexOf(s) === i);
  const current = sources[failures];
  if (!current) {
    return (
      <div role="img" aria-label={alt} className={`flex items-center justify-center bg-gradient-to-br from-neutral-800 to-neutral-950 ${className}`}>
        <span className="font-display text-2xl font-bold tracking-[0.3em] text-white/25">VORTEX</span>
      </div>
    );
  }
  return <img key={current} src={current} alt={alt} loading="lazy" data-fallback={current !== primary ? 'true' : undefined} onError={() => setFailures((n) => n + 1)} className={className} {...rest} />;
}
