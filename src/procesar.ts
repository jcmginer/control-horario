// Orquesta una revisión: lee fichajes, detecta incidencias, avisa de las
// nuevas y deja el informe en la carpeta de salida.
//
// Es idempotente: guarda qué incidencias ya se avisaron y no las repite.
// Cada aviso se marca solo cuando se ha enviado bien, así que si un envío
// falla, la siguiente ejecución lo vuelve a intentar.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { redactarAvisos, type Notificador } from "./avisos.ts";
import type { FuenteFichajes } from "./fuentes/fuente.ts";
import { detectarIncidencias, type Config } from "./incidencias.ts";
import { diaCorto, sumarDias } from "./tiempo.ts";
import { Grupo, Turno, type Descartado, type Incidencia } from "./tipos.ts";

export interface Revision {
  grupo: Grupo;
  turnos: Turno[];
  fuente: FuenteFichajes;
  desde: string;
  hasta: string;
  ahora: number;
  notificador: Notificador;
  carpetaSalida: string;
  /** Vuelve a avisar de todo, aunque ya se hubiera avisado. */
  forzar?: boolean;
  config?: Partial<Config>;
}

export interface Resumen {
  desde: string;
  hasta: string;
  turnos: number;
  fichajes: number;
  descartados: Descartado[];
  incidencias: Incidencia[];
  nuevas: Incidencia[];
  avisosEnviados: number;
  avisosFallidos: { destino: string; error: string }[];
}

export async function revisar(r: Revision): Promise<Resumen> {
  // Se cargan también el día anterior y el siguiente, por los turnos de noche:
  // la salida del turno de la víspera cae en el primer día del periodo, y la
  // del último día cae al día siguiente. Solo se informa de lo que es del periodo.
  const vispera = sumarDias(r.desde, -1);
  const turnos = r.turnos.filter((t) => t.fecha >= vispera && t.fecha <= r.hasta);
  const lectura = await r.fuente.leer(vispera, sumarDias(r.hasta, 1));
  const conocidos = new Set(r.grupo.empleados.map((e) => e.id));
  const descartados = [...lectura.descartados];
  const fichajes = lectura.fichajes.filter((f) => {
    if (conocidos.has(f.empleado)) return true;
    descartados.push({ registro: f, motivo: `empleado desconocido: ${f.empleado}` });
    return false;
  });

  const incidencias = detectarIncidencias({ grupo: r.grupo, turnos, fichajes, ahora: r.ahora, config: r.config }).filter(
    (i) => i.fecha >= r.desde && i.fecha <= r.hasta,
  );

  await mkdir(r.carpetaSalida, { recursive: true });
  const rutaEstado = join(r.carpetaSalida, ".avisadas.json");
  const avisadas = r.forzar ? new Set<string>() : await leerAvisadas(rutaEstado);
  const nuevas = incidencias.filter((i) => !avisadas.has(i.id));

  let avisosEnviados = 0;
  const avisosFallidos: Resumen["avisosFallidos"] = [];
  for (const aviso of redactarAvisos(nuevas, r.grupo)) {
    try {
      await r.notificador.enviar(aviso);
      for (const id of aviso.incidencias) avisadas.add(id);
      await writeFile(rutaEstado, JSON.stringify([...avisadas].sort(), null, 2));
      avisosEnviados++;
    } catch (e) {
      avisosFallidos.push({ destino: aviso.destino, error: (e as Error).message });
    }
  }

  const resumen: Resumen = {
    desde: r.desde,
    hasta: r.hasta,
    turnos: turnos.filter((t) => t.fecha >= r.desde).length,
    fichajes: fichajes.length,
    descartados,
    incidencias,
    nuevas,
    avisosEnviados,
    avisosFallidos,
  };
  await writeFile(join(r.carpetaSalida, "incidencias.json"), JSON.stringify(incidencias, null, 2));
  await writeFile(join(r.carpetaSalida, "informe.md"), informe(resumen, r.grupo));
  return resumen;
}

async function leerAvisadas(ruta: string): Promise<Set<string>> {
  try {
    return new Set(z.array(z.string()).parse(JSON.parse(await readFile(ruta, "utf8"))));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return new Set();
    throw new Error(`No se puede leer ${ruta}: ${(e as Error).message}`);
  }
}

/** Carga y valida el grupo y la planificación, y comprueba que se refieren entre sí. */
export async function cargarDatos(rutaGrupo: string, rutaPlanificacion: string) {
  const grupo = Grupo.parse(JSON.parse(await readFile(rutaGrupo, "utf8")));
  const turnos = z.array(Turno).parse(JSON.parse(await readFile(rutaPlanificacion, "utf8")));

  const empresas = new Set(grupo.empresas.map((e) => e.id));
  const empleados = new Set(grupo.empleados.map((e) => e.id));
  const centros = new Set(grupo.centros.map((c) => c.id));
  const errores = [
    ...grupo.empleados.filter((e) => !empresas.has(e.empresa)).map((e) => `${e.id}: empresa desconocida ${e.empresa}`),
    ...turnos.filter((t) => !empleados.has(t.empleado)).map((t) => `turno del ${t.fecha}: empleado desconocido ${t.empleado}`),
    ...turnos.filter((t) => !centros.has(t.centro)).map((t) => `turno del ${t.fecha}: centro desconocido ${t.centro}`),
  ];
  if (errores.length) throw new Error(`Datos de referencia incoherentes:\n- ${errores.join("\n- ")}`);
  return { grupo, turnos };
}

const NOMBRE_TIPO: Record<Incidencia["tipo"], string> = {
  sin_fichaje: "Sin fichar",
  sin_entrada: "Sin entrada",
  sin_salida: "Sin salida",
  retraso: "Retraso",
  salida_anticipada: "Salida anticipada",
  horas_extra: "Horas extra",
  fuera_de_ubicacion: "Fuera de ubicación",
  fichaje_sin_turno: "Fichaje sin turno",
};

function informe(r: Resumen, grupo: Grupo): string {
  const empleados = new Map(grupo.empleados.map((e) => [e.id, e]));
  const empresas = new Map(grupo.empresas.map((e) => [e.id, e.nombre]));
  const nuevas = new Set(r.nuevas.map((i) => i.id));
  const celda = (s: string) => s.replaceAll("|", "\\|");

  const filas = r.incidencias.map((i) => {
    const e = empleados.get(i.empleado)!;
    return `| ${diaCorto(i.fecha)} | ${e.nombre} | ${empresas.get(e.empresa)} | ${NOMBRE_TIPO[i.tipo]} | ${i.gravedad} | ${celda(i.detalle)} | ${nuevas.has(i.id) ? "sí" : "ya avisada"} |`;
  });

  return [
    `# Revisión de horarios del ${diaCorto(r.desde)} al ${diaCorto(r.hasta)}`,
    "",
    `- Turnos revisados: ${r.turnos}`,
    `- Fichajes usados: ${r.fichajes}`,
    `- Registros descartados: ${r.descartados.length}`,
    `- Incidencias: ${r.incidencias.length} (${r.nuevas.length} nuevas)`,
    `- Avisos enviados: ${r.avisosEnviados}${r.avisosFallidos.length ? ` · fallidos: ${r.avisosFallidos.length}` : ""}`,
    "",
    "## Incidencias",
    "",
    ...(filas.length
      ? ["| Día | Persona | Empresa | Tipo | Gravedad | Detalle | Aviso |", "|---|---|---|---|---|---|---|", ...filas]
      : ["Ninguna."]),
    ...(r.descartados.length
      ? ["", "## Registros descartados", "", ...r.descartados.map((d) => `- \`${JSON.stringify(d.registro)}\` → ${d.motivo}`)]
      : []),
    ...(r.avisosFallidos.length
      ? ["", "## Avisos que no se pudieron enviar", "", ...r.avisosFallidos.map((f) => `- ${f.destino}: ${f.error}`)]
      : []),
    "",
  ].join("\n");
}
