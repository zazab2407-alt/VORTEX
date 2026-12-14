import { Link } from 'react-router-dom';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import type { PolicyDoc } from '../data/policies';
import { DEMO_SECTIONS } from '../data/demoPolicies';

/** True only on the development server (see vite.config.ts). */
declare const __DEMO_CONTENT__: boolean;

/** Shared layout for the FAQ, Privacy and Returns pages. Content comes only from data/policies.ts, which holds approved text only. */
export default function PolicyPage({ doc }: { doc: PolicyDoc }) {
  useDocumentTitle(doc.title);
  const demo = typeof __DEMO_CONTENT__ !== 'undefined' && __DEMO_CONTENT__ ? DEMO_SECTIONS[doc.title] ?? [] : [];
  return (
    <div className="container-x py-10 lg:py-16">
      <article className="mx-auto max-w-3xl">
        <header className="mb-10 border-b border-neutral-200 pb-8">
          <p className="font-display text-lg font-bold uppercase tracking-[0.25em] text-brand">{doc.eyebrow}</p>
          <h1 className="mt-2 text-4xl font-extrabold leading-tight sm:text-6xl">{doc.title}</h1>
          <p className="mt-5 text-base leading-relaxed text-neutral-600 sm:text-lg">{doc.intro}</p>
        </header>

        <div className="space-y-10">
          {demo.length > 0 && <p role="note" className="border-2 border-dashed border-brand p-4 text-sm font-bold">The sections marked DEMO are fictional sample text, not this store's policy.</p>}
          {[...doc.sections, ...demo].map((s) => {
            const id = `policy-${s.heading.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`;
            return (
              <section key={s.heading} aria-labelledby={id}>
                <h2 id={id} className="mb-3 text-2xl font-extrabold leading-tight sm:text-3xl">{s.heading}</h2>
                <div className="space-y-3 leading-relaxed text-neutral-700">
                  {s.paragraphs.map((p, i) => <p key={i}>{p}</p>)}
                </div>
              </section>
            );
          })}
        </div>

        <aside className="mt-14 flex flex-col gap-4 bg-neutral-100 p-6 sm:flex-row sm:items-center sm:justify-between sm:p-8" aria-label="Need more help">
          <div>
            <p className="font-display text-xl font-bold uppercase tracking-wide">Still need help?</p>
            <p className="mt-1 text-sm text-neutral-600">Send us a message and we will get back to you.</p>
          </div>
          <Link to="/contact" className="btn btn-dark shrink-0">Contact us</Link>
        </aside>
      </article>
    </div>
  );
}
