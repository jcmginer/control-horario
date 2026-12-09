// El corazón del proyecto: cruza fichajes con turnos y saca las incidencias.
//
// Cada fichaje se asigna al turno cuya ventana lo contiene, no al día del
// calendario. Así un turno de noche (22:00 a 06:00) recoge su salida aunque
// caiga al día siguiente. Solo se revisan los turnos ya cerrados, para no
// avisar de que "falta la salida" a alguien que sigue trabajando.

import { distanciaMetros } from "./geo.ts";
import { fechaLocal, horaLocal, localAInstante, sumarDias } from "./tiempo.ts";
import type { Centro, Fichaje, Gravedad, Grupo, Incidencia, TipoIncidencia, Turno } from "./tipos.ts";

export const CONFIG_POR_DEFECTO = {
  /** Minutos de margen antes de contar un retraso. */
  toleranciaEntradaMin: 5,
  /** Minutos de margen antes de contar una salida anticipada. */
  toleranciaSalidaMin: 5,
  /** A partir de cuántos minutos después del fin se avisa de horas extra. */
  margenHorasExtraMin: 30,
  /** Un fichaje cuenta para un turno si cae entre 3 h antes del inicio... */
  ventanaAntesMin: 180,
  /** ...y 4 h después del fin. Pasado ese margen, el turno se da por cerrado. */
  ventanaDespuesMin: 240,
  /** Dos fichajes iguales en menos de este tiempo son el mismo (doble pulsación). */
  duplicadoMin: 2,
};

export type Config = typeof CONFIG_POR_DEFECTO;

const MIN = 60_000;

const GRAVEDAD: Record<TipoIncidencia, Gravedad> = {
  sin_fichaje: "alta",
  fuera_de_ubicacion: "alta",
  sin_entrada: "media",
  sin_salida: "media",
  retraso: "media",
  salida_anticipada: "media",
  fichaje_sin_turno: "media",
  horas_extra: "info",
};

type FichajeT = Fichaje & { ms: number };
type TurnoT = Turno & { inicioMs: number; finMs: number };

export interface DatosRevision {
  grupo: Grupo;
  turnos: Turno[];
  fichajes: Fichaje[];
  /** Momento de la revisión, en ms. Los turnos que no han cerrado se dejan para más tarde. */
  ahora: number;
  config?: Partial<Config>;
}

export function detectarIncidencias(datos: DatosRevision): Incidencia[] {
  const c = { ...CONFIG_POR_DEFECTO, ...datos.config };
  const centros = new Map(datos.grupo.centros.map((x) => [x.id, x]));
  const fichajes = quitarDuplicados(
    datos.fichajes.map((f) => ({ ...f, ms: Date.parse(f.instante) })),
    c.duplicadoMin * MIN,
  );
  const fichajesPorEmpleado = agrupar(fichajes, (f) => f.empleado);
  const turnosPorEmpleado = agrupar(datos.turnos.map(conInstantes), (t) => t.empleado);
  const empleados = new Set([...fichajesPorEmpleado.keys(), ...turnosPorEmpleado.keys()]);

  const incidencias: Incidencia[] = [];
  for (const empleado of empleados) {
    const turnos = turnosPorEmpleado.get(empleado) ?? [];
    const asignados = new Map<TurnoT, FichajeT[]>(turnos.map((t) => [t, []]));
    const sueltos: FichajeT[] = [];

    for (const f of fichajesPorEmpleado.get(empleado) ?? []) {
      const turno = turnoDelFichaje(f, turnos, c);
      if (turno) asignados.get(turno)!.push(f);
      else sueltos.push(f);
    }

    for (const [turno, suyos] of asignados) {
      const cerrado = datos.ahora >= turno.finMs + c.ventanaDespuesMin * MIN;
      if (cerrado) incidencias.push(...revisarTurno(turno, suyos, centros.get(turno.centro), c));
    }

    for (const [fecha, delDia] of agrupar(sueltos, (f) => fechaLocal(f.ms))) {
      const lista = delDia.map((f) => `${f.tipo} ${horaLocal(f.ms)}`).join(", ");
      incidencias.push(crear("fichaje_sin_turno", empleado, fecha, `Ha fichado sin turno previsto (${lista}).`));
    }
  }

  return incidencias.sort(
    (a, b) => a.fecha.localeCompare(b.fecha) || a.empleado.localeCompare(b.empleado) || a.tipo.localeCompare(b.tipo),
  );
}

function revisarTurno(t: TurnoT, fichajes: FichajeT[], centro: Centro | undefined, c: Config): Incidencia[] {
  const nueva = (tipo: TipoIncidencia, detalle: string, extra: Partial<Incidencia> = {}) =>
    crear(tipo, t.empleado, t.fecha, detalle, extra);

  if (fichajes.length === 0) return [nueva("sin_fichaje", `No ha fichado en todo el turno (${t.inicio}–${t.fin}).`)];

  const resultado: Incidencia[] = [];
  const entrada = fichajes.find((f) => f.tipo === "entrada");
  const salida = fichajes.findLast((f) => f.tipo === "salida");

  if (!entrada) {
    resultado.push(nueva("sin_entrada", `Falta la entrada (turno desde ${t.inicio}).`));
  } else {
    const tarde = Math.round((entrada.ms - t.inicioMs) / MIN);
    if (tarde > c.toleranciaEntradaMin) {
      resultado.push(
        nueva("retraso", `Entrada a las ${horaLocal(entrada.ms)} (turno desde ${t.inicio}): ${tarde} min tarde.`, {
          minutos: tarde,
        }),
      );
    }
  }

  if (!salida) {
    resultado.push(nueva("sin_salida", `Falta la salida (turno hasta ${t.fin}).`));
  } else {
    const antes = Math.round((t.finMs - salida.ms) / MIN);
    if (antes > c.toleranciaSalidaMin) {
      resultado.push(
        nueva("salida_anticipada", `Salida a las ${horaLocal(salida.ms)} (turno hasta ${t.fin}): ${antes} min antes.`, {
          minutos: antes,
        }),
      );
    } else if (-antes > c.margenHorasExtraMin) {
      resultado.push(
        nueva("horas_extra", `Salida a las ${horaLocal(salida.ms)} (turno hasta ${t.fin}): ${-antes} min de más.`, {
          minutos: -antes,
        }),
      );
    }
  }

  if (centro) {
    let peor: { f: FichajeT; d: number } | undefined;
    for (const f of fichajes) {
      if (f.lat === undefined || f.lon === undefined) continue;
      const d = distanciaMetros(centro, { lat: f.lat, lon: f.lon });
      if (d > centro.radio_m && (!peor || d > peor.d)) peor = { f, d };
    }
    if (peor) {
      const d = Math.round(peor.d);
      resultado.push(
        nueva(
          "fuera_de_ubicacion",
          `${mayuscula(peor.f.tipo)} a las ${horaLocal(peor.f.ms)} a ${formatoDistancia(d)} de ${centro.nombre} (se aceptan ${centro.radio_m} m).`,
          { distancia_m: d },
        ),
      );
    }
  }

  return resultado;
}

/** El turno al que pertenece un fichaje: el que lo contiene en su ventana y tiene la hora de referencia más cerca. */
function turnoDelFichaje(f: FichajeT, turnos: TurnoT[], c: Config): TurnoT | undefined {
  let mejor: TurnoT | undefined;
  let menor = Infinity;
  for (const t of turnos) {
    if (f.ms < t.inicioMs - c.ventanaAntesMin * MIN || f.ms > t.finMs + c.ventanaDespuesMin * MIN) continue;
    const referencia = f.tipo === "entrada" ? t.inicioMs : t.finMs;
    const distancia = Math.abs(f.ms - referencia);
    if (distancia < menor) {
      menor = distancia;
      mejor = t;
    }
  }
  return mejor;
}

function conInstantes(t: Turno): TurnoT {
  const nocturno = t.fin <= t.inicio;
  return {
    ...t,
    inicioMs: localAInstante(t.fecha, t.inicio),
    finMs: localAInstante(nocturno ? sumarDias(t.fecha, 1) : t.fecha, t.fin),
  };
}

/** Quita las dobles pulsaciones: mismo empleado y tipo con muy poco tiempo de diferencia. */
function quitarDuplicados(fichajes: FichajeT[], ventanaMs: number): FichajeT[] {
  const ordenados = [...fichajes].sort((a, b) => a.ms - b.ms);
  const ultimo = new Map<string, number>();
  return ordenados.filter((f) => {
    const clave = `${f.empleado}|${f.tipo}`;
    const anterior = ultimo.get(clave);
    if (anterior !== undefined && f.ms - anterior < ventanaMs) return false;
    ultimo.set(clave, f.ms);
    return true;
  });
}

function crear(tipo: TipoIncidencia, empleado: string, fecha: string, detalle: string, extra: Partial<Incidencia> = {}): Incidencia {
  return { id: `${tipo}:${empleado}:${fecha}`, tipo, gravedad: GRAVEDAD[tipo], empleado, fecha, detalle, ...extra };
}

function agrupar<T>(lista: T[], clave: (x: T) => string): Map<string, T[]> {
  const mapa = new Map<string, T[]>();
  for (const x of lista) {
    const k = clave(x);
    const grupo = mapa.get(k);
    if (grupo) grupo.push(x);
    else mapa.set(k, [x]);
  }
  return mapa;
}

function formatoDistancia(m: number): string {
  return m >= 1000 ? `${(m / 1000).toFixed(1).replace(".", ",")} km` : `${m} m`;
}

function mayuscula(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
