import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, ChevronLeft, ChevronRight } from 'lucide-react';
import { useCategories } from '../hooks/useCategories';
import Img from './Img';
import Reveal from './Reveal';
import SectionHeading from './SectionHeading';

/**
 * Every active category as a tile, in one horizontal row. Phones swipe (the next tile peeks in, so it is clear there is more);
 * desktop shows four tiles and has previous/next buttons. Keyboard users can focus the row and use the arrow keys.
 * Renders nothing while loading or on failure, so the page never shows an empty block.
 */
export default function FeaturedCategories() {
  const { categories, failed } = useCategories();
  const items = (categories ?? []).filter((c) => c.isActive !== false);
  const scroller = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ atStart: true, atEnd: true, scrollable: false });

  const measure = () => {
    const el = scroller.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    setEdges({ atStart: el.scrollLeft <= 4, atEnd: el.scrollLeft >= max - 4, scrollable: max > 4 });
  };

  useEffect(() => {
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [items.length]);

  if (failed || items.length === 0) return null;

  const step = (dir: 1 | -1) => {
    const el = scroller.current;
    if (!el) return;
    el.scrollBy({ left: dir * el.clientWidth * 0.8, behavior: 'smooth' });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowRight') { e.preventDefault(); step(1); }
    if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); }
  };

  const arrow = 'absolute top-1/2 z-10 hidden h-11 w-11 -translate-y-1/2 items-center justify-center bg-white text-neutral-950 shadow-md transition-opacity hover:bg-neutral-950 hover:text-white disabled:pointer-events-none disabled:opacity-0 lg:flex';

  return (
    <section className="container-x py-14 lg:py-20" aria-labelledby="featured-categories-heading">
      <SectionHeading eyebrow="Shop by category" title="Find your gear" linkTo="/shop" linkLabel="All products" />
      <div className="relative -mx-4 sm:-mx-6 lg:mx-0">
        <div
          ref={scroller}
          role="region"
          aria-label="Categories"
          tabIndex={0}
          onKeyDown={onKeyDown}
          onScroll={measure}
          className="flex snap-x snap-mandatory gap-3 overflow-x-auto scroll-smooth px-4 pb-2 sm:gap-4 sm:px-6 lg:px-0 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand"
        >
          {items.map((c, i) => (
            <Reveal key={c.id} delay={Math.min(i, 4) * 80} className="snap-start flex-none w-[72%] sm:w-[calc((100%-1rem)/2)] lg:w-[calc((100%-3rem)/4)]">
              <Link
                to={`/shop?category=${encodeURIComponent(c.slug)}`}
                aria-label={`Shop ${c.name}`}
                className="group relative block aspect-[4/5] overflow-hidden bg-neutral-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
              >
                <Img src={c.image} alt="" className="absolute inset-0 h-full w-full object-cover transition-transform duration-700 group-hover:scale-105" />
                <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/10 to-transparent" />
                <div className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-2 p-4 text-white sm:p-5">
                  <div className="min-w-0">
                    <h3 className="truncate text-2xl font-extrabold uppercase leading-none sm:text-3xl">{c.name}</h3>
                    {typeof c.productCount === 'number' && c.productCount > 0 && (
                      <p className="mt-1 text-xs uppercase tracking-wider text-white/70">{c.productCount} products</p>
                    )}
                  </div>
                  <ArrowRight size={20} className="shrink-0 text-brand transition-transform group-hover:translate-x-1" aria-hidden="true" />
                </div>
              </Link>
            </Reveal>
          ))}
        </div>
        {edges.scrollable && (
          <>
            <button type="button" aria-label="Previous categories" onClick={() => step(-1)} disabled={edges.atStart} className={`${arrow} left-2`}><ChevronLeft size={22} /></button>
            <button type="button" aria-label="Next categories" onClick={() => step(1)} disabled={edges.atEnd} className={`${arrow} right-2`}><ChevronRight size={22} /></button>
          </>
        )}
      </div>
    </section>
  );
}
