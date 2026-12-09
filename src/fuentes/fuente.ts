// De dónde salen los fichajes. Hay dos fuentes: un archivo exportado y una
// API REST. El resto del programa no sabe cuál se está usando.

import { fechaLocal } from "../tiempo.ts";
import { Fichaje, type Descartado } from "../tipos.ts";

export interface LecturaFichajes {
  fichajes: Fichaje[];
  /** Registros que no cumplen el formato. Se informan, no tumban la revisión. */
  descartados: Descartado[];
}

export interface FuenteFichajes {
  /** Fichajes entre dos fechas locales, ambas incluidas. */
  leer(desde: string, hasta: string): Promise<LecturaFichajes>;
}

/** Valida cada registro por separado: uno roto no impide usar el resto. */
export function validarFichajes(registros: unknown[]): LecturaFichajes {
  const fichajes: Fichaje[] = [];
  const descartados: Descartado[] = [];
  for (const registro of registros) {
    const r = Fichaje.safeParse(registro);
    if (r.success) fichajes.push(r.data);
    else {
      const motivo = r.error.issues.map((i) => `${i.path.join(".") || "registro"}: ${i.message}`).join("; ");
      descartados.push({ registro, motivo });
    }
  }
  return { fichajes, descartados };
}

export function dentroDelPeriodo(f: Fichaje, desde: string, hasta: string): boolean {
  const fecha = fechaLocal(Date.parse(f.instante));
  return fecha >= desde && fecha <= hasta;
}
