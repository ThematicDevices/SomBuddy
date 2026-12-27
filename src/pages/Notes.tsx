import { Link } from 'react-router-dom';
import { ArrowRight, BookOpen } from 'lucide-react';

/**
 * Notes has a slot in the navigation before it has a page of its own, so
 * this says exactly that and sends people to where their notes actually
 * are. Tasting notes today live inside each wine's detail page, stored on
 * the wine row. There is no all-notes query yet, and inventing a list here
 * from partial data would be worse than an honest signpost.
 *
 * When the notes table lands, this file becomes the real page and the route
 * does not change.
 */
export function Notes() {
  return (
    <div className="mx-auto max-w-2xl text-parchment">
      <p className="text-[11.5px] font-semibold uppercase tracking-[0.08em] text-brass">Notes</p>
      <h1 className="mt-2 font-display text-[32px] font-semibold leading-9">
        Your notes live with each bottle, for now.
      </h1>

      <div className="mt-6 rounded-card border border-cellar-line bg-cellar-surface p-5 sm:p-6">
        <BookOpen className="h-6 w-6 text-brass" aria-hidden="true" />
        <p className="mt-4 text-base leading-6 text-parchment-soft">
          Every tasting note you have written is still here. Open a wine in your cellar and you
          will find your notes, your rating, and the nights you opened it, all on that bottle's
          page.
        </p>
        <p className="mt-3 text-base leading-6 text-parchment-soft">
          One page holding every note together is coming. It needs notes to stand on their own in
          the database first, and that work has not shipped yet, so this page is a signpost rather
          than a half-built list.
        </p>

        <Link
          to="/collection"
          className="mt-6 inline-flex min-h-[56px] items-center gap-2 rounded-control bg-bordeaux px-5 font-medium text-parchment transition duration-150 hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass focus-visible:ring-offset-2 focus-visible:ring-offset-cellar-ink"
        >
          Go to your cellar
          <ArrowRight className="h-5 w-5" aria-hidden="true" />
        </Link>
      </div>

      <p className="mt-4 text-sm leading-5 text-parchment-muted">
        Looking for one bottle in particular?{' '}
        <Link
          to="/search"
          className="font-medium text-bordeaux-text underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass focus-visible:ring-offset-2 focus-visible:ring-offset-cellar-ink"
        >
          Search your cellar
        </Link>
        , then open it to read what you wrote.
      </p>
    </div>
  );
}
