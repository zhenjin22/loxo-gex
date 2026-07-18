/** IBAN mod-97 checksum validation (ISO 13616). */
export function isValidIban(input: string): boolean {
  const iban = input.replace(/\s/g, "").toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  // mod 97 over the digit-expanded string, chunked to stay in Number range
  let remainder = 0;
  for (const ch of rearranged) {
    const v = /\d/.test(ch) ? ch : String(ch.charCodeAt(0) - 55);
    for (const d of v) remainder = (remainder * 10 + Number(d)) % 97;
  }
  return remainder === 1;
}

/** Swiss QR reference: 27 digits, last digit is a recursive mod-10 check digit. */
export function isValidQrReference(input: string): boolean {
  const ref = input.replace(/\s/g, "");
  if (!/^\d{27}$/.test(ref)) return false;
  const table = [0, 9, 4, 6, 8, 2, 7, 1, 3, 5];
  let carry = 0;
  for (let i = 0; i < 26; i++) carry = table[(carry + Number(ref[i])) % 10];
  return (10 - carry) % 10 === Number(ref[26]);
}

export function formatIban(iban: string): string {
  return iban.replace(/\s/g, "").replace(/(.{4})/g, "$1 ").trim();
}
