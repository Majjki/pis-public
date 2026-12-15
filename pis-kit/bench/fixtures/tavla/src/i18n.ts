export type Texts = Readonly<Record<string, string>>;
export type TextValues = Readonly<Record<string, string | number>>;

const placeholder = /\{(\w+)\}/g;

// Each app keeps its texts in one dictionary file and builds its translate function from it, so a
// misspelt key is a type error.
export function createTranslator<AppTexts extends Texts>(texts: AppTexts) {
  return function translate(key: keyof AppTexts & string, values: TextValues = {}): string {
    const text = texts[key] ?? key;
    return text.replace(placeholder, (match, name: string) =>
      Object.hasOwn(values, name) ? String(values[name]) : match,
    );
  };
}
