/**
 * Intelligent query parser for on-device gallery search:
 * - Natural-language date ranges ("december 2025", "december 23", "last week")
 * - Synonym expansion ("happy" <-> "smile", "eating" <-> "food", "marriage" <-> "wedding")
 * - Multi-token AND intersection ("sad biranchi", "biranchi and bhabani")
 */

export type DateRange = { startMs: number; endMs: number };

const MONTHS: Record<string, number> = {
  january: 0, jan: 0,
  february: 1, feb: 1,
  march: 2, mar: 2,
  april: 3, apr: 3,
  may: 4,
  june: 5, jun: 5,
  july: 6, jul: 6,
  august: 7, aug: 7,
  september: 8, sep: 8, sept: 8,
  october: 9, oct: 9,
  november: 10, nov: 10,
  december: 11, dec: 11,
};

const STOP_WORDS = new Set([
  'and', 'with', 'in', 'on', 'at', 'of', 'the', 'a', 'an', 'for', 'from', 'to', 'photos', 'photo', 'pictures', 'pic',
]);

const SYNONYM_GROUPS: string[][] = [
  ['happy', 'smile', 'smiling', 'laugh', 'laughing', 'joy', 'cheerful'],
  ['sad', 'crying', 'unhappy', 'upset', 'tears'],
  ['surprise', 'surprised', 'shocked', 'amazed'],
  ['anger', 'angry', 'mad'],
  ['dog', 'dogs', 'puppy', 'puppies'],
  ['cat', 'cats', 'kitten', 'kittens'],
  ['bird', 'birds'],
  ['food', 'eating', 'meal', 'dinner', 'lunch', 'breakfast', 'restaurant'],
  ['birthday', 'cake', 'celebration', 'party'],
  ['marriage', 'wedding', 'bride', 'groom'],
  ['dancing', 'dance', 'party', 'stage'],
  ['nature', 'mountain', 'forest', 'beach', 'sea', 'sunset', 'landscape'],
  ['flower', 'flowers', 'rose', 'roses', 'plant', 'plants'],
  ['night', 'dark', 'evening'],
  ['documents', 'document', 'doc', 'docs', 'receipt', 'receipts', 'bill', 'invoice'],
  ['screenshots', 'screenshot'],
];

const SYNONYM_MAP = new Map<string, string[]>();
for (const group of SYNONYM_GROUPS) {
  for (const word of group) {
    SYNONYM_MAP.set(word, group);
  }
}

export function expandTokenSynonyms(token: string): string[] {
  const t = token.toLowerCase().trim();
  return SYNONYM_MAP.get(t) || [t];
}

export function extractDateRange(
  query: string,
  nowMs: number = Date.now(),
): { dateRange: DateRange | null; remainingQuery: string } {
  let q = ` ${query.toLowerCase().trim()} `;
  const now = new Date(nowMs);
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const endOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999).getTime();

  let dateRange: DateRange | null = null;
  const consume = (pattern: RegExp, range: DateRange) => {
    if (dateRange) return;
    if (pattern.test(q)) {
      dateRange = range;
      q = q.replace(pattern, ' ');
    }
  };

  consume(/\btoday\b/, { startMs: startOfDay(now), endMs: endOfDay(now) });
  const yest = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  consume(/\byesterday\b/, { startMs: startOfDay(yest), endMs: endOfDay(yest) });

  // Last week: 7..14 days ago (or past 7 days)
  consume(/\blast\s+week\b/, {
    startMs: nowMs - 14 * 86400_000,
    endMs: nowMs,
  });
  consume(/\bthis\s+week\b/, {
    startMs: nowMs - 7 * 86400_000,
    endMs: nowMs,
  });
  consume(/\blast\s+month\b/, {
    startMs: new Date(now.getFullYear(), now.getMonth() - 1, 1).getTime(),
    endMs: new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999).getTime(),
  });
  consume(/\bthis\s+month\b/, {
    startMs: new Date(now.getFullYear(), now.getMonth(), 1).getTime(),
    endMs: endOfDay(now),
  });
  consume(/\blast\s+year\b/, {
    startMs: new Date(now.getFullYear() - 1, 0, 1).getTime(),
    endMs: new Date(now.getFullYear() - 1, 11, 31, 23, 59, 59, 999).getTime(),
  });
  consume(/\bthis\s+year\b/, {
    startMs: new Date(now.getFullYear(), 0, 1).getTime(),
    endMs: endOfDay(now),
  });

  // Month + Year: e.g. "december 2025" or "dec 2025"
  if (!dateRange) {
    const mYear = q.match(/\b([a-z]{3,9})\s+(20\d{2})\b/);
    if (mYear && MONTHS[mYear[1]] !== undefined) {
      const m = MONTHS[mYear[1]];
      const y = Number(mYear[2]);
      dateRange = {
        startMs: new Date(y, m, 1).getTime(),
        endMs: new Date(y, m + 1, 0, 23, 59, 59, 999).getTime(),
      };
      q = q.replace(mYear[0], ' ');
    }
  }

  // Month + Day: e.g. "december 23" or "dec 23"
  if (!dateRange) {
    const mDay = q.match(/\b([a-z]{3,9})\s+(\d{1,2})\b/);
    if (mDay && MONTHS[mDay[1]] !== undefined) {
      const m = MONTHS[mDay[1]];
      const d = Number(mDay[2]);
      const y = now.getFullYear();
      if (d >= 1 && d <= 31) {
        dateRange = {
          startMs: new Date(y, m, d, 0, 0, 0, 0).getTime(),
          endMs: new Date(y, m, d, 23, 59, 59, 999).getTime(),
        };
        q = q.replace(mDay[0], ' ');
      }
    }
  }

  // Standalone month name
  if (!dateRange) {
    const mOnly = q.match(/\b(january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sep|sept|october|oct|november|nov|december|dec)\b/);
    if (mOnly && MONTHS[mOnly[1]] !== undefined) {
      const m = MONTHS[mOnly[1]];
      const y = now.getFullYear();
      dateRange = {
        startMs: new Date(y, m, 1).getTime(),
        endMs: new Date(y, m + 1, 0, 23, 59, 59, 999).getTime(),
      };
      q = q.replace(mOnly[0], ' ');
    }
  }

  // Standalone year (20xx)
  if (!dateRange) {
    const yOnly = q.match(/\b(20\d{2})\b/);
    if (yOnly) {
      const y = Number(yOnly[1]);
      dateRange = {
        startMs: new Date(y, 0, 1).getTime(),
        endMs: new Date(y, 11, 31, 23, 59, 59, 999).getTime(),
      };
      q = q.replace(yOnly[0], ' ');
    }
  }

  return { dateRange, remainingQuery: q.trim() };
}

export function parseSearchQuery(
  query: string,
  nowMs: number = Date.now(),
): {
  dateRange: DateRange | null;
  tokenGroups: string[][];
  mediaTypeFilter: 'image' | 'video' | null;
} {
  let working = query;
  let mediaTypeFilter: 'image' | 'video' | null = null;
  if (/\b(?:type:video|videos?)\b/i.test(working)) {
    mediaTypeFilter = 'video';
    working = working.replace(/\b(?:type:video|videos?)\b/gi, ' ');
  } else if (/\b(?:type:photo|type:image)\b/i.test(working)) {
    mediaTypeFilter = 'image';
    working = working.replace(/\b(?:type:photo|type:image)\b/gi, ' ');
  }
  // Support `city:mumbai`, `in:goa`, `camera:pixel` by turning them into normal search tokens.
  working = working.replace(/\b(?:city|in|camera|lens):([^\s]+)/gi, '$1');

  const { dateRange, remainingQuery } = extractDateRange(working, nowMs);
  const rawTokens = remainingQuery
    .split(/\s+/)
    .map(t => t.replace(/[^\w]/g, '').trim())
    .filter(t => t.length > 0 && !STOP_WORDS.has(t));
  const tokenGroups = rawTokens.map(expandTokenSynonyms);
  return { dateRange, tokenGroups, mediaTypeFilter };
}
