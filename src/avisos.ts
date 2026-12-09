// Convierte las incidencias en un aviso por empresa y lo envía.
//
// El aviso es un texto corto, pensado para leerse en el móvil (WhatsApp,
// Telegram, Teams...). Quién lo entrega es intercambiable: aquí hay uno que
// lo deja en un archivo y otro que lo manda a un webhook, por ejemplo uno de
// n8n que lo reenvíe por WhatsApp.

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { diaCorto } from "./tiempo.ts";
import type { Gravedad, Grupo, Incidencia } from "./tipos.ts";

export interface Aviso {
  /** A quién va: el responsable de la empresa. */
  destino: string;
  empresa: string;
  texto: string;
  /** Ids de las incidencias que incluye, para marcarlas como avisadas. */
  incidencias: string[];
}

export interface Notificador {
  enviar(aviso: Aviso): Promise<void>;
}

const ICONO: Record<Gravedad, string> = { alta: "🔴", media: "🟠", info: "⚪" };
const ORDEN: Record<Gravedad, number> = { alta: 0, media: 1, info: 2 };

export function redactarAvisos(incidencias: Incidencia[], grupo: Grupo): Aviso[] {
  const empleados = new Map(grupo.empleados.map((e) => [e.id, e]));
  const avisos: Aviso[] = [];

  for (const empresa of grupo.empresas) {
    const suyas = incidencias
      .filter((i) => empleados.get(i.empleado)?.empresa === empresa.id)
      .sort((a, b) => ORDEN[a.gravedad] - ORDEN[b.gravedad] || a.fecha.localeCompare(b.fecha));
    if (suyas.length === 0) continue;

    const lineas = suyas.map(
      (i) => `${ICONO[i.gravedad]} ${empleados.get(i.empleado)!.nombre}, ${diaCorto(i.fecha)}: ${i.detalle}`,
    );
    const n = suyas.length;
    avisos.push({
      destino: empresa.responsable,
      empresa: empresa.nombre,
      texto: [`Incidencias de horario · ${empresa.nombre} (${n} ${n === 1 ? "nueva" : "nuevas"})`, "", ...lineas].join("\n"),
      incidencias: suyas.map((i) => i.id),
    });
  }
  return avisos;
}

/** Deja cada aviso en `<carpeta>/<destino>.txt`. Sirve para la demo y para probar sin mandar nada. */
export function notificadorArchivo(carpeta: string): Notificador {
  return {
    async enviar(aviso) {
      await mkdir(carpeta, { recursive: true });
      await writeFile(join(carpeta, `${aviso.destino}.txt`), `${aviso.texto}\n`);
    },
  };
}

/** Manda cada aviso por POST como JSON. Si el webhook no responde 2xx, el aviso cuenta como no enviado. */
export function notificadorWebhook(url: string): Notificador {
  return {
    async enviar(aviso) {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(aviso),
        signal: AbortSignal.timeout(10_000),
      });
      await res.body?.cancel();
      if (!res.ok) throw new Error(`el webhook respondió ${res.status}`);
    },
  };
}
