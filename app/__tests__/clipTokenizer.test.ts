import fs from 'fs';
import path from 'path';
import { createClipTokenizer } from '../src/ml/clipTokenizer';

describe('clipTokenizer', () => {
  const tokPath = path.resolve(
    __dirname,
    '../android/app/src/main/assets/models/clip_tokenizer.json',
  );
  const raw = fs.readFileSync(tokPath, 'utf8');
  const tokenizer = createClipTokenizer(raw);

  it('encodes text with SOT, BPE tokens, and EOT padding to length 77', () => {
    const ids = tokenizer.encode('a photo of a sunset over the ocean');
    expect(ids).toHaveLength(77);
    expect(ids[0]).toBe(49406n); // <|startoftext|>
    expect(ids[1]).toBe(320n);   // 'a</w>'
    expect(ids[2]).toBe(1125n);  // 'photo</w>'
    expect(ids[76]).toBe(49407n); // <|endoftext|> pad
  });

  it('handles empty and punctuation-heavy queries cleanly', () => {
    const ids = tokenizer.encode('   ');
    expect(ids).toHaveLength(77);
    expect(ids[0]).toBe(49406n);
    expect(ids[1]).toBe(49407n);
  });
});
