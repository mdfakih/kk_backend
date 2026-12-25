/** Zero code points of Devanagari, Arabic-Indic and extended Arabic-Indic (Urdu) digits. */
const DIGIT_ZEROS = [0x0966, 0x0660, 0x06f0];

function toAsciiDigits(value: string): string {
  return value.replace(/[\u0966-\u096f\u0660-\u0669\u06f0-\u06f9]/g, (char) => {
    const code = char.charCodeAt(0);
    const zero = DIGIT_ZEROS.find((base) => code >= base && code <= base + 9) ?? code;
    return String(code - zero);
  });
}

/** Returns the 10-digit Indian mobile number, or null when the input is not one. */
export function normalisePhone(input: string): string | null {
  let value = toAsciiDigits(input).replace(/[\s().-]/g, '');
  if (value.startsWith('+91')) value = value.slice(3);
  else if (value.length === 12 && value.startsWith('91')) value = value.slice(2);
  else if (value.length === 11 && value.startsWith('0')) value = value.slice(1);
  return /^[6-9]\d{9}$/.test(value) ? value : null;
}
