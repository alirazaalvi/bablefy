// A CSV cell that starts like a formula runs when the file is opened in a spreadsheet. Such a cell gets a leading
// apostrophe, which spreadsheets hide. Values that already start with apostrophes and then a formula character get one
// more, so removing exactly one on import gives back every value unchanged.
const FORMULA = /^[=+\-@\t\r]/;
const ESCAPED = /^'+[=+\-@\t\r]/;

/** `forPeople` is a download someone opens; without it plain values stay exactly as they are for programs. */
export const guardCell = (v: string, forPeople: boolean) =>
  ESCAPED.test(v) || (forPeople && FORMULA.test(v)) ? `'${v}` : v;

export const unguardCell = (v: string) => (ESCAPED.test(v) ? v.slice(1) : v);
