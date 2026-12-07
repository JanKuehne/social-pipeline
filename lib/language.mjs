/**
 * German or English? Enough for "the post is written in the language of its
 * news": counts the small words each language cannot do without. Returns null
 * when the text is too short or too mixed to call.
 */

const DE = new Set("der die das und ist nicht mit für von den dem des ein eine einer eines auch sich auf als wird werden wurde sind bei nach über oder aber noch nur wie hat haben kann zum zur im vom dass sowie durch mehr unter bis seit gegen ihre ihren seine diese dieser dieses laut soll sollen künftig bereits".split(" "));
const EN = new Set("the and is of to in that for with on as by at from it its this are was were be been has have will would can not but or an which their they than more into over after about also said says new".split(" "));

export function detectLanguage(text) {
  const words = String(text || "").toLowerCase().match(/[a-zäöüß]+/g) || [];
  if (words.length < 6) return null;
  let de = 0, en = 0;
  for (const w of words) {
    if (DE.has(w)) de++;
    if (EN.has(w)) en++;
  }
  if (/[äöüß]/.test(text)) de += 1;
  if (de + en < 2) return null;
  if (de >= en * 1.5 && de - en >= 2) return "de";
  if (en >= de * 1.5 && en - de >= 2) return "en";
  return de === en ? null : de > en ? "de" : "en";
}

export const LANGUAGE_NAME = { de: "German", en: "English" };
