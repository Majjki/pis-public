import { describe, expect, it } from '../test-support/expect.ts';
import { createTranslator } from './i18n.ts';

const texts = {
  appTitle: 'Tavla',
  dueToday: '{count} oppgaver forfaller i dag',
  greeting: 'Hei, {name}! Du har {count} nye.',
} as const;

describe('createTranslator', () => {
  const translate = createTranslator(texts);

  it('returns the text for a key', () => {
    expect(translate('appTitle')).toBe('Tavla');
  });

  it('fills in named placeholders', () => {
    expect(translate('dueToday', { count: 3 })).toBe('3 oppgaver forfaller i dag');
    expect(translate('greeting', { name: 'Kari', count: 2 })).toBe('Hei, Kari! Du har 2 nye.');
  });

  it('leaves a placeholder visible when its value is missing, so the gap is noticed', () => {
    expect(translate('dueToday')).toBe('{count} oppgaver forfaller i dag');
  });

  it('fills in only the values given, not names inherited from Object', () => {
    const translateBuiltins = createTranslator({ text: '{constructor} {toString}' } as const);

    expect(translateBuiltins('text')).toBe('{constructor} {toString}');
  });

  it('rejects unknown keys at type-check time and shows the key at run time', () => {
    // @ts-expect-error 'noSuchKey' is not a key of the dictionary.
    expect(translate('noSuchKey')).toBe('noSuchKey');
  });
});
