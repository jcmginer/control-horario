// API simulada de una herramienta de fichajes, para probar sin cuenta real.
//
//   GET /fichajes?desde=AAAA-MM-DD&hasta=AAAA-MM-DD&pagina=N
//   → { "datos": [...], "siguiente": N + 1 | null }   (10 por página)
//
// Pide el token "demo" en la cabecera Authorization: Bearer demo.
// Con --fallar, la primera petición de la página 2 devuelve 503, para ver
// cómo el cliente reintenta.
//
// Uso: node mock/api-fichajes.ts [--puerto 8090] [--fallar]

import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { fechaLocal } from "../src/tiempo.ts";

export interface OpcionesApiSimulada {
  registros: { instante?: unknown }[];
  token?: string;
  porPagina?: number;
  /** La primera petición de la página 2 falla con 503. */
  fallarUnaVez?: boolean;
}

export function crearApiSimulada(o: OpcionesApiSimulada): Server {
  const porPagina = o.porPagina ?? 10;
  let haFallado = false;

  return createServer((req, res) => {
    const responder = (codigo: number, cuerpo: unknown, cabeceras: Record<string, string> = {}) => {
      res.writeHead(codigo, { "Content-Type": "application/json; charset=utf-8", ...cabeceras });
      res.end(JSON.stringify(cuerpo));
    };
    const url = new URL(req.url ?? "/", "http://localhost");

    if (req.method !== "GET" || url.pathname !== "/fichajes") return responder(404, { error: "ruta desconocida" });
    if (o.token && req.headers.authorization !== `Bearer ${o.token}`) return responder(401, { error: "token no válido" });

    const desde = url.searchParams.get("desde") ?? "0000-00-00";
    const hasta = url.searchParams.get("hasta") ?? "9999-99-99";
    const pagina = Math.max(1, Number(url.searchParams.get("pagina") ?? 1) || 1);

    if (o.fallarUnaVez && pagina === 2 && !haFallado) {
      haFallado = true;
      return responder(503, { error: "servicio no disponible" }, { "Retry-After": "0" });
    }

    // Igual que una API real: filtra por fecha y deja pasar lo que no sabe interpretar.
    const filtrados = o.registros.filter((r) => {
      const ms = Date.parse(String(r.instante));
      if (Number.isNaN(ms)) return true;
      const fecha = fechaLocal(ms);
      return fecha >= desde && fecha <= hasta;
    });
    const inicio = (pagina - 1) * porPagina;
    const datos = filtrados.slice(inicio, inicio + porPagina);
    responder(200, { datos, siguiente: inicio + porPagina < filtrados.length ? pagina + 1 : null });
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({
    options: { puerto: { type: "string", default: "8090" }, fallar: { type: "boolean", default: false } },
  });
  const registros = JSON.parse(readFileSync(new URL("../ejemplos/fichajes.json", import.meta.url), "utf8"));
  crearApiSimulada({ registros, token: "demo", fallarUnaVez: values.fallar }).listen(Number(values.puerto), "127.0.0.1", () => {
    console.log(`API de fichajes simulada en http://127.0.0.1:${values.puerto} (token: demo)`);
  });
}
