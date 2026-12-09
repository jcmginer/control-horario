// Fichajes desde una API REST paginada, con token y reintentos.
//
//   GET {url}/fichajes?desde=AAAA-MM-DD&hasta=AAAA-MM-DD&pagina=N
//   → { "datos": [ ...fichajes ], "siguiente": N + 1 | null }
//
// Reintenta los 429 y los 5xx (respetando Retry-After si viene) y los fallos
// de red. Un 401 o un 404 no se reintentan: reintentar no los arregla.

import { z } from "zod";
import { validarFichajes, type FuenteFichajes } from "./fuente.ts";

export interface OpcionesApi {
  url: string;
  token?: string;
  reintentos?: number;
  esperaBaseMs?: number;
  timeoutMs?: number;
}

const Pagina = z.object({
  datos: z.array(z.unknown()),
  siguiente: z.number().int().positive().nullable(),
});

const MAX_PAGINAS = 1000;

export function fuenteApi(opciones: OpcionesApi): FuenteFichajes {
  const base = opciones.url.endsWith("/") ? opciones.url : `${opciones.url}/`;
  return {
    async leer(desde, hasta) {
      const registros: unknown[] = [];
      let pagina: number | null = 1;
      for (let vuelta = 0; pagina !== null; vuelta++) {
        if (vuelta >= MAX_PAGINAS) throw new Error(`La API de fichajes devolvió más de ${MAX_PAGINAS} páginas.`);
        const url = new URL("fichajes", base);
        url.search = new URLSearchParams({ desde, hasta, pagina: String(pagina) }).toString();
        const r = Pagina.safeParse(await pedir(url, opciones));
        if (!r.success) throw new Error(`Respuesta inesperada de la API en la página ${pagina}.`);
        registros.push(...r.data.datos);
        pagina = r.data.siguiente;
      }
      return validarFichajes(registros);
    },
  };
}

async function pedir(url: URL, o: OpcionesApi): Promise<unknown> {
  const reintentos = o.reintentos ?? 3;
  const esperaBase = o.esperaBaseMs ?? 500;
  const cabeceras: Record<string, string> = { Accept: "application/json" };
  if (o.token) cabeceras.Authorization = `Bearer ${o.token}`;
  const ruta = `${url.pathname}${url.search}`;

  for (let intento = 0; ; intento++) {
    let res: Response;
    try {
      res = await fetch(url, { headers: cabeceras, signal: AbortSignal.timeout(o.timeoutMs ?? 10_000) });
    } catch (e) {
      if (intento >= reintentos) throw new Error(`La API de fichajes no responde (${ruta}): ${(e as Error).message}`);
      await esperar(esperaBase * 2 ** intento);
      continue;
    }

    if (res.ok) return res.json();

    await res.body?.cancel();
    const reintentable = res.status === 429 || res.status >= 500;
    if (!reintentable || intento >= reintentos) {
      throw new Error(`La API de fichajes respondió ${res.status} en ${ruta}.`);
    }
    const retryAfter = Number(res.headers.get("retry-after"));
    await esperar(retryAfter > 0 ? retryAfter * 1000 : esperaBase * 2 ** intento);
  }
}

function esperar(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
