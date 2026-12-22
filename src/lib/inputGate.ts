/**
 * Finds text that is certainly not an idea ("hii", "test", "asdfgh", only emoji), so no AI call is spent on it and
 * nobody is asked coding questions about it. Everything uncertain passes, even one word like "chess": the AI judges
 * that. A refused real idea is worse than an AI call too many, so add a rule or word only if it can never be an idea.
 *
 * The same file is in api/_lib (server) and src/lib (desktop app, which can call AI providers itself). Change both:
 * tests/security/input-gate.test.ts fails when they differ.
 */

export type InputGateReason = 'empty' | 'no_letters' | 'greeting' | 'test_text' | 'keyboard_mash';
export type InputGateResult = { ok: true } | { ok: false; reason: InputGateReason };

/** Letters from other alphabets that look like Latin ones. Used only to compare, never changes the user's text. */
const LOOKALIKES: Record<string, string> = {
  а: 'a', в: 'b', е: 'e', һ: 'h', н: 'h', і: 'i', ј: 'j', к: 'k', м: 'm', о: 'o', р: 'p', с: 'c', ѕ: 's', т: 't', у: 'y', х: 'x',
  α: 'a', ε: 'e', ι: 'i', κ: 'k', ο: 'o', ρ: 'p', τ: 't', υ: 'u',
  ı: 'i', ɡ: 'g', ʜ: 'h', ɪ: 'i',
};

/** Hidden characters, letter styles (ｈｉｉ), accents and look-alikes removed; lower case. */
function fold(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, '')
    .replace(/(?!\s)\p{Cc}/gu, '') // control characters, not line breaks
    .toLowerCase()
    .normalize('NFD')
    .replace(/(?=\p{M})\p{Script=Inherited}|[\u0483-\u0489]/gu, '') // accents, strokes and circles on any letter
    .normalize('NFC')
    .replace(/[\u0131\u0261\u026a\u029c\u0370-\u04ff]/g, (letter) => LOOKALIKES[letter] ?? letter);
}

/** "hiiii" -> "hi". The word lists go through the same step, so "hello" is compared as "helo". */
const squeeze = (word: string) => word.replace(/(.)\1+/gu, '$1');

/** A hyphen or apostrophe between letters belongs to the word: "hi-fi" is not "hi", "what's" is "whats". */
const wordsOf = (folded: string) => folded.replace(/(\p{L})['’-](?=\p{L})/gu, '$1').match(/\p{L}[\p{L}\p{M}]*/gu) ?? [];

const phraseSet = (phrases: string[]) => new Set(phrases.map((phrase) => wordsOf(fold(phrase)).map(squeeze).join(' ')));

const GREETINGS = phraseSet([
  'hi', 'hello', 'hey', 'heya', 'hiya', 'yo', 'sup', 'wassup', "what's up", 'howdy', 'greetings', 'good morning',
  'good afternoon', 'good evening', 'good night', 'how are you', 'how are you doing', 'how are u', 'how r u', "how's it going",
  'nice to meet you', 'thanks', 'thank you', 'thx', 'ty', 'bye', 'goodbye', 'ok', 'okay', 'k', 'yes', 'yep', 'no', 'nope',
  'lol', 'lmao', 'ha', 'haha', 'hehe', 'hmm', 'idk', 'hlo', 'hy', 'hru', 'wyd', 'hw r u', 'how r you', 'gud morning', 'gud night',
  // Other languages
  'namaste', 'namaskar', 'ram ram', 'sat sri akal', 'kaise ho', 'kaise ho aap', 'aap kaise ho', 'kya kar rahe ho', 'kya haal hai', 'kem cho', 'नमस्ते', 'नमस्कार', 'हाय', 'हेलो', 'हैलो', 'कैसे हो',
  'hola', 'buenos dias', 'como estas', 'olá', 'bonjour', 'salut', 'hallo', 'guten tag', 'guten morgen', 'ciao', 'merhaba',
  'salam', 'salaam', 'assalamualaikum', 'assalamu alaikum', 'سلام', 'مرحبا', 'السلام عليكم',
  'привет', 'здравствуйте', '你好', '您好', 'こんにちは', '안녕', '안녕하세요',
]);

/** Said together with a greeting ("hey bro"). On their own they are not refused. */
const ADDRESSEES = phraseSet(['there', 'all', 'everyone', 'guys', 'friend', 'bro', 'buddy', 'dude', 'mate', 'sir', 'bhai', 'bhaiya', 'didi', 'yaar', 'ji', 'team', 'bedrock']);

const TEST_WORDS = phraseSet(['test', 'testing', 'tests', 'тест', 'abc', 'abcd', 'foo', 'foo bar', 'foobar', 'blah', 'bla', 'asd', 'qwe', 'zxc']);

const LONGEST_PHRASE = 4;
const KEYBOARD_ROWS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'];

/** "asdf", "poiuy", "asdqwe": made only of three or more neighbouring keys in a row, left to right or back. */
function isKeyboardRun(word: string): boolean {
  if (word.length < 4) return false;
  const place = (letter: string) => {
    const row = KEYBOARD_ROWS.findIndex((keys) => keys.includes(letter));
    return row < 0 ? NaN : row * 100 + KEYBOARD_ROWS[row].indexOf(letter);
  };
  let start = 0;
  while (start < word.length) {
    const step = place(word[start + 1] ?? '') - place(word[start]);
    if (Math.abs(step) !== 1) return false;
    let end = start + 1;
    while (end + 1 < word.length && place(word[end + 1]) - place(word[end]) === step) end++;
    if (end - start < 2) return false;
    start = end + 1;
  }
  return true;
}

function isMash(word: string): boolean {
  if (word.length >= 4 && squeeze(word).length === 1) return true; // "aaaa"; "DDD" and "AAA" are real terms
  if (/^[b-df-hj-np-tv-xz]{6,}$/.test(word)) return true; // "sdkfjh": six or more letters without a vowel
  return isKeyboardRun(word);
}

function reasonFor(phrase: string): InputGateReason | null {
  if (GREETINGS.has(phrase)) return 'greeting';
  return TEST_WORDS.has(phrase) ? 'test_text' : null;
}

/** What one word is: a listed word, the same word written several times ("hihihi", "testtest"), or key mashing. */
function junkWord(word: string): InputGateReason | null {
  const listed = reasonFor(squeeze(word));
  if (listed) return listed;
  if (isMash(word)) return 'keyboard_mash';
  if (word.length > 40 || word === 'yoyo') return null; // a yo-yo is a thing
  const repeated = /^(.{2,}?)\1+$/u.exec(word);
  return repeated ? reasonFor(squeeze(repeated[1])) : null;
}

/** Refuses the text only when every word in it is junk: "hii can you make a todo app" passes. */
export function checkIdeaInput(text: string): InputGateResult {
  const folded = fold(String(text ?? '')).trim();
  if (!folded) return { ok: false, reason: 'empty' };

  let words: string[] = wordsOf(folded);
  if (words.length === 0) return { ok: false, reason: 'no_letters' };
  if (/^[a-z][\s.!?]*$/.test(folded)) return { ok: false, reason: 'keyboard_mash' }; // one letter; "C++" and "3D" pass
  if (words.length > 1 && words.every((word) => word.length === 1)) words = [words.join('')]; // "h i i"

  const found = new Set<InputGateReason>();
  let addressed = false;
  for (let i = 0; i < words.length; ) {
    let used = 0;
    for (let size = Math.min(LONGEST_PHRASE, words.length - i); size > 1 && !used; size--) {
      const reason = reasonFor(words.slice(i, i + size).map(squeeze).join(' '));
      if (reason) {
        found.add(reason);
        used = size;
      }
    }
    if (!used) {
      const reason = junkWord(words[i]);
      if (reason) found.add(reason);
      else if (ADDRESSEES.has(squeeze(words[i]))) addressed = true;
      else return { ok: true };
      used = 1;
    }
    i += used;
  }

  if (addressed && !found.has('greeting')) return { ok: true };
  return { ok: false, reason: (['greeting', 'test_text', 'keyboard_mash'] as const).find((reason) => found.has(reason))! };
}
