import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import Img from './Img';
import Reveal from './Reveal';
import { GALLERY } from '../data/images';

/** Brand story block. Text is general and makes no claims about history, numbers or materials the store has not confirmed. */
export default function BrandStory() {
  return (
    <section className="bg-neutral-950 text-white" aria-labelledby="brand-story-heading">
      <div className="container-x grid items-center gap-10 py-16 lg:grid-cols-2 lg:gap-16 lg:py-24">
        <Reveal>
          <div className="relative aspect-[4/5] overflow-hidden bg-neutral-900 lg:aspect-[5/6]">
            <Img src={GALLERY[0]} alt="" className="absolute inset-0 h-full w-full object-cover" />
          </div>
        </Reveal>
        <Reveal delay={120}>
          <p className="font-display text-lg font-bold uppercase tracking-[0.3em] text-brand">Our story</p>
          <h2 id="brand-story-heading" className="mt-3 text-5xl font-extrabold leading-[0.92] sm:text-6xl">
            Made for the <span className="text-brand">work</span> you put in.
          </h2>
          <p className="mt-6 max-w-xl text-base leading-relaxed text-white/75 sm:text-lg">
            VORTEX designs training gear around how bodies actually move: cuts that stay out of the way, fabrics that handle sweat
            and stretch, and pieces that look right in the gym and on the street.
          </p>
          <p className="mt-4 max-w-xl text-base leading-relaxed text-white/75">
            Every collection is built to be worn hard, washed often and kept for a long time.
          </p>
          <Link to="/shop" className="btn btn-primary mt-8">
            Explore the collection <ArrowRight size={20} />
          </Link>
        </Reveal>
      </div>
    </section>
  );
}
