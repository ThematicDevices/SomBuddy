import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Hourglass,
  Info,
  MapPin,
  Plus,
  RefreshCw,
} from 'lucide-react';
import { useAllWines, useWineDetail } from '../hooks/useWineQueries';
import { getWineImageDisplayUrl } from '../utils/imageStorage';
import {
  rankTonight,
  type RerollPreference,
  type TonightAlert,
  type TonightCandidate,
  type TonightResult,
  type TonightWindowStatus,
} from '../utils/tonight';
import type { Wine } from '../types';

/**
 * Tonight, the home page at `/`.
 *
 * The ranking lives in utils/tonight.ts and runs entirely in code over
 * the recorded cellar. This page owns three things only: loading the
 * whole cellar, holding the session's re-roll history, and rendering
 * each state the ranking can return.
 *
 * The root sets its own ink background and parchment text. The shell
 * deliberately leaves page text uncolored so older light cards keep the
 * body's dark text, and inheriting that here would put dark text on ink.
 *
 * Colors are the doc 02 dark cellar tokens, written as arbitrary values
 * because this slice does not own tailwind.config.js. Bordeaux #7A1E2B
 * appears only as a fill, with parchment on it; bordeaux text and links
 * use #E07A88. State always carries a word and an icon, never color
 * alone. Wine names use font-display, so they pick up Fraunces when the
 * shell lands it.
 *
 * Opening a bottle is not written here. The only drink flow in the repo
 * lives inside WineDetail, where it decrements quantity, appends a
 * tasting note, and sets isOpen without ever clearing it. Copying that
 * write into a second place would double the surfaces that need fixing
 * later, so the pick links to the bottle page and says so.
 */

const STATUS: Record<
  TonightWindowStatus,
  { label: string; className: string; Icon: typeof Clock }
> = {
  'drink-soon': { label: 'Drink soon', className: 'text-[#D9A441] border-[#D9A441]/50', Icon: Clock },
  ready: { label: 'Ready now', className: 'text-[#A8B99A] border-[#8A9A7B]/60', Icon: CheckCircle2 },
  past: { label: 'Past its recorded window', className: 'text-[#E88A7A] border-[#E88A7A]/50', Icon: AlertTriangle },
  resting: { label: 'Still resting', className: 'text-[#D9BC7A] border-[#C6A15B]/50', Icon: Hourglass },
  unknown: { label: 'Window not recorded', className: 'text-[#C9BBA6] border-[#3A322A]', Icon: Info },
};

function StatusBadge({ status }: { status: TonightWindowStatus }) {
  const { label, className, Icon } = STATUS[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold uppercase tracking-wide ${className}`}
    >
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      {label}
    </span>
  );
}

function wineTitle(wine: Wine): string {
  return [wine.producer, wine.vintage ? String(wine.vintage) : null].filter(Boolean).join(' ');
}

function wineSubtitle(wine: Wine): string {
  const grapes = (wine.varietals ?? []).map((v) => v.varietal).filter(Boolean).join(', ');
  return [wine.wineName, wine.region, grapes].filter(Boolean).join(' · ');
}

/**
 * The label photo when the row has one, and an honest cellar tag when it
 * does not. The list query excludes label_image_url, so a wine whose
 * photo only exists as base64 looks photoless here; the hero fetches the
 * detail row to avoid that, and the smaller cards accept the tag.
 */
function Label({ wine, large = false }: { wine: Wine; large?: boolean }) {
  const src = getWineImageDisplayUrl(wine.labelImageUrl, !large, wine.labelImageStoragePath);
  if (src) {
    return (
      <img
        src={src}
        alt={`Label: ${wineTitle(wine)}${wine.wineName ? ` ${wine.wineName}` : ''}`}
        className="aspect-[3/4] w-full rounded border border-[#3A322A] object-cover"
        loading={large ? 'eager' : 'lazy'}
      />
    );
  }
  return (
    <div
      className="relative flex aspect-[3/4] w-full flex-col items-center justify-center gap-2 rounded-lg border border-[#3A322A] bg-[#2A231D] px-4 py-6 text-center"
      role="img"
      aria-label={`No label photo on record for ${wineTitle(wine)}`}
    >
      <span className="absolute top-3 h-3 w-3 rounded-full border border-[#C6A15B]/70 bg-[#14100E]" aria-hidden="true" />
      <p className={`font-display leading-tight text-[#F3EDE3] ${large ? 'text-2xl' : 'text-base'}`}>
        {wine.producer}
      </p>
      {wine.wineName && <p className="text-sm text-[#C9BBA6]">{wine.wineName}</p>}
      {wine.vintage && <p className="font-display text-lg text-[#D9BC7A]">{wine.vintage}</p>}
      <p className="mt-2 text-xs uppercase tracking-wide text-[#A99A86]">No label photo on record</p>
    </div>
  );
}

function Facts({ candidate }: { candidate: TonightCandidate }) {
  const location = candidate.wine.storageLocation?.trim();
  return (
    <dl className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
      <div className="flex items-center gap-1.5">
        <dt className="text-[#A99A86]">Bottles</dt>
        <dd className="font-semibold tabular-nums text-[#F3EDE3]">
          {candidate.quantity === 1 ? 'Your only bottle' : candidate.quantity}
        </dd>
      </div>
      <div className="flex items-center gap-1.5">
        <MapPin className="h-4 w-4 text-[#C6A15B]" aria-hidden="true" />
        <dt className="sr-only">Location</dt>
        <dd className="text-[#F3EDE3]">{location || 'Location not recorded'}</dd>
      </div>
      {candidate.wine.bottleSize && candidate.wine.bottleSize !== '750ml' && (
        <div className="flex items-center gap-1.5">
          <dt className="text-[#A99A86]">Size</dt>
          <dd className="text-[#F3EDE3]">{candidate.wine.bottleSize}</dd>
        </div>
      )}
    </dl>
  );
}

function Flags({ flags }: { flags: string[] }) {
  if (flags.length === 0) return null;
  return (
    <ul className="space-y-2">
      {flags.map((flag) => (
        <li
          key={flag}
          className="flex gap-2.5 rounded-lg border border-[#D9A441]/40 bg-[#D9A441]/10 px-3.5 py-3 text-sm text-[#F3EDE3]"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#D9A441]" aria-hidden="true" />
          <span>{flag}</span>
        </li>
      ))}
    </ul>
  );
}

function Hero({
  candidate,
  eyebrow,
  children,
}: {
  candidate: TonightCandidate;
  eyebrow: string;
  children?: ReactNode;
}) {
  const { wine } = candidate;
  // The full row, so a base64-only label photo still shows in the hero.
  const { data: detail } = useWineDetail(wine.id);
  const shown = detail && detail.id === wine.id ? detail : wine;

  return (
    <section aria-label={eyebrow} className="rounded-2xl border border-[#3A322A] bg-[#1E1915] p-5 sm:p-7">
      <div className="grid gap-6 sm:grid-cols-[minmax(0,1fr)_220px] sm:gap-8">
        <div className="order-2 min-w-0 space-y-4 sm:order-1">
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-xs font-semibold uppercase tracking-[0.12em] text-[#D9BC7A]">{eyebrow}</p>
            <StatusBadge status={candidate.status} />
          </div>
          <div>
            <h2 className="font-display text-4xl leading-[1.1] text-[#F3EDE3]">{wineTitle(wine)}</h2>
            {wineSubtitle(wine) && <p className="mt-1.5 text-[#C9BBA6]">{wineSubtitle(wine)}</p>}
          </div>
          <ul className="space-y-1.5 text-[#F3EDE3]">
            {candidate.reasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
          <Flags flags={candidate.flags} />
          <Facts candidate={candidate} />
          <div className="rounded-lg bg-[#2A231D] px-3.5 py-3 text-sm">
            <p className="text-[#F3EDE3]">{candidate.serving.summary}</p>
            {candidate.serving.lateNightNote && (
              <p className="mt-1.5 flex gap-2 text-[#D9A441]">
                <Clock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{candidate.serving.lateNightNote}</span>
              </p>
            )}
            <p className="mt-1.5 text-xs text-[#A99A86]">{candidate.serving.basis}.</p>
          </div>
          {children}
        </div>
        <div className="order-1 mx-auto w-44 sm:order-2 sm:w-full">
          <Label wine={shown} large />
        </div>
      </div>
    </section>
  );
}

function RunnerUp({ candidate }: { candidate: TonightCandidate }) {
  const { wine } = candidate;
  return (
    <Link
      to={`/wine/${wine.id}`}
      className="flex gap-4 rounded-2xl border border-[#3A322A] bg-[#1E1915] p-4 transition-colors hover:bg-[#2A231D] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C6A15B] focus-visible:ring-offset-2 focus-visible:ring-offset-[#14100E]"
    >
      <div className="w-16 shrink-0">
        <Label wine={wine} />
      </div>
      <div className="min-w-0 space-y-1.5">
        <StatusBadge status={candidate.status} />
        <h3 className="font-display text-lg leading-snug text-[#F3EDE3]">{wineTitle(wine)}</h3>
        {wine.wineName && <p className="truncate text-sm text-[#C9BBA6]">{wine.wineName}</p>}
        <p className="text-sm text-[#C9BBA6]">{candidate.oneLineReason}</p>
        {candidate.isPrecious && (
          <p className="flex items-center gap-1.5 text-sm text-[#D9A441]">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            Last bottle, and a precious one.
          </p>
        )}
      </div>
    </Link>
  );
}

function Alerts({ alerts }: { alerts: TonightAlert[] }) {
  if (alerts.length === 0) return null;
  return (
    <section aria-label="Worth your attention" className="space-y-3">
      <h2 className="text-lg font-semibold text-[#F3EDE3]">Worth your attention</h2>
      <ul className="space-y-2.5">
        {alerts.map((alert) => (
          <li key={alert.wine.id}>
            <Link
              to={`/wine/${alert.wine.id}`}
              className="flex gap-3.5 rounded-2xl border border-[#3A322A] bg-[#1E1915] p-4 transition-colors hover:bg-[#2A231D] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C6A15B] focus-visible:ring-offset-2 focus-visible:ring-offset-[#14100E]"
            >
              {alert.status === 'past' ? (
                <AlertTriangle className="mt-1 h-5 w-5 shrink-0 text-[#E88A7A]" aria-hidden="true" />
              ) : (
                <Clock className="mt-1 h-5 w-5 shrink-0 text-[#D9A441]" aria-hidden="true" />
              )}
              <span className="min-w-0">
                <span className="flex flex-wrap items-center gap-2.5">
                  <span className="font-display text-base text-[#F3EDE3]">{wineTitle(alert.wine)}</span>
                  <StatusBadge status={alert.status} />
                </span>
                <span className="mt-1 block text-sm text-[#C9BBA6]">{alert.message}</span>
              </span>
              <ArrowRight className="mt-1 h-4 w-4 shrink-0 text-[#A99A86]" aria-hidden="true" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** What Tonight could not know, stated on the page rather than hidden. */
function DataNote({ result, loaded, total }: { result: TonightResult; loaded: number; total: number }) {
  const q = result.dataQuality;
  const gaps: string[] = [];
  if (q.bottlesWithoutWindow > 0) {
    gaps.push(
      `${q.bottlesWithoutWindow} of ${q.totalBottles} bottles have no trustworthy drinking window on record, so Tonight never calls them ready.`,
    );
  }
  if (q.bottlesWithoutLocation > 0) gaps.push(`${q.bottlesWithoutLocation} bottles have no location recorded.`);
  if (q.bottlesWithoutPurchasePrice > 0) {
    gaps.push(`${q.bottlesWithoutPurchasePrice} bottles have no purchase price, which limits the precious-bottle check.`);
  }
  return (
    <footer className="space-y-1.5 border-t border-[#3A322A] pt-4 text-sm text-[#A99A86]">
      <p>
        Ranked in code from recorded windows, counts, locations, prices paid, and your own ratings. No AI
        call, no invented dates or values.
      </p>
      {total > loaded ? (
        <p className="flex gap-2 text-[#D9A441]">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            This pick comes from {loaded} of {total} wine rows. The cellar did not load in full, so a better
            bottle may be sitting in the part Tonight cannot see.
          </span>
        </p>
      ) : (
        <p>
          Worked from the full cellar the app returned: {q.totalWines} wines, {q.totalBottles} bottles.
        </p>
      )}
      {gaps.map((gap) => (
        <p key={gap}>{gap}</p>
      ))}
      <p>
        <Link to="/collection" className="font-medium text-[#E07A88] underline-offset-4 hover:underline">
          Fix gaps in the Cellar
        </Link>
        {' · '}
        <Link to="/dashboard" className="font-medium text-[#E07A88] underline-offset-4 hover:underline">
          Cellar numbers
        </Link>
      </p>
    </footer>
  );
}

const PRIMARY =
  'inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[10px] bg-[#7A1E2B] px-5 py-3 font-semibold text-[#F3EDE3] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C6A15B] focus-visible:ring-offset-2 focus-visible:ring-offset-[#14100E]';
const SECONDARY =
  'inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[10px] border border-[#3A322A] bg-[#2A231D] px-5 py-3 font-medium text-[#F3EDE3] transition-colors hover:border-[#C6A15B]/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C6A15B] focus-visible:ring-offset-2 focus-visible:ring-offset-[#14100E]';
const CHIP =
  'inline-flex min-h-[48px] items-center rounded-full border border-[#3A322A] bg-[#2A231D] px-4 py-2 text-sm font-medium text-[#F3EDE3] transition-colors hover:border-[#E07A88]/70 hover:text-[#E07A88] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C6A15B] focus-visible:ring-offset-2 focus-visible:ring-offset-[#14100E]';

export function Tonight() {
  const {
    wines,
    totalCount,
    isLoading,
    isError,
    error,
    refetch,
    hasNextPage,
    fetchNextPage,
    isFetchingNextPage,
  } = useAllWines();

  const [shownIds, setShownIds] = useState<string[]>([]);
  const [preference, setPreference] = useState<RerollPreference | null>(null);

  // useWineList pages at 20 rows and the provider exposes whatever has
  // loaded, so a cellar over 20 wines would otherwise get a pick from
  // its newest rows alone. Tonight walks every page before ranking.
  // The cursor is created_at with a strict less-than, so rows sharing a
  // timestamp across a page boundary can still be skipped; the footer
  // compares loaded rows against the exact count and says so when the
  // cellar came back short.
  useEffect(() => {
    if (hasNextPage && !isFetchingNextPage && !isError) {
      void fetchNextPage();
    }
  }, [hasNextPage, isFetchingNextPage, isError, fetchNextPage]);

  const stillLoadingCellar = isLoading || (Boolean(hasNextPage) && !isError);

  const result = useMemo(
    () => rankTonight(wines, { now: new Date(), excludeIds: shownIds, preference }),
    [wines, shownIds, preference],
  );

  const shell = (children: ReactNode) => (
    <div className="bg-[#14100E] py-2 text-[#F3EDE3]">
      <div className="mx-auto max-w-3xl space-y-6">{children}</div>
    </div>
  );

  if (stillLoadingCellar) {
    return shell(
      <div aria-busy="true" aria-live="polite" className="space-y-6">
        <div>
          <h1 className="font-display text-4xl text-[#F3EDE3]">Tonight</h1>
          <p className="mt-2 text-[#C9BBA6]">
            Loading your whole cellar before picking
            {totalCount > 0 ? `, ${wines.length} of ${totalCount} wines so far` : ''}.
          </p>
        </div>
        <div className="grid animate-pulse gap-6 rounded-2xl border border-[#3A322A] bg-[#1E1915] p-7 sm:grid-cols-[minmax(0,1fr)_220px]">
          <div className="space-y-3">
            <div className="h-4 w-32 rounded bg-[#2A231D]" />
            <div className="h-10 w-3/4 rounded bg-[#2A231D]" />
            <div className="h-4 w-full rounded bg-[#2A231D]" />
            <div className="h-4 w-5/6 rounded bg-[#2A231D]" />
            <div className="h-12 w-44 rounded-[10px] bg-[#2A231D]" />
          </div>
          <div className="aspect-[3/4] rounded bg-[#2A231D]" />
        </div>
      </div>,
    );
  }

  if (isError && wines.length === 0) {
    return shell(
      <div className="space-y-4 rounded-2xl border border-[#E88A7A]/50 bg-[#1E1915] p-6" role="alert">
        <h1 className="flex items-center gap-2.5 font-display text-3xl text-[#F3EDE3]">
          <AlertTriangle className="h-6 w-6 text-[#E88A7A]" aria-hidden="true" />
          The cellar did not load
        </h1>
        <p className="text-[#C9BBA6]">
          Tonight will not guess at a pick it cannot see.
          {error instanceof Error && error.message ? ` The cellar said: ${error.message}` : ''}
        </p>
        <button type="button" className={PRIMARY} onClick={() => void refetch()}>
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          Try loading again
        </button>
      </div>,
    );
  }

  const heading = (
    <header>
      <p className="text-xs font-semibold uppercase tracking-[0.12em] text-[#D9BC7A]">
        {result.evaluatedAt.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}
      </p>
      <h1 className="mt-1 font-display text-4xl leading-tight text-[#F3EDE3]">Tonight</h1>
      {result.dataQuality.totalBottles > 0 && (
        <p className="mt-2 text-[#C9BBA6]">
          {result.dataQuality.bottlesReadyOrDrinkSoon} of {result.dataQuality.totalBottles} bottles are in a
          recorded window.
          {result.dataQuality.bottlesPastWindow > 0
            ? ` ${result.dataQuality.bottlesPastWindow} are past theirs and want attention first.`
            : ' Nothing is past its window.'}
        </p>
      )}
    </header>
  );

  const reroll = (next: RerollPreference | null, currentId: string) => {
    setShownIds((ids) => (ids.includes(currentId) ? ids : [...ids, currentId]));
    setPreference(next);
  };
  const startOver = () => {
    setShownIds([]);
    setPreference(null);
  };

  return shell(
    <>
      {heading}

      {isError && wines.length > 0 && (
        <p className="flex gap-2.5 rounded-lg border border-[#D9A441]/40 bg-[#D9A441]/10 px-3.5 py-3 text-sm" role="alert">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#D9A441]" aria-hidden="true" />
          <span>
            Part of the cellar failed to load, so this pick covers {wines.length}
            {totalCount > wines.length ? ` of ${totalCount}` : ''} wine rows.{' '}
            <button
              type="button"
              className="font-semibold text-[#E07A88] underline-offset-4 hover:underline"
              onClick={() => void refetch()}
            >
              Try again
            </button>
          </span>
        </p>
      )}

      {result.kind === 'empty' && (
        <section className="space-y-4 rounded-2xl border border-[#3A322A] bg-[#1E1915] p-6 sm:p-8">
          <h2 className="font-display text-3xl text-[#F3EDE3]">No bottles yet</h2>
          <p className="max-w-prose text-[#C9BBA6]">
            Scan one label and the cellar starts learning itself. Once six bottles are in, Tonight can make a
            pick with a reason you can check.
          </p>
          <div className="flex flex-wrap gap-3">
            <Link to="/add" className={PRIMARY}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              Scan your first bottle
            </Link>
            <Link to="/settings" className={SECONDARY}>
              Import a cellar in Settings
            </Link>
          </div>
        </section>
      )}

      {result.kind === 'setup' && (
        <section className="space-y-4 rounded-2xl border border-[#3A322A] bg-[#1E1915] p-6 sm:p-8">
          <h2 className="font-display text-3xl text-[#F3EDE3]">
            {result.bottlesToGo} more {result.bottlesToGo === 1 ? 'bottle' : 'bottles'} and Tonight can start picking
          </h2>
          <p className="max-w-prose text-[#C9BBA6]">
            You have {result.dataQuality.totalBottles} bottles on record. Under six, a pick would mostly be
            theater, so Tonight would rather help you finish the cellar. Windows that are already closing
            still show below.
          </p>
          <div className="flex flex-wrap gap-3">
            <Link to="/add" className={PRIMARY}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              Scan a bottle
            </Link>
            <Link to="/add/batch" className={SECONDARY}>
              Add many at once
            </Link>
            <Link to="/collection" className={SECONDARY}>
              See the cellar
            </Link>
          </div>
        </section>
      )}

      {result.kind === 'resting' && (
        <>
          <p className="max-w-prose text-[#C9BBA6]">
            Everything is still resting. Every recorded window starts in the future, so there is no honest
            ready pick tonight. This is the closest to ready, labeled as the least-bad option rather than
            dressed up as a recommendation.
          </p>
          <Hero candidate={result.closestToReady} eyebrow="Closest to ready">
            <div className="flex flex-wrap gap-3">
              <Link to={`/wine/${result.closestToReady.wine.id}`} className={PRIMARY}>
                See the bottle
              </Link>
              <Link to="/sommelier" className={SECONDARY}>
                Ask about dinner instead
              </Link>
            </div>
          </Hero>
        </>
      )}

      {result.kind === 'exhausted' && (
        <section className="space-y-4 rounded-2xl border border-[#3A322A] bg-[#1E1915] p-6 sm:p-8">
          <h2 className="font-display text-3xl text-[#F3EDE3]">That is everything Tonight can offer</h2>
          <p className="max-w-prose text-[#C9BBA6]">
            {result.preference
              ? 'No bottle you have not already seen matches that request, and Tonight will not quietly relax it.'
              : 'You have seen every bottle that is not still resting. Tonight does not repeat itself or argue.'}
          </p>
          <div className="flex flex-wrap gap-3">
            <button type="button" className={PRIMARY} onClick={startOver}>
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              Start over
            </button>
            <Link to="/collection" className={SECONDARY}>
              Browse the cellar
            </Link>
          </div>
        </section>
      )}

      {result.kind === 'pick' && (
        <>
          <Hero candidate={result.pick} eyebrow="Open this tonight">
            <div className="space-y-3">
              <div className="flex flex-wrap gap-3">
                <Link to={`/wine/${result.pick.wine.id}`} className={PRIMARY}>
                  See the bottle
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
                {result.canReroll && (
                  <button
                    type="button"
                    className={SECONDARY}
                    onClick={() => reroll(null, result.pick.wine.id)}
                  >
                    <RefreshCw className="h-4 w-4" aria-hidden="true" />
                    Something else
                  </button>
                )}
              </div>
              <p className="text-sm text-[#A99A86]">
                Opening and logging the bottle lives on the bottle page for now, so the count only changes in
                one place.
              </p>
              {result.rerollOptions.length > 0 && (
                <div>
                  <p className="mb-2 text-sm text-[#C9BBA6]">Or say why:</p>
                  <div className="flex flex-wrap gap-2">
                    {result.rerollOptions.map((option) => (
                      <button
                        key={option.id}
                        type="button"
                        className={CHIP}
                        title={option.description}
                        onClick={() => reroll(option.id, result.pick.wine.id)}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {shownIds.length > 0 && (
                <button
                  type="button"
                  className="text-sm font-medium text-[#E07A88] underline-offset-4 hover:underline"
                  onClick={startOver}
                >
                  Start over ({shownIds.length} {shownIds.length === 1 ? 'bottle' : 'bottles'} passed on)
                </button>
              )}
            </div>
          </Hero>

          {result.runnersUp.length > 0 && (
            <section aria-label="Also worth opening" className="space-y-3">
              <h2 className="text-lg font-semibold text-[#F3EDE3]">Also worth opening</h2>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {result.runnersUp.map((candidate) => (
                  <RunnerUp key={candidate.wine.id} candidate={candidate} />
                ))}
              </div>
            </section>
          )}
        </>
      )}

      <Alerts alerts={result.alerts} />
      <DataNote result={result} loaded={wines.length} total={totalCount} />
    </>,
  );
}
