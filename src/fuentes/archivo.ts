// Fichajes desde un archivo JSON exportado de la herramienta de fichajes.

import { readFile } from "node:fs/promises";
import { dentroDelPeriodo, validarFichajes, type FuenteFichajes } from "./fuente.ts";

export function fuenteArchivo(ruta: string): FuenteFichajes {
  return {
    async leer(desde, hasta) {
      const contenido: unknown = JSON.parse(await readFile(ruta, "utf8"));
      if (!Array.isArray(contenido)) throw new Error(`${ruta} debe contener una lista de fichajes.`);
      const { fichajes, descartados } = validarFichajes(contenido);
      return { fichajes: fichajes.filter((f) => dentroDelPeriodo(f, desde, hasta)), descartados };
    },
  };
}
