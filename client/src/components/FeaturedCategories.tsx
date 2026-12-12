import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { useCategories } from '../hooks/useCategories';
import Img from './Img';
import Reveal from './Reveal';
import SectionHeading from './SectionHeading';

/** Up to four active categories as tiles. Renders nothing while loading or on failure, so the page never shows an empty block. */
export default function FeaturedCategories() {
  const { categories, failed } = useCategories();
  const items = (categories ?? []).filter((c) => c.isActive !== false).slice(0, 4);
  if (failed || items.length === 0) return null;

  return (
    <section className="container-x py-14 lg:py-20" aria-labelledby="featured-categories-heading">
      <SectionHeading eyebrow="Shop by category" title="Find your gear" linkTo="/shop" linkLabel="All products" />
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        {items.map((c, i) => (
          <Reveal key={c.id} delay={i * 80}>
            <Link
              to={`/shop?category=${encodeURIComponent(c.slug)}`}
              aria-label={`Shop ${c.name}`}
              className="group relative block aspect-[4/5] overflow-hidden bg-neutral-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
            >
              <Img src={c.image} alt="" className="absolute inset-0 h-full w-full object-cover transition-transform duration-700 group-hover:scale-105" />
              <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/10 to-transparent" />
              <div className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-2 p-4 text-white sm:p-5">
                <div>
                  <h3 className="text-2xl font-extrabold uppercase leading-none sm:text-3xl">{c.name}</h3>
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
    </section>
  );
}
