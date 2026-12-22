// "hii" used to reach the AI and came back as coding questions. The gate stops certain junk before any AI call.
// It must also never refuse a real idea, however short: those cases matter as much as the junk.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkIdeaInput } from '../../api/_lib/inputGate';
import { EVAL_CASES } from '../../api/_lib/__eval__/cases';

const reasonOf = (text: string) => {
  const result = checkIdeaInput(text);
  return result.ok ? 'passes' : result.reason;
};
const LIMIT = 4000; // INPUT_LIMITS.idea

describe('input gate: junk is refused', () => {
  it.each([
    'hi', 'hii', 'hiiiiiiii', 'HII', 'Hii!!!', 'hii 👋', '👋🏽 hii ❤️', 'hii hii hii', 'hihihi', 'h i i', 'h.i.i', 'h-i-i', 'hi 123',
    'hello', 'helloooo', 'hey there', 'hey bro', 'hello bedrock', 'good morning', 'how are you?', "what's up", 'ok', 'thanks!', 'lol', 'hahaha',
    'hello there, how are you doing', 'namaste', 'नमस्ते', 'kaise ho bhai', 'hii bhaiya', 'hlo', 'hii hw r u', 'ram ram', 'hola', '¡Hola!', 'olá', 'مرحبا', 'السلام عليكم', 'привет', '你好', '안녕하세요',
  ])('greeting: %s', (text) => expect(reasonOf(text)).toBe('greeting'));

  it.each(['test', 'TEST', 'testing', 'testing 123', 'test test', 'testtest', 't e s t', 'abc123', 'foo bar', 'blah blah blah', 'asd'])(
    'test text: %s', (text) => expect(reasonOf(text)).toBe('test_text'));

  it.each(['asdf', 'asdfgh', 'asdfasdf', 'qwerty', 'qwertyuiop asdfghjkl', 'poiuy', 'hjkhjk', 'aaaaaaa', 'sdkfjhskdjfh', 'x', 'jkljkl'])(
    'keyboard mash: %s', (text) => expect(reasonOf(text)).toBe('keyboard_mash'));

  it.each(['12345', '...', '????', '👍👍', '2+2=', '❤️', '-_-'])('no letters: %s', (text) => expect(reasonOf(text)).toBe('no_letters'));

  it.each([['nothing', ''], ['spaces', '   '], ['line breaks', '\n\t\r\n'], ['hidden characters', '\u200b\u2060\ufeff\u3164']])(
    'empty: %s', (_name, text) => expect(reasonOf(text)).toBe('empty'));
});

describe('input gate: tricks do not get junk through', () => {
  it.each([
    ['zero-width space', 'h\u200bi\u200bi'],
    ['zero-width joiner', 'h\u200di\u200ci'],
    ['soft hyphen', 'h\u00adii'],
    ['direction override', '\u202ehii\u202c'],
    ['hidden tag characters', 'hii\u{E0061}\u{E0062}'],
    ['control character', 'h\u0001ii'],
    ['circles around letters', 'h\u20ddi\u20dd'],
    ['Cyrillic number sign', 'h\u0489i\u0489'],
    ['Hangul filler', 'hii\u3164'],
    ['Cyrillic look-alikes', 'h\u0456\u0456'],
    ['capital Cyrillic look-alikes', '\u041d\u0406'],
    ['full-width letters', '\uff48\uff49\uff49'],
    ['styled letters', '\u{1d421}\u{1d422}\u{1d422}'],
    ['stacked accents', 'h\u0337i\u0337i\u0337'],
    ['spaces up to the limit', 'hii'.padEnd(LIMIT)],
    ['line breaks up to the limit', 'hii'.padEnd(LIMIT, '\n')],
    ['punctuation up to the limit', 'hii'.padEnd(LIMIT, '. ')],
    ['repeated up to the limit', 'hii '.repeat(LIMIT / 4)],
    ['all kinds of junk together', 'hii test asdf 123 👋'],
  ])('%s', (_name, text) => expect(reasonOf(text)).toBe('greeting'));
});

describe('input gate: real ideas pass', () => {
  it.each([
    'chess', 'todo app', 'logo for my cafe', 'build me an app', 'portfolio website', 'crm', 'CRM', 'DDD', 'api', 'GDPR', 'html css', 'C++', 'C#', '3D', 'k8s', 'web3', 'IoT',
    'hii can you make me a todo app', 'Hi, I need a website for my bakery', 'ok so an app for dog walking', 'thanks for the logo, now a banner',
    'a chatbot that says hi to customers', 'hi-fi music player', 'hi-fi', 'yo-yo', 'yo-yo shop', 'ram upgrade guide', 'sir', 'hello kitty', 'hello world app in rust', 'good morning app',
  ])('%s', (text) => expect(reasonOf(text)).toBe('passes'));

  it.each([
    'test automation framework', 'test bot', 'unit tests for my api', 'test team', 'bedrock', 'bro', 'typing game with asdf keys', 'qwerty keyboard trainer', 'bar',
    'property', 'tree', 'rhythm', 'power', 'poetry', 'were', 'mama', 'bonbon',
  ])('%s', (text) => expect(reasonOf(text)).toBe('passes'));

  it.each([
    'मेरी बेकरी के लिए वेबसाइट', 'नमस्ते, मुझे एक ऐप चाहिए', 'शतरंज', 'ek ecommerce app banao', 'bhai ek app bana do',
    'una app para reservar citas', 'hola, quiero una tienda online', 'تطبيق لحجز المواعيد', 'приложение для заметок', 'сайт',
    '猫', '我想做一个网站', 'ToDoアプリ', '쇼핑몰', 'ứng dụng đặt món', 'site für meine Bäckerei',
  ])('other languages: %s', (text) => expect(reasonOf(text)).toBe('passes'));

  it.each(["TypeError: Cannot read properties of undefined (reading 'map')", 'const x = 1;', 'print("hi")', 'SELECT * FROM users', 'https://example.com'])(
    'code: %s', (text) => expect(reasonOf(text)).toBe('passes'));

  it.each(EVAL_CASES.map((c) => c.idea))('evaluation idea: %s', (idea) => expect(reasonOf(idea)).toBe('passes'));
});

describe('input gate: safe to run on anything', () => {
  it('is fast on the worst text it can get', () => {
    const worst = ['a', 'ab', 'hi', 'hi ', 'h ', "h'", 'h-', 'asdf', 'how are ', 'sdkfjh', '\ufdfa', 'e\u0301', '\u200b', 'नि', '👋'];
    for (const piece of worst) {
      const text = piece.repeat(Math.ceil(LIMIT / piece.length)).slice(0, LIMIT);
      checkIdeaInput(text);
      const start = performance.now();
      for (const variant of [text, `${text}!z`]) checkIdeaInput(variant);
      // Normally a few milliseconds. Wide limit for a busy computer; slow patterns would take many seconds
      expect(performance.now() - start, JSON.stringify(piece)).toBeLessThan(500);
    }
  });

  it('answers with a fixed reason only, never the text, and survives values that are not text', () => {
    expect(checkIdeaInput('hii')).toEqual({ ok: false, reason: 'greeting' });
    expect(checkIdeaInput('chess')).toEqual({ ok: true });
    for (const value of [undefined, null]) expect(checkIdeaInput(value as unknown as string)).toEqual({ ok: false, reason: 'empty' });
    for (const value of [42, {}, ['hii'], '\ud800']) expect(() => checkIdeaInput(value as unknown as string)).not.toThrow();
  });

  it('uses no pattern that older Safari versions cannot read (one would stop the whole page from loading)', () => {
    expect(fs.readFileSync(path.resolve('src/lib/inputGate.ts'), 'utf8')).not.toMatch(/\(\?<[=!]/);
  });

  it('is the same on the server and in the desktop app', () => {
    const read = (file: string) => fs.readFileSync(path.resolve(file), 'utf8').replace(/\r\n/g, '\n');
    expect(read('src/lib/inputGate.ts')).toBe(read('api/_lib/inputGate.ts'));
  });
});
