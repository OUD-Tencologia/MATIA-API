/** "Advogada - OAB nº 0215876/SP" (data-model.md `user_signatures`, formato renderizado). */
export function formatSignatureLine(s: { qualification: string; oab_number: string; oab_uf: string }): string {
  return `${s.qualification.trim()} - OAB nº ${s.oab_number.trim().toUpperCase()}/${s.oab_uf.trim().toUpperCase()}`
}
