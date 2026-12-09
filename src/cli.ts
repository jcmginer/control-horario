// Uso:
//   node src/cli.ts --desde AAAA-MM-DD --hasta AAAA-MM-DD [opciones]
//
// Opciones:
//   --api URL          lee los fichajes de la API (token en la variable FICHAJES_TOKEN)
//   --fichajes RUTA    lee los fichajes de un archivo (por defecto ejemplos/fichajes.json)
//   --grupo RUTA       empresas, centros y personas (por defecto ejemplos/grupo.json)
//   --planificacion RUTA  turnos (por defecto ejemplos/planificacion.json)
//   --webhook URL      manda los avisos a un webhook en vez de dejarlos en archivos
//   --salida CARPETA   dónde dejar el informe y los avisos (por defecto salida)
//   --ahora ISO        momento de la revisión (por defecto, ahora mismo)
//   --forzar           vuelve a avisar de todo, aunque ya se hubiera avisado

import { join } from "node:path";
import { parseArgs } from "node:util";
import { notificadorArchivo, notificadorWebhook } from "./avisos.ts";
import { fuenteApi } from "./fuentes/api.ts";
import { fuenteArchivo } from "./fuentes/archivo.ts";
import { cargarDatos, revisar } from "./procesar.ts";

const { values: o } = parseArgs({
  options: {
    desde: { type: "string" },
    hasta: { type: "string" },
    api: { type: "string" },
    fichajes: { type: "string", default: "ejemplos/fichajes.json" },
    grupo: { type: "string", default: "ejemplos/grupo.json" },
    planificacion: { type: "string", default: "ejemplos/planificacion.json" },
    webhook: { type: "string" },
    salida: { type: "string", default: "salida" },
    ahora: { type: "string" },
    forzar: { type: "boolean", default: false },
  },
});

const FECHA = /^\d{4}-\d{2}-\d{2}$/;
if (!o.desde || !o.hasta || !FECHA.test(o.desde) || !FECHA.test(o.hasta) || o.desde > o.hasta) {
  console.error("Uso: node src/cli.ts --desde AAAA-MM-DD --hasta AAAA-MM-DD [--api URL] [--webhook URL] [--forzar]");
  process.exit(1);
}
const ahora = o.ahora ? Date.parse(o.ahora) : Date.now();
if (Number.isNaN(ahora)) {
  console.error(`--ahora no es una fecha válida: ${o.ahora}`);
  process.exit(1);
}

try {
  const { grupo, turnos } = await cargarDatos(o.grupo, o.planificacion);
  const r = await revisar({
    grupo,
    turnos,
    fuente: o.api ? fuenteApi({ url: o.api, token: process.env.FICHAJES_TOKEN }) : fuenteArchivo(o.fichajes),
    notificador: o.webhook ? notificadorWebhook(o.webhook) : notificadorArchivo(join(o.salida, "avisos")),
    desde: o.desde,
    hasta: o.hasta,
    ahora,
    carpetaSalida: o.salida,
    forzar: o.forzar,
  });

  const icono = { alta: "🔴", media: "🟠", info: "⚪" } as const;
  console.log(`\nRevisión del ${r.desde} al ${r.hasta} · ${r.turnos} turnos · ${r.fichajes} fichajes\n`);
  for (const i of r.incidencias) console.log(`${icono[i.gravedad]} ${i.fecha} ${i.empleado}  ${i.detalle}`);
  if (r.incidencias.length === 0) console.log("Sin incidencias.");
  for (const d of r.descartados) console.log(`⚠️  Descartado: ${d.motivo}`);
  console.log(
    `\n${r.nuevas.length} incidencias nuevas · ${r.avisosEnviados} avisos enviados` +
      (r.avisosFallidos.length ? ` · ${r.avisosFallidos.length} fallidos` : "") +
      ` · informe en ${join(o.salida, "informe.md")}\n`,
  );
  for (const f of r.avisosFallidos) console.error(`❌ Aviso a ${f.destino}: ${f.error}`);
  if (r.avisosFallidos.length) process.exitCode = 2;
} catch (e) {
  console.error(`Error: ${(e as Error).message}`);
  process.exit(1);
}
