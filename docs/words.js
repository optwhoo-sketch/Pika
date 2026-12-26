// Small decisions about what was heard.
export const STOP = /(^|[^а-яё])(стой|стоп|остановись|хватит|тормози|замри)(?![а-яё])/i;
// Pika's own «хм» caught by the microphone.
export const isHum = heard => (heard.toLowerCase().match(/[а-яё]+/g) ?? []).every(w => /^(х?м+|ну+|так)$/.test(w));
const wordsOf = text => text.toLowerCase().replace(/ё/g, 'е').match(/[а-я]+/g) ?? [];
// True when the microphone only caught Pika's own words.
export function isEcho(heard, said) {
  const own = new Set(wordsOf(said)), all = wordsOf(heard);
  return all.length > 0 && all.filter(w => own.has(w)).length / all.length >= 0.7;
}
