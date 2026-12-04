export type Lang = 'nb' | 'nn';

export const DEFAULT_LANG: Lang = 'nb';

export function pageLang(erNynorsk: boolean | undefined): Lang {
  return erNynorsk ? 'nn' : DEFAULT_LANG;
}

/**
 * The lang attribute for another page's title or intro shown inside the current page, such as
 * on a card. Undefined when it is the same as the page's, so the text inherits it. Also undefined
 * when the language is unknown (erNynorsk undefined), since a guess would mark it wrong.
 */
export function partLang(erNynorsk: boolean | undefined, page: Lang = DEFAULT_LANG): Lang | undefined {
  if (erNynorsk === undefined) return undefined;
  const lang = pageLang(erNynorsk);
  return lang === page ? undefined : lang;
}
