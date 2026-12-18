/**
 * Pure-TypeScript OpenAI CLIP byte-level BPE tokenizer.
 *
 * Parses HuggingFace `tokenizer.json` (`model.vocab` + `model.merges`) and
 * encodes text into fixed-length `[1, 77]` `BigInt64Array` token IDs.
 */

const CLIP_CONTEXT_LENGTH = 77;
const SOT_TOKEN = 49406;
const EOT_TOKEN = 49407;

function buildBytesToUnicode(): Map<number, string> {
  const bs: number[] = [];
  for (let b = 33; b <= 126; b++) bs.push(b);
  for (let b = 161; b <= 172; b++) bs.push(b);
  for (let b = 174; b <= 255; b++) bs.push(b);
  const cs = [...bs];
  let n = 0;
  for (let b = 0; b < 256; b++) {
    if (!bs.includes(b)) {
      bs.push(b);
      cs.push(256 + n);
      n++;
    }
  }
  const map = new Map<number, string>();
  for (let i = 0; i < bs.length; i++) {
    map.set(bs[i], String.fromCharCode(cs[i]));
  }
  return map;
}

const BYTE_ENCODER = buildBytesToUnicode();
const TOKEN_PATTERN = /<\|startoftext\|>|<\|endoftext\|>|'s|'t|'re|'ve|'m|'ll|'d|[a-zA-Z]+|[0-9]+|[^\s\na-zA-Z0-9]+/gi;

function utf8Bytes(str: string): number[] {
  if (typeof TextEncoder !== 'undefined') {
    return Array.from(new TextEncoder().encode(str));
  }
  const out: number[] = [];
  for (let i = 0; i < str.length; i++) {
    let c = str.charCodeAt(i);
    if (c < 0x80) out.push(c);
    else if (c < 0x800) {
      out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
    } else {
      out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    }
  }
  return out;
}

export type ClipTokenizer = {
  encode: (text: string, contextLength?: number) => BigInt64Array;
};

export function createClipTokenizer(tokenizerJsonText: string): ClipTokenizer {
  const parsed = JSON.parse(tokenizerJsonText);
  const vocab: Record<string, number> = parsed?.model?.vocab ?? {};
  const rawMerges: string[] = parsed?.model?.merges ?? [];

  const bpeRanks = new Map<string, number>();
  for (let i = 0; i < rawMerges.length; i++) {
    bpeRanks.set(rawMerges[i], i);
  }
  const cache = new Map<string, string[]>();

  function bpe(token: string): string[] {
    const cached = cache.get(token);
    if (cached) return cached;
    if (token.length === 0) return [];

    let word = Array.from(token);
    word[word.length - 1] = `${word[word.length - 1]}</w>`;

    while (word.length > 1) {
      let bestRank = Infinity;
      let bestA = '';
      let bestB = '';
      for (let i = 0; i < word.length - 1; i++) {
        const pairKey = `${word[i]} ${word[i + 1]}`;
        const rank = bpeRanks.get(pairKey);
        if (rank !== undefined && rank < bestRank) {
          bestRank = rank;
          bestA = word[i];
          bestB = word[i + 1];
        }
      }
      if (bestRank === Infinity) break;

      const next: string[] = [];
      let i = 0;
      while (i < word.length) {
        if (i < word.length - 1 && word[i] === bestA && word[i + 1] === bestB) {
          next.push(bestA + bestB);
          i += 2;
        } else {
          next.push(word[i]);
          i += 1;
        }
      }
      word = next;
    }

    cache.set(token, word);
    return word;
  }

  return {
    encode(text: string, contextLength = CLIP_CONTEXT_LENGTH): BigInt64Array {
      const cleaned = text.trim().replace(/\s+/g, ' ').toLowerCase();
      const ids: number[] = [SOT_TOKEN];
      const matches = cleaned.match(TOKEN_PATTERN) ?? [];
      for (const m of matches) {
        const encoded = utf8Bytes(m)
          .map(b => BYTE_ENCODER.get(b) ?? '')
          .join('');
        for (const sub of bpe(encoded)) {
          const id = vocab[sub];
          if (id !== undefined) {
            ids.push(id);
            if (ids.length >= contextLength - 1) break;
          }
        }
        if (ids.length >= contextLength - 1) break;
      }
      ids.push(EOT_TOKEN);

      const out = new BigInt64Array(contextLength);
      for (let i = 0; i < contextLength; i++) {
        // CLIP text_model_int8 pads remaining positions with EOT (49407)
        out[i] = BigInt(i < ids.length ? ids[i] : EOT_TOKEN);
      }
      return out;
    },
  };
}
