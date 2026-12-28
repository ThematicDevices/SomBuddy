import { describe, it, expect } from 'vitest';
import {
  rankTonight,
  classifyTonightWindow,
  isPreciousLastBottle,
  ownBestRating,
  servingGuidance,
} from './tonight';
import { Wine } from '../types';

// A fixed clock for every case. The module takes `now` as an option, so
// these tests need no fake timers and never depend on the day they run.
const NOW = new Date(2026, 11, 26, 18, 30); // 26 Dec 2026, 6:30pm local

function createMockWine(overrides: Partial<Wine> = {}): Wine {
  return {
    id: 'wine-1',
    producer: 'Test Producer',
    wineName: 'Test Wine',
    vintage: 2020,
    region: 'Napa Valley',
    country: 'USA',
    varietals: [{ varietal: 'Cabernet Sauvignon', percentage: 100 }],
    wineColor: 'red',
    quantity: 2,
    storageLocation: 'Rack B',
    bottleCondition: 'excellent',
    drinkingStatus: 'unknown',
    drinkingWindowStart: 2024,
    drinkingWindowEnd: 2030,
    pairingSuggestions: [],
    isOpen: false,
    tastingNotes: [],
    consumptionHistory: [],
    dateAdded: '2024-01-01T00:00:00Z',
    dateModified: '2024-01-01T00:00:00Z',
    ...overrides,
  };
}

/** Resting filler, so small scenarios clear the six-bottle setup threshold. */
function restingFiller(quantity = 4): Wine {
  return createMockWine({
    id: 'filler-resting',
    producer: 'Filler',
    quantity,
    drinkingWindowStart: 2032,
    drinkingWindowEnd: 2040,
  });
}

describe('classifyTonightWindow', () => {
  it('calls a window ending this year drink-soon, not ready', () => {
    const wine = createMockWine({ drinkingWindowStart: 2022, drinkingWindowEnd: 2026 });
    expect(classifyTonightWindow(wine, NOW)).toBe('drink-soon');
  });

  it('classifies past, resting, ready, and unknown from recorded years only', () => {
    expect(classifyTonightWindow(createMockWine({ drinkingWindowEnd: 2025 }), NOW)).toBe('past');
    expect(
      classifyTonightWindow(createMockWine({ drinkingWindowStart: 2027, drinkingWindowEnd: 2032 }), NOW),
    ).toBe('resting');
    expect(classifyTonightWindow(createMockWine(), NOW)).toBe('ready');
    expect(
      classifyTonightWindow(
        createMockWine({ drinkingWindowStart: undefined, drinkingWindowEnd: undefined }),
        NOW,
      ),
    ).toBe('unknown');
  });

  it('uses a partial window as far as it goes, and no further', () => {
    expect(
      classifyTonightWindow(
        createMockWine({ drinkingWindowStart: undefined, drinkingWindowEnd: 2027 }),
        NOW,
      ),
    ).toBe('drink-soon');
    expect(
      classifyTonightWindow(
        createMockWine({ drinkingWindowStart: 2024, drinkingWindowEnd: undefined }),
        NOW,
      ),
    ).toBe('ready');
  });

  it('treats a start year after the end year as unknown', () => {
    const wine = createMockWine({ drinkingWindowStart: 2030, drinkingWindowEnd: 2024 });
    expect(classifyTonightWindow(wine, NOW)).toBe('unknown');
  });
});

describe('empty and setup states', () => {
  it('returns empty for no wines, and for rows with no bottles left', () => {
    expect(rankTonight([], { now: NOW }).kind).toBe('empty');
    const drunk = rankTonight([createMockWine({ quantity: 0 })], { now: NOW });
    expect(drunk.kind).toBe('empty');
    expect(drunk.dataQuality.totalBottles).toBe(0);
  });

  it('returns setup under six bottles, with the count still needed', () => {
    const result = rankTonight(
      [
        createMockWine({ id: 'a', quantity: 3, drinkingWindowEnd: 2027 }),
        createMockWine({ id: 'b', producer: 'Other', quantity: 2 }),
      ],
      { now: NOW },
    );
    expect(result.kind).toBe('setup');
    if (result.kind === 'setup') expect(result.bottlesToGo).toBe(1);
    expect(result.pick).toBeNull();
    // Alerts still work in setup. A small cellar can still have a closing window.
    expect(result.alerts.map((alert) => alert.wine.id)).toEqual(['a']);
  });

  it('makes a pick at exactly six bottles', () => {
    const result = rankTonight([createMockWine({ quantity: 6 })], { now: NOW });
    expect(result.kind).toBe('pick');
  });
});

describe('missing windows', () => {
  it('picks without inventing a window, and says it is not a readiness call', () => {
    const result = rankTonight(
      [
        createMockWine({
          id: 'findable',
          quantity: 3,
          drinkingWindowStart: undefined,
          drinkingWindowEnd: undefined,
        }),
        createMockWine({
          id: 'lost',
          producer: 'Other',
          quantity: 3,
          storageLocation: undefined,
          drinkingWindowStart: undefined,
          drinkingWindowEnd: undefined,
        }),
      ],
      { now: NOW },
    );
    expect(result.kind).toBe('pick');
    if (result.kind !== 'pick') return;
    // Equal otherwise, so the bottle with a recorded location wins.
    expect(result.pick.wine.id).toBe('findable');
    expect(result.pick.status).toBe('unknown');
    expect(result.pick.reasons[0]).toContain('No drinking window is recorded');
    expect(result.pick.reasons[0]).toContain('not a readiness call');
    expect(result.pick.flags).toContain('No trustworthy drinking window on record.');
    expect(result.dataQuality.bottlesWithoutWindow).toBe(6);
    expect(result.dataQuality.winesWithoutWindow).toBe(2);
    expect(result.dataQuality.bottlesWithoutLocation).toBe(3);
  });

  it('prefers any bottle with a usable window over an unknown one', () => {
    const result = rankTonight(
      [
        createMockWine({ id: 'unknown', quantity: 6, drinkingWindowStart: undefined, drinkingWindowEnd: undefined }),
        createMockWine({ id: 'ready', producer: 'Other', quantity: 2 }),
      ],
      { now: NOW },
    );
    expect(result.kind).toBe('pick');
    if (result.kind === 'pick') expect(result.pick.wine.id).toBe('ready');
  });

  it('counts partial and invalid windows in the data-quality summary', () => {
    const result = rankTonight(
      [
        createMockWine({ id: 'partial', quantity: 2, drinkingWindowStart: undefined, drinkingWindowEnd: 2027 }),
        createMockWine({ id: 'invalid', producer: 'Other', quantity: 2, drinkingWindowStart: 2030, drinkingWindowEnd: 2024 }),
        createMockWine({ id: 'full', producer: 'Third', quantity: 2 }),
      ],
      { now: NOW },
    );
    expect(result.dataQuality.bottlesWithPartialWindow).toBe(2);
    expect(result.dataQuality.winesWithInvalidWindow).toBe(1);
    // The invalid window counts as no window, because Tonight will not trust it.
    expect(result.dataQuality.bottlesWithoutWindow).toBe(2);
  });
});

describe('ranking order', () => {
  it('puts a closing window ahead of a comfortable one, whatever the score', () => {
    const result = rankTonight(
      [
        createMockWine({ id: 'ready-plenty', quantity: 6, drinkingWindowEnd: 2032 }),
        createMockWine({ id: 'soon-next-year', producer: 'B', quantity: 3, drinkingWindowEnd: 2027 }),
        createMockWine({ id: 'soon-this-year', producer: 'C', quantity: 2, drinkingWindowEnd: 2026 }),
      ],
      { now: NOW },
    );
    expect(result.kind).toBe('pick');
    if (result.kind !== 'pick') return;
    // soon-this-year scores 15 + 6 + 3 = 24, soon-next-year 7 + 12 + 3 = 22.
    // ready-plenty scores higher than both and still ranks last, by tier.
    expect(result.pick.wine.id).toBe('soon-this-year');
    expect(result.runnersUp.map((c) => c.wine.id)).toEqual(['soon-next-year', 'ready-plenty']);
    expect(result.pick.reasons[0]).toContain('ends this year, in 2026');
  });

  it('orders alerts by soonest recorded end, so past bottles lead', () => {
    const result = rankTonight(
      [
        createMockWine({ id: 'ends-2027', quantity: 2, drinkingWindowEnd: 2027 }),
        createMockWine({ id: 'ended-2024', producer: 'B', quantity: 2, drinkingWindowStart: 2020, drinkingWindowEnd: 2024 }),
        createMockWine({ id: 'ends-2026', producer: 'C', quantity: 2, drinkingWindowEnd: 2026 }),
      ],
      { now: NOW },
    );
    expect(result.alerts.map((alert) => alert.wine.id)).toEqual(['ended-2024', 'ends-2026', 'ends-2027']);
    expect(result.alerts[0].status).toBe('past');
  });

  it('does not rank on isOpen, because the drink flow never clears it', () => {
    const result = rankTonight(
      [
        createMockWine({ id: 'findable', quantity: 3 }),
        createMockWine({ id: 'marked-open', producer: 'Other', quantity: 3, storageLocation: undefined, isOpen: true }),
      ],
      { now: NOW },
    );
    expect(result.kind).toBe('pick');
    if (result.kind === 'pick') expect(result.pick.wine.id).toBe('findable');
    expect(result.dataQuality.winesMarkedOpen).toBe(1);
  });
});

describe('past its window', () => {
  it('leads the alerts with kind copy and a named backup, while a ready bottle takes the pick', () => {
    const result = rankTonight(
      [
        createMockWine({ id: 'past', producer: 'Old Friend', quantity: 2, drinkingWindowStart: 2019, drinkingWindowEnd: 2024 }),
        createMockWine({ id: 'ready', producer: 'Standby', quantity: 4 }),
      ],
      { now: NOW },
    );
    expect(result.kind).toBe('pick');
    if (result.kind === 'pick') expect(result.pick.wine.id).toBe('ready');
    expect(result.alerts).toHaveLength(1);
    expect(result.alerts[0].backup?.id).toBe('ready');
    expect(result.alerts[0].message).toContain('may still be lovely');
    expect(result.alerts[0].message).toContain('Standby');
  });

  it('still picks a past bottle when nothing else exists, with no backup invented', () => {
    const result = rankTonight(
      [createMockWine({ id: 'past', quantity: 6, drinkingWindowStart: 2018, drinkingWindowEnd: 2023 })],
      { now: NOW },
    );
    expect(result.kind).toBe('pick');
    if (result.kind !== 'pick') return;
    expect(result.pick.status).toBe('past');
    expect(result.pick.flags).toContain('Past its recorded window. Have a backup in mind.');
    expect(result.alerts[0].backup).toBeNull();
    expect(result.alerts[0].message).toContain('nothing in the cellar is recorded as ready');
  });
});

describe('the last precious bottle', () => {
  it('defines precious from the last bottle plus price paid or the owner rating', () => {
    expect(isPreciousLastBottle(createMockWine({ quantity: 1, purchasePrice: 100 }))).toBe(true);
    expect(isPreciousLastBottle(createMockWine({ quantity: 1, purchasePrice: 99 }))).toBe(false);
    expect(isPreciousLastBottle(createMockWine({ quantity: 2, purchasePrice: 500 }))).toBe(false);
    expect(
      isPreciousLastBottle(
        createMockWine({ quantity: 1, tastingNotes: [{ id: 'n', date: '2026-01-01', notes: 'Singing', rating: 4.5 }] }),
      ),
    ).toBe(true);
    // personalRating as points out of 100, and an ambiguous value ignored.
    expect(isPreciousLastBottle(createMockWine({ quantity: 1, personalRating: 92 }))).toBe(true);
    expect(ownBestRating(createMockWine({ personalRating: 20 }))).toBeNull();
    expect(isPreciousLastBottle(createMockWine({ quantity: 1 }))).toBe(false);
  });

  it('does not push it casually, and flags it when it appears', () => {
    const result = rankTonight(
      [
        createMockWine({ id: 'precious', producer: 'Splurge', quantity: 1, purchasePrice: 180 }),
        createMockWine({ id: 'ordinary', producer: 'Ordinary', quantity: 2, purchasePrice: 35 }),
        restingFiller(4),
      ],
      { now: NOW },
    );
    expect(result.kind).toBe('pick');
    if (result.kind !== 'pick') return;
    expect(result.pick.wine.id).toBe('ordinary');
    expect(result.runnersUp[0].wine.id).toBe('precious');
    expect(result.runnersUp[0].flags[0]).toContain('Your only bottle, and you paid $180');
    expect(result.runnersUp[0].flags[0]).toContain('Open it on purpose');
  });

  it('still surfaces it when its window is closing, because saving it longer is worse', () => {
    const result = rankTonight(
      [
        createMockWine({ id: 'precious-soon', producer: 'Splurge', quantity: 1, purchasePrice: 180, drinkingWindowEnd: 2027 }),
        createMockWine({ id: 'ordinary', producer: 'Ordinary', quantity: 2, purchasePrice: 35 }),
        restingFiller(4),
      ],
      { now: NOW },
    );
    expect(result.kind).toBe('pick');
    if (result.kind !== 'pick') return;
    expect(result.pick.wine.id).toBe('precious-soon');
    expect(result.pick.isPrecious).toBe(true);
    expect(result.pick.flags[0]).toContain('Your only bottle');
  });

  it('flags an only bottle with no price or rating without calling it precious', () => {
    const result = rankTonight(
      [createMockWine({ id: 'solo', quantity: 1 }), restingFiller(5)],
      { now: NOW },
    );
    expect(result.kind).toBe('pick');
    if (result.kind !== 'pick') return;
    expect(result.pick.isPrecious).toBe(false);
    expect(result.pick.flags[0]).toContain('No price or rating on record');
  });
});

describe('everything resting', () => {
  it('returns resting with the earliest window start, labeled least-bad', () => {
    const result = rankTonight(
      [
        createMockWine({ id: 'starts-2030', quantity: 3, drinkingWindowStart: 2030, drinkingWindowEnd: 2038 }),
        createMockWine({ id: 'starts-2028', producer: 'Other', quantity: 3, drinkingWindowStart: 2028, drinkingWindowEnd: 2035 }),
      ],
      { now: NOW },
    );
    expect(result.kind).toBe('resting');
    if (result.kind !== 'resting') return;
    expect(result.pick).toBeNull();
    expect(result.closestToReady.wine.id).toBe('starts-2028');
    expect(result.closestToReady.flags).toContain(
      'Still resting. This is the least-bad option, not a ready one.',
    );
    expect(result.dataQuality.bottlesResting).toBe(6);
  });

  it('never picks a resting bottle while an unknown one exists', () => {
    const result = rankTonight(
      [
        createMockWine({ id: 'unknown', quantity: 2, drinkingWindowStart: undefined, drinkingWindowEnd: undefined }),
        restingFiller(4),
      ],
      { now: NOW },
    );
    expect(result.kind).toBe('pick');
    if (result.kind === 'pick') expect(result.pick.wine.id).toBe('unknown');
  });
});

describe('re-rolls', () => {
  const cellar = [
    createMockWine({ id: 'first', quantity: 4, purchasePrice: 60 }),
    createMockWine({ id: 'second', producer: 'B', quantity: 3, purchasePrice: 30, vintage: 2015 }),
    createMockWine({ id: 'third', producer: 'C', quantity: 2, purchasePrice: 150 }),
  ];

  it('never repeats a bottle shown this session', () => {
    const first = rankTonight(cellar, { now: NOW });
    expect(first.kind).toBe('pick');
    if (first.kind !== 'pick') return;
    const second = rankTonight(cellar, { now: NOW, excludeIds: [first.pick.wine.id] });
    expect(second.kind).toBe('pick');
    if (second.kind === 'pick') expect(second.pick.wine.id).not.toBe(first.pick.wine.id);
  });

  it('returns exhausted when everything eligible has been shown', () => {
    const result = rankTonight(cellar, { now: NOW, excludeIds: ['first', 'second', 'third'] });
    expect(result.kind).toBe('exhausted');
  });

  it('honors Save the good stuff by price paid, cheapest first', () => {
    const result = rankTonight(cellar, { now: NOW, preference: 'save-the-good-stuff' });
    expect(result.kind).toBe('pick');
    if (result.kind !== 'pick') return;
    expect(result.pick.wine.id).toBe('second'); // $30, ahead of the higher-scoring $60
    expect(result.runnersUp.map((c) => c.wine.id)).toEqual(['first']); // $150 filtered out
  });

  it('honors Older by recorded vintage inside the tier', () => {
    const result = rankTonight(cellar, { now: NOW, preference: 'older' });
    expect(result.kind).toBe('pick');
    if (result.kind === 'pick') expect(result.pick.wine.id).toBe('second'); // 2015
  });

  it('only offers chips a remaining bottle can satisfy', () => {
    const result = rankTonight(cellar, { now: NOW });
    expect(result.kind).toBe('pick');
    if (result.kind !== 'pick') return;
    const chips = result.rerollOptions.map((option) => option.id);
    // All reds, so no white, rosé, or sparkling chip. The pick holds four
    // bottles and three remain elsewhere, so plenty survives.
    expect(chips).not.toContain('white-rose-sparkling');
    expect(chips).toContain('plenty');
    expect(chips).toContain('save-the-good-stuff');
    expect(result.canReroll).toBe(true);
  });

  it('returns exhausted, naming the preference, when a chip runs dry', () => {
    const result = rankTonight(cellar, { now: NOW, preference: 'white-rose-sparkling' });
    expect(result.kind).toBe('exhausted');
    if (result.kind === 'exhausted') expect(result.preference).toBe('white-rose-sparkling');
  });
});

describe('serving guidance', () => {
  it('comes from wine type alone and says so', () => {
    const guidance = servingGuidance(createMockWine({ wineColor: 'red' }), NOW);
    expect(guidance.decantMinutes).toEqual([30, 60]);
    expect(guidance.basis).toBe('General guidance by wine type, not this bottle');
    expect(guidance.lateNightNote).toBeNull(); // 6:30pm
  });

  it('flags a long decant late at night, and leaves whites alone', () => {
    const late = new Date(2026, 11, 26, 20, 40);
    expect(servingGuidance(createMockWine({ wineColor: 'red' }), late).lateNightNote).toContain('after 8pm');
    expect(servingGuidance(createMockWine({ wineColor: 'white' }), late).lateNightNote).toBeNull();
    expect(servingGuidance(createMockWine({ wineColor: 'white' }), late).decantMinutes).toBeNull();
  });
});

describe('determinism', () => {
  it('gives the same order for the same cellar, whatever order the rows arrive in', () => {
    const cellar = [
      createMockWine({ id: 'a', producer: 'Alpha', quantity: 2, drinkingWindowEnd: 2027 }),
      createMockWine({ id: 'b', producer: 'Beta', quantity: 2, drinkingWindowEnd: 2027 }),
      createMockWine({ id: 'c', producer: 'Gamma', quantity: 3 }),
      createMockWine({ id: 'd', producer: 'Delta', quantity: 1, purchasePrice: 200 }),
      restingFiller(3),
    ];
    const forward = rankTonight(cellar, { now: NOW });
    const reversed = rankTonight([...cellar].reverse(), { now: NOW });
    expect(reversed).toEqual(forward);
    expect(rankTonight(cellar, { now: NOW })).toEqual(forward);
    // Alpha and Beta tie on every score input, so the name decides, always.
    if (forward.kind === 'pick') expect(forward.pick.wine.id).toBe('a');
  });
});
