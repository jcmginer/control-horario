// Conversión entre instantes (UTC) y hora local de Madrid.
//
// Los fichajes llegan como instantes y la planificación está en hora local.
// Comparar las dos cosas sin convertir da retrasos falsos de una hora cada
// vez que cambia el horario de verano. Aquí se convierte con Intl, que conoce
// las reglas de la zona horaria, sin depender de ninguna librería.

export const ZONA = "Europe/Madrid";

const formato = new Intl.DateTimeFormat("en-US", {
  timeZone: ZONA,
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

function partes(ms: number) {
  const p = Object.fromEntries(formato.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, mi: +p.minute, s: +p.second };
}

/** Diferencia, en ms, entre la hora de Madrid y UTC en ese instante (+1 h o +2 h). */
function desfase(ms: number): number {
  const p = partes(ms);
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) - Math.floor(ms / 1000) * 1000;
}

/** "2026-10-26" + "08:00" en Madrid → instante en ms. */
export function localAInstante(fecha: string, hora: string): number {
  const [y, m, d] = fecha.split("-").map(Number);
  const [h, mi] = hora.split(":").map(Number);
  const comoSiFueraUtc = Date.UTC(y, m - 1, d, h, mi);
  // Dos pasadas: la primera estima el desfase y la segunda lo corrige si el
  // instante cae al otro lado de un cambio de hora.
  const estimado = comoSiFueraUtc - desfase(comoSiFueraUtc);
  return comoSiFueraUtc - desfase(estimado);
}

/** Instante → "2026-10-26" en Madrid. */
export function fechaLocal(ms: number): string {
  const p = partes(ms);
  return `${p.y}-${dos(p.m)}-${dos(p.d)}`;
}

/** Instante → "08:07" en Madrid. */
export function horaLocal(ms: number): string {
  const p = partes(ms);
  return `${dos(p.h)}:${dos(p.mi)}`;
}

export function sumarDias(fecha: string, dias: number): string {
  const [y, m, d] = fecha.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + dias)).toISOString().slice(0, 10);
}

const DIAS = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];

/** "2026-10-22" → "jue 22/10". */
export function diaCorto(fecha: string): string {
  const [y, m, d] = fecha.split("-").map(Number);
  return `${DIAS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} ${dos(d)}/${dos(m)}`;
}

function dos(n: number): string {
  return String(n).padStart(2, "0");
}
