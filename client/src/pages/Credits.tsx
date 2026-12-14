import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { IMAGE_CREDITS } from '../data/imageCredits';

const external = { target: '_blank', rel: 'noopener noreferrer', className: 'underline underline-offset-2 hover:text-brand' };

/** Attribution for the CC BY photographs that ship with this website. Content comes only from the generated data file. */
export default function Credits() {
  useDocumentTitle('Photo credits');
  return (
    <div className="container-x py-10 lg:py-16">
      <article className="mx-auto max-w-3xl">
        <header className="mb-10 border-b border-neutral-200 pb-8">
          <p className="font-display text-lg font-bold uppercase tracking-[0.25em] text-brand">Attribution</p>
          <h1 className="mt-2 text-4xl font-extrabold leading-tight sm:text-6xl">Photo credits</h1>
          <p className="mt-5 text-base leading-relaxed text-neutral-600 sm:text-lg">
            The photographs below are used under Creative Commons Attribution licences. Their authors do not endorse this store.
          </p>
        </header>
        <ul className="divide-y divide-neutral-200">
          {IMAGE_CREDITS.map((c) => (
            <li key={c.file} className="flex gap-4 py-4">
              <img src={c.file} alt="" loading="lazy" className="h-16 w-16 shrink-0 bg-neutral-100 object-cover" />
              <div className="min-w-0 text-sm leading-relaxed text-neutral-700">
                <p className="break-words font-semibold"><a href={c.sourcePage} {...external}>{c.sourceTitle}</a></p>
                <p>By {c.artist}, licensed under <a href={c.licenceUrl} {...external}>{c.licence}</a>.</p>
                <p className="text-neutral-500">Changes: {c.modified}</p>
              </div>
            </li>
          ))}
        </ul>
      </article>
    </div>
  );
}
