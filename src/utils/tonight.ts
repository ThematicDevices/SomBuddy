import type { Wine } from '../types';

/**
 * Tonight: a deterministic pick from the cellar the code actually has.
 *
 * No AI call, no network, no invented dates, scores, or market values.
 * The only inputs are the fields on the existing Wine row (quantity,
 * recorded drinking window years, free-text storage location, purchase
 * price, the owner's own ratings and tasting notes, color, vintage) and
 * an injectable clock. The same cellar and the same clock always produce
 * the same pick, in the same order, on every machine.
 *
 * What this module refuses to do matters as much as the ranking:
 *
 * - A wine with no recorded window is "unknown", never "ready". It can
 *   still be picked when nothing with a window is available, and the
 *   copy says plainly that the pick is not a readiness call.
 * - `isOpen` is not used for ranking. The drink flow in WineDetail sets
 *   it to true while decrementing quantity and nothing ever clears it,
 *   so it means "a bottle was opened at some point", not "a bottle is
 *   open now". The data-quality summary counts it so the gap stays
 *   visible.
 * - `estimatedValue` is not read at all. It holds model-guessed prices
 *   with no source or date, so it cannot decide what is precious.
 *   Purchase price, which the owner actually paid, can.
 * - Serving and decant notes come from wine color alone and are labeled
 *   general guidance. The row has no body, tannin, or producer guidance,
 *   so a bottle-specific decant time would be fiction.
 * - There are no Lighter, Bigger, Guests, or Celebrating controls,
 *   because the data cannot honor them. See TONIGHT-NOTES.md.
 *
 * Window years are whole years, so every boundary here is coarse. A
 * window ending in 2027 might mean January or December. The copy keeps
 * that coarseness ("ends in 2027") instead of faking a month.
 */

/** Below this many bottles, Tonight is a setup screen, not a pick. */
export const TONIGHT_MIN_BOTTLES = 6;

/**
 * Purchase price at or above which a last bottle counts as precious.
 * This is a product policy, not a fact about the wine, and the copy
 * names the actual price paid rather than the threshold.
 */
export const TONIGHT_PRECIOUS_PRICE = 100;

/** The owner's own rating (on a five-point scale) that makes a last bottle precious. */
export const TONIGHT_PRECIOUS_RATING = 4.5;

export type TonightWindowStatus = 'past' | 'drink-soon' | 'ready' | 'resting' | 'unknown';

/**
 * Re-roll preferences the current data can honor honestly. Each one is a
 * filter or a re-sort over recorded fields, and the UI only offers a
 * chip when at least one remaining bottle satisfies it.
 */
export type RerollPreference =
  | 'save-the-good-stuff'
  | 'plenty'
  | 'older'
  | 'white-rose-sparkling'
  | 'red';

export interface RerollOption {
  id: RerollPreference;
  label: string;
  /** What the chip actually does, in words the UI can show as a hint. */
  description: string;
}

export interface TonightOptions {
  /** Injectable clock. Tests always pass this; the page passes the real time. */
  now?: Date;
  /** Wine ids already shown this session. Re-rolls never repeat them. */
  excludeIds?: readonly string[];
  preference?: RerollPreference | null;
  runnerUpCount?: number;
  alertCount?: number;
}

export interface ServingGuidance {
  summary: string;
  /** Minutes, as a range, or null when decanting is not the general advice. */
  decantMinutes: readonly [number, number] | null;
  /** Set when a long decant and a late clock collide. */
  lateNightNote: string | null;
  basis: 'General guidance by wine type, not this bottle';
}

export interface TonightCandidate {
  wine: Wine;
  /** Sanitized bottle count (whole bottles, never negative). */
  quantity: number;
  status: TonightWindowStatus;
  /** Ranking score within its tier. Exposed for tests and debugging, not for the UI. */
  score: number;
  /** Factual reasons, most important first. Every sentence traces to a field. */
  reasons: string[];
  oneLineReason: string;
  /** Things the owner should know before pulling the cork. */
  flags: string[];
  isLastBottle: boolean;
  isPrecious: boolean;
  serving: ServingGuidance;
}

export interface TonightAlert {
  wine: Wine;
  quantity: number;
  status: 'past' | 'drink-soon';
  message: string;
  /**
   * For a past-window bottle, the best ready or drink-soon bottle to have
   * on standby, or null when the cellar has none. Always null for
   * drink-soon alerts, which do not need a backup.
   */
  backup: Wine | null;
}

export interface TonightDataQuality {
  totalWines: number;
  totalBottles: number;
  winesWithoutWindow: number;
  bottlesWithoutWindow: number;
  /** Only a start year or only an end year recorded. */
  bottlesWithPartialWindow: number;
  /** Start year after end year. Treated as unknown, never guessed at. */
  winesWithInvalidWindow: number;
  bottlesWithoutLocation: number;
  bottlesWithoutPurchasePrice: number;
  /** Rows flagged isOpen. Unreliable today, counted only to stay visible. */
  winesMarkedOpen: number;
  bottlesReadyOrDrinkSoon: number;
  bottlesPastWindow: number;
  bottlesResting: number;
}

interface TonightBase {
  dataQuality: TonightDataQuality;
  alerts: TonightAlert[];
  /** The clock the ranking used, so the UI can label what it shows. */
  evaluatedAt: Date;
}

export type TonightResult =
  | (TonightBase & { kind: 'empty'; pick: null; runnersUp: []; rerollOptions: [] })
  | (TonightBase & {
      kind: 'setup';
      pick: null;
      runnersUp: [];
      rerollOptions: [];
      bottlesToGo: number;
    })
  | (TonightBase & {
      kind: 'resting';
      pick: null;
      runnersUp: [];
      rerollOptions: [];
      /** Earliest recorded window start. Labeled least-bad, never ready. */
      closestToReady: TonightCandidate;
    })
  | (TonightBase & {
      kind: 'exhausted';
      pick: null;
      runnersUp: [];
      rerollOptions: [];
      /** The preference that ran dry, if one was asked for. */
      preference: RerollPreference | null;
    })
  | (TonightBase & {
      kind: 'pick';
      pick: TonightCandidate;
      runnersUp: TonightCandidate[];
      /** Chips that at least one not-yet-shown bottle can still satisfy. */
      rerollOptions: RerollOption[];
      /** True when another eligible bottle exists beyond the pick. */
      canReroll: boolean;
    });

// ---------------------------------------------------------------------------
// Reading the row honestly
// ---------------------------------------------------------------------------

export function bottleCount(wine: Wine): number {
  return Number.isFinite(wine.quantity) ? Math.max(0, Math.floor(wine.quantity)) : 0;
}

function validYear(value: number | null | undefined): number | null {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  const year = Math.floor(value);
  return year >= 1900 && year <= 2200 ? year : null;
}

export interface RecordedWindow {
  start: number | null;
  end: number | null;
  invalid: boolean;
}

export function recordedWindow(wine: Wine): RecordedWindow {
  const start = validYear(wine.drinkingWindowStart);
  const end = validYear(wine.drinkingWindowEnd);
  const invalid = start !== null && end !== null && start > end;
  return invalid ? { start: null, end: null, invalid: true } : { start, end, invalid: false };
}

/**
 * Window status from recorded years only.
 *
 * One deliberate difference from getDrinkingWindowStoplight in helpers.ts:
 * a window ending in the current year counts as drink-soon here. The
 * stoplight tests `yearsRemaining > 0`, so it paints that bottle green
 * for the whole of its last recorded year.
 */
export function classifyTonightWindow(wine: Wine, now: Date): TonightWindowStatus {
  const { start, end } = recordedWindow(wine);
  const year = now.getFullYear();
  if (start === null && end === null) return 'unknown';
  if (end !== null && year > end) return 'past';
  if (start !== null && year < start) return 'resting';
  if (end !== null && end - year <= 1) return 'drink-soon';
  return 'ready';
}

/**
 * The owner's best recorded rating on a five-point scale, or null.
 *
 * Tasting note ratings are written out of five by WineDetail. The
 * personalRating column was specified 1 to 100 but no current screen
 * writes it, so values above five are read as points out of 100 only
 * when they look like points (50 and up). Anything in between is
 * ambiguous and ignored rather than converted into a fake score.
 */
export function ownBestRating(wine: Wine): number | null {
  const ratings: number[] = [];
  for (const note of wine.tastingNotes ?? []) {
    if (note.rating !== undefined && Number.isFinite(note.rating) && note.rating > 0 && note.rating <= 5) {
      ratings.push(note.rating);
    }
  }
  const personal = wine.personalRating;
  if (personal !== undefined && Number.isFinite(personal)) {
    if (personal > 0 && personal <= 5) ratings.push(personal);
    else if (personal >= 50 && personal <= 100) ratings.push(personal / 20);
  }
  return ratings.length > 0 ? Math.max(...ratings) : null;
}

/**
 * Precious means: the last bottle, plus evidence the owner would feel
 * the loss. Evidence is a purchase price at or above the threshold, or
 * the owner's own high rating. No price and no rating means we cannot
 * judge, so the bottle is flagged as the only one without being called
 * precious.
 */
export function isPreciousLastBottle(wine: Wine): boolean {
  if (bottleCount(wine) !== 1) return false;
  const price = wine.purchasePrice;
  if (price !== undefined && Number.isFinite(price) && price >= TONIGHT_PRECIOUS_PRICE) return true;
  const rating = ownBestRating(wine);
  return rating !== null && rating >= TONIGHT_PRECIOUS_RATING;
}

function money(price: number): string {
  return Number.isInteger(price) ? `$${price}` : `$${price.toFixed(2)}`;
}

function locationOf(wine: Wine): string | null {
  const location = wine.storageLocation?.trim();
  return location ? location : null;
}

// ---------------------------------------------------------------------------
// Serving guidance: color only, labeled as general
// ---------------------------------------------------------------------------

const SERVING: Record<Wine['wineColor'], { summary: string; decant: readonly [number, number] | null }> = {
  red: { summary: 'Reds generally show best around 60 to 65°F, with 30 to 60 minutes of air.', decant: [30, 60] },
  white: { summary: 'Whites generally show best around 45 to 55°F, straight from the bottle.', decant: null },
  'rosé': { summary: 'Rosé generally shows best around 45 to 55°F, straight from the bottle.', decant: null },
  sparkling: { summary: 'Sparkling wine generally shows best around 40 to 50°F, poured gently.', decant: null },
  orange: { summary: 'Orange wines generally show best around 50 to 60°F, with a few minutes of air.', decant: [0, 15] },
  dessert: { summary: 'Dessert wines generally show best around 45 to 55°F, in small pours.', decant: null },
  fortified: { summary: 'Fortified wines generally show best around 55 to 65°F, with 30 to 60 minutes of air.', decant: [30, 60] },
};

export function servingGuidance(wine: Wine, now: Date): ServingGuidance {
  const entry = SERVING[wine.wineColor] ?? SERVING.red;
  const longDecant = entry.decant !== null && entry.decant[1] >= 60;
  const lateNightNote =
    longDecant && now.getHours() >= 20
      ? 'It is after 8pm, and the general advice for this type runs to an hour of air. It will still drink well poured now, it just will not get the full hour before dinner.'
      : null;
  return {
    summary: entry.summary,
    decantMinutes: entry.decant,
    lateNightNote,
    basis: 'General guidance by wine type, not this bottle',
  };
}

// ---------------------------------------------------------------------------
// Ranking
// ---------------------------------------------------------------------------

/**
 * Tiers decide first, score decides inside a tier. A bottle whose window
 * is closing beats a comfortable one, a comfortable one beats a bottle
 * with no window, and a bottle with no window beats one already past
 * its recorded window. Past bottles lead the alerts instead of the
 * hero, because the honest advice for them is "open it soon with a
 * backup", not "this is tonight's best bottle". Resting bottles are
 * never eligible while anything else exists.
 */
const TIER: Record<TonightWindowStatus, number> = {
  'drink-soon': 0,
  ready: 1,
  unknown: 2,
  past: 3,
  resting: 4,
};

function ratingPoints(rating: number | null): number {
  if (rating === null) return 0;
  if (rating >= 4.5) return 12;
  if (rating >= 4) return 8;
  if (rating >= 3.5) return 4;
  if (rating < 3) return -12;
  return 0;
}

function scoreOf(wine: Wine, status: TonightWindowStatus, now: Date): number {
  const year = now.getFullYear();
  const { end } = recordedWindow(wine);
  const quantity = bottleCount(wine);
  let score = 0;

  // Urgency inside the tier. Ending this year beats ending next year.
  if (status === 'drink-soon' && end !== null) score += end === year ? 15 : 7;
  if (status === 'ready' && end !== null) score += Math.max(0, 12 - (end - year) * 2);
  if (status === 'past' && end !== null) score += Math.min(15, (year - end) * 3);

  // Plenty is permission. The gain flattens after six bottles.
  score += (Math.min(quantity, 6) - 1) * 6;

  // The owner's own palate, when they recorded it.
  score += ratingPoints(ownBestRating(wine));
  if ((wine.tastingNotes ?? []).length > 0) score += 2;

  // A bottle you can find beats a bottle you have to hunt for.
  if (locationOf(wine)) score += 3;

  // Last bottles carry a cost, and precious ones carry a large one.
  // The penalty stays inside the tier: a precious bottle whose window
  // is closing still surfaces, flagged, because saving it past its
  // window is the worse outcome.
  if (isPreciousLastBottle(wine)) score -= 40;
  else if (quantity === 1) score -= 8;

  return score;
}

function statusReason(wine: Wine, status: TonightWindowStatus, now: Date): string {
  const year = now.getFullYear();
  const { start, end, invalid } = recordedWindow(wine);
  switch (status) {
    case 'drink-soon':
      return end === year
        ? `Its recorded drinking window ends this year, in ${end}.`
        : `Its recorded drinking window ends next year, in ${end}.`;
    case 'ready':
      if (start !== null && end !== null) return `Its recorded window, ${start} to ${end}, includes ${year}.`;
      if (start !== null) return `Its recorded window started in ${start}. No end year is recorded.`;
      return `Its recorded window runs to ${end}. No start year is recorded.`;
    case 'past':
      return `Its recorded window ended in ${end}. It may still be lovely, so open it soon and have a backup ready.`;
    case 'resting':
      return `Its recorded window does not start until ${start}.`;
    case 'unknown':
      return invalid
        ? 'Its recorded window looks wrong, with the start year after the end year, so Tonight is not trusting it. This is not a readiness call.'
        : 'No drinking window is recorded for it, so this is not a readiness call.';
  }
}

function buildCandidate(wine: Wine, status: TonightWindowStatus, now: Date): TonightCandidate {
  const quantity = bottleCount(wine);
  const location = locationOf(wine);
  const rating = ownBestRating(wine);
  const notes = wine.tastingNotes ?? [];
  const isLastBottle = quantity === 1;
  const isPrecious = isPreciousLastBottle(wine);

  const reasons: string[] = [statusReason(wine, status, now)];
  reasons.push(
    isLastBottle
      ? 'It is your only bottle.'
      : `You have ${quantity} bottles, so opening one costs you no patience.`,
  );
  if (rating !== null) reasons.push(`Your highest recorded rating for it is ${rating} out of 5.`);
  else if (notes.length > 0) reasons.push(`You have ${notes.length === 1 ? 'a tasting note' : `${notes.length} tasting notes`} on it.`);
  reasons.push(location ? `Recorded in ${location}.` : 'No storage location is recorded, so you may have to hunt for it.');

  const flags: string[] = [];
  if (isPrecious) {
    const evidence: string[] = [];
    if (wine.purchasePrice !== undefined && Number.isFinite(wine.purchasePrice)) {
      evidence.push(`you paid ${money(wine.purchasePrice)}`);
    }
    if (rating !== null && rating >= TONIGHT_PRECIOUS_RATING) evidence.push(`you rated it ${rating} out of 5`);
    flags.push(`Your only bottle, and ${evidence.join(' and ')}. Open it on purpose, not by default.`);
  } else if (isLastBottle) {
    flags.push('Your only bottle. No price or rating on record says how precious it is.');
  }
  if (status === 'unknown') flags.push('No trustworthy drinking window on record.');
  if (status === 'past') flags.push('Past its recorded window. Have a backup in mind.');
  if (status === 'resting') flags.push('Still resting. This is the least-bad option, not a ready one.');

  const { end, start } = recordedWindow(wine);
  const windowPart =
    status === 'drink-soon' || status === 'past'
      ? `Recorded window ${status === 'past' ? 'ended' : 'ends'} ${end}`
      : status === 'ready'
        ? end !== null
          ? `In its recorded window to ${end}`
          : `In its recorded window since ${start}`
        : status === 'resting'
          ? `Recorded window starts ${start}`
          : 'No drinking window recorded';
  const oneLineReason = `${windowPart}. ${quantity === 1 ? 'Your only bottle' : `${quantity} bottles`}${location ? `, ${location}` : ''}.`;

  return {
    wine,
    quantity,
    status,
    score: scoreOf(wine, status, now),
    reasons,
    oneLineReason,
    flags,
    isLastBottle,
    isPrecious,
    serving: servingGuidance(wine, now),
  };
}

/** Code-point comparison, so ordering never depends on the machine's locale. */
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function nullsLast(a: number | null, b: number | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a - b;
}

function preferenceKey(candidate: TonightCandidate, preference: RerollPreference | null): number | null {
  switch (preference) {
    case 'older':
      return validYear(candidate.wine.vintage);
    case 'save-the-good-stuff':
      return candidate.wine.purchasePrice !== undefined && Number.isFinite(candidate.wine.purchasePrice)
        ? candidate.wine.purchasePrice
        : null;
    case 'plenty':
      return -candidate.quantity;
    default:
      return null;
  }
}

function compareCandidates(
  a: TonightCandidate,
  b: TonightCandidate,
  preference: RerollPreference | null,
): number {
  const tier = TIER[a.status] - TIER[b.status];
  if (tier !== 0) return tier;

  if (preference === 'older' || preference === 'save-the-good-stuff' || preference === 'plenty') {
    const key = nullsLast(preferenceKey(a, preference), preferenceKey(b, preference));
    if (key !== 0) return key;
  }

  if (a.score !== b.score) return b.score - a.score;
  const end = nullsLast(recordedWindow(a.wine).end, recordedWindow(b.wine).end);
  if (end !== 0) return end;
  if (a.quantity !== b.quantity) return b.quantity - a.quantity;
  const vintage = nullsLast(validYear(a.wine.vintage), validYear(b.wine.vintage));
  if (vintage !== 0) return vintage;
  return (
    compareText(a.wine.producer ?? '', b.wine.producer ?? '') ||
    compareText(a.wine.wineName ?? '', b.wine.wineName ?? '') ||
    compareText(a.wine.id, b.wine.id)
  );
}

const REROLL_OPTIONS: RerollOption[] = [
  {
    id: 'save-the-good-stuff',
    label: 'Save the good stuff',
    description: `Skips last precious bottles and anything you paid ${money(TONIGHT_PRECIOUS_PRICE)} or more for, cheapest first. Bottles without a price stay in, after the priced ones.`,
  },
  { id: 'plenty', label: 'Something I have plenty of', description: 'Three or more bottles, most bottles first.' },
  { id: 'older', label: 'Older', description: 'Oldest recorded vintage first, inside the same window tier.' },
  { id: 'white-rose-sparkling', label: 'White, rosé or sparkling', description: 'By recorded wine type. The cellar does not record body, so this is not a promise of a lighter glass.' },
  { id: 'red', label: 'Red', description: 'By recorded wine type.' },
];

function matchesPreference(candidate: TonightCandidate, preference: RerollPreference | null): boolean {
  const { wine } = candidate;
  switch (preference) {
    case null:
      return true;
    case 'save-the-good-stuff':
      return (
        !candidate.isPrecious &&
        !(wine.purchasePrice !== undefined && Number.isFinite(wine.purchasePrice) && wine.purchasePrice >= TONIGHT_PRECIOUS_PRICE)
      );
    case 'plenty':
      return candidate.quantity >= 3;
    case 'older':
      return validYear(wine.vintage) !== null;
    case 'white-rose-sparkling':
      return wine.wineColor === 'white' || wine.wineColor === 'rosé' || wine.wineColor === 'sparkling';
    case 'red':
      return wine.wineColor === 'red';
  }
}

// ---------------------------------------------------------------------------
// Alerts and data quality
// ---------------------------------------------------------------------------

function buildAlerts(candidates: TonightCandidate[], alertCount: number, now: Date): TonightAlert[] {
  const year = now.getFullYear();
  const standby = candidates
    .filter((c) => c.status === 'ready' || c.status === 'drink-soon')
    .sort((a, b) => compareCandidates(a, b, null));

  return candidates
    .filter((c): c is TonightCandidate & { status: 'past' | 'drink-soon' } => c.status === 'past' || c.status === 'drink-soon')
    .sort((a, b) => {
      // Soonest recorded end first, so past bottles lead. Then the wine
      // with more bottles at risk, then the stable name order.
      const end = nullsLast(recordedWindow(a.wine).end, recordedWindow(b.wine).end);
      if (end !== 0) return end;
      if (a.quantity !== b.quantity) return b.quantity - a.quantity;
      return compareCandidates(a, b, null);
    })
    .slice(0, alertCount)
    .map((candidate) => {
      const { wine, quantity, status } = candidate;
      const { end } = recordedWindow(wine);
      const location = locationOf(wine);
      const where = location ? ` in ${location}` : '';
      const bottles = quantity === 1 ? 'Your only bottle' : `${quantity} bottles`;
      if (status === 'past') {
        const backup = standby.find((c) => c.wine.id !== wine.id)?.wine ?? null;
        return {
          wine,
          quantity,
          status,
          backup,
          message: `Past its recorded window, which ended in ${end}. ${bottles}${where}. It may still be lovely, so open it soon${backup ? ` and keep the ${backup.vintage ? `${backup.vintage} ` : ''}${backup.producer} nearby as a backup` : ' and have a backup in mind, because nothing in the cellar is recorded as ready'}.`,
        };
      }
      return {
        wine,
        quantity,
        status,
        backup: null,
        message: `Recorded window ends ${end === year ? 'this year' : 'next year'}, in ${end}. ${bottles}${where}. Plan a dinner around it rather than saving it for a better occasion.`,
      };
    });
}

function buildDataQuality(candidates: TonightCandidate[]): TonightDataQuality {
  const quality: TonightDataQuality = {
    totalWines: candidates.length,
    totalBottles: 0,
    winesWithoutWindow: 0,
    bottlesWithoutWindow: 0,
    bottlesWithPartialWindow: 0,
    winesWithInvalidWindow: 0,
    bottlesWithoutLocation: 0,
    bottlesWithoutPurchasePrice: 0,
    winesMarkedOpen: 0,
    bottlesReadyOrDrinkSoon: 0,
    bottlesPastWindow: 0,
    bottlesResting: 0,
  };
  for (const { wine, quantity, status } of candidates) {
    const { start, end, invalid } = recordedWindow(wine);
    quality.totalBottles += quantity;
    if (invalid) quality.winesWithInvalidWindow += 1;
    if (start === null && end === null) {
      quality.winesWithoutWindow += 1;
      quality.bottlesWithoutWindow += quantity;
    } else if (start === null || end === null) {
      quality.bottlesWithPartialWindow += quantity;
    }
    if (!locationOf(wine)) quality.bottlesWithoutLocation += quantity;
    if (wine.purchasePrice === undefined || !Number.isFinite(wine.purchasePrice)) {
      quality.bottlesWithoutPurchasePrice += quantity;
    }
    if (wine.isOpen) quality.winesMarkedOpen += 1;
    if (status === 'ready' || status === 'drink-soon') quality.bottlesReadyOrDrinkSoon += quantity;
    if (status === 'past') quality.bottlesPastWindow += quantity;
    if (status === 'resting') quality.bottlesResting += quantity;
  }
  return quality;
}

// ---------------------------------------------------------------------------
// The pick
// ---------------------------------------------------------------------------

export function rankTonight(wines: readonly Wine[], options: TonightOptions = {}): TonightResult {
  const now = options.now ?? new Date();
  const excludeIds = new Set(options.excludeIds ?? []);
  const preference = options.preference ?? null;
  const runnerUpCount = options.runnerUpCount ?? 3;
  const alertCount = options.alertCount ?? 5;

  // Rows with no bottles are history, not cellar. They never rank,
  // alert, or count toward the setup threshold.
  const candidates = wines
    .filter((wine) => bottleCount(wine) > 0)
    .map((wine) => buildCandidate(wine, classifyTonightWindow(wine, now), now));

  const base: TonightBase = {
    dataQuality: buildDataQuality(candidates),
    alerts: buildAlerts(candidates, alertCount, now),
    evaluatedAt: now,
  };

  if (candidates.length === 0) {
    return { ...base, kind: 'empty', pick: null, runnersUp: [], rerollOptions: [] };
  }
  if (base.dataQuality.totalBottles < TONIGHT_MIN_BOTTLES) {
    return {
      ...base,
      kind: 'setup',
      pick: null,
      runnersUp: [],
      rerollOptions: [],
      bottlesToGo: TONIGHT_MIN_BOTTLES - base.dataQuality.totalBottles,
    };
  }
  if (candidates.every((c) => c.status === 'resting')) {
    const closestToReady = [...candidates].sort((a, b) => {
      const start = nullsLast(recordedWindow(a.wine).start, recordedWindow(b.wine).start);
      return start !== 0 ? start : compareCandidates(a, b, null);
    })[0];
    return { ...base, kind: 'resting', pick: null, runnersUp: [], rerollOptions: [], closestToReady };
  }

  const eligible = candidates.filter((c) => c.status !== 'resting' && !excludeIds.has(c.wine.id));
  const ranked = eligible
    .filter((c) => matchesPreference(c, preference))
    .sort((a, b) => compareCandidates(a, b, preference));

  if (ranked.length === 0) {
    return { ...base, kind: 'exhausted', pick: null, runnersUp: [], rerollOptions: [], preference };
  }

  const [pick, ...rest] = ranked;
  // Chips come from what is actually left after this pick and everything
  // shown before it, across all preferences, not just the current one.
  const remaining = eligible.filter((c) => c.wine.id !== pick.wine.id);
  const rerollOptions = REROLL_OPTIONS.filter((option) =>
    remaining.some((c) => matchesPreference(c, option.id)),
  );

  return {
    ...base,
    kind: 'pick',
    pick,
    runnersUp: rest.slice(0, runnerUpCount),
    rerollOptions,
    canReroll: remaining.length > 0,
  };
}
