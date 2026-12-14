export const GENERATED_PROTECTED_PASSPHRASE_WORDS = Object.freeze([
  'amber',
  'anchor',
  'apple',
  'apron',
  'atlas',
  'bamboo',
  'beacon',
  'birch',
  'bison',
  'breeze',
  'bronze',
  'cactus',
  'canyon',
  'cedar',
  'cinder',
  'cobalt',
  'comet',
  'coral',
  'crane',
  'dawn',
  'delta',
  'drift',
  'ember',
  'falcon',
  'fern',
  'fjord',
  'flame',
  'flint',
  'forest',
  'frost',
  'glade',
  'granite',
  'harbor',
  'hazel',
  'heron',
  'island',
  'ivory',
  'jasper',
  'juniper',
  'lagoon',
  'larch',
  'laurel',
  'maple',
  'marble',
  'meadow',
  'meteor',
  'moss',
  'nebula',
  'oasis',
  'ocean',
  'onyx',
  'orchid',
  'otter',
  'pebble',
  'pine',
  'quartz',
  'raven',
  'reef',
  'river',
  'sable',
  'spruce',
  'stone',
  'summit',
  'willow',
]);

export const GENERATED_PROTECTED_PASSPHRASE_WORD_COUNT = 14;

export function generateProtectedPassphrase(
  randomBytes: (length: number) => Uint8Array = secureRandomBytes
): string {
  if (GENERATED_PROTECTED_PASSPHRASE_WORDS.length !== 64) {
    throw new Error('Generated passphrase word list is misconfigured.');
  }
  const random = randomBytes(GENERATED_PROTECTED_PASSPHRASE_WORD_COUNT);
  if (
    !(random instanceof Uint8Array) ||
    random.byteLength !== GENERATED_PROTECTED_PASSPHRASE_WORD_COUNT
  ) {
    throw new Error('Secure randomness failed while generating a passphrase.');
  }
  return [...random].map((byte) => GENERATED_PROTECTED_PASSPHRASE_WORDS[byte % 64]).join('-');
}

function secureRandomBytes(length: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(length));
}
