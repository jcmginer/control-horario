// Formas de los datos de entrada, validadas con zod. Lo que viene de fuera
// (archivos o la API de fichajes) se comprueba antes de usarlo.

import { z } from "zod";

const hora = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "la hora debe ser HH:MM");

export const Empresa = z.object({
  id: z.string(),
  nombre: z.string(),
  /** Canal o persona que recibe los avisos de esta empresa. */
  responsable: z.string(),
});

export const Centro = z.object({
  id: z.string(),
  nombre: z.string(),
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  /** Distancia máxima, en metros, a la que se acepta un fichaje. */
  radio_m: z.number().positive(),
});

export const Empleado = z.object({
  id: z.string(),
  nombre: z.string(),
  empresa: z.string(),
});

export const Grupo = z.object({
  empresas: z.array(Empresa),
  centros: z.array(Centro),
  empleados: z.array(Empleado),
});

/** Un turno planificado. Si `fin` es menor o igual que `inicio`, el turno acaba al día siguiente. */
export const Turno = z.object({
  empleado: z.string(),
  fecha: z.iso.date(),
  inicio: hora,
  fin: hora,
  centro: z.string(),
});

/** Un fichaje tal y como lo devuelve la herramienta de fichajes. */
export const Fichaje = z.object({
  id: z.string(),
  empleado: z.string(),
  instante: z.iso.datetime({ offset: true, error: "fecha y hora no válida (se espera ISO 8601)" }),
  tipo: z.enum(["entrada", "salida"], { error: "el tipo debe ser entrada o salida" }),
  lat: z.number().min(-90).max(90).optional(),
  lon: z.number().min(-180).max(180).optional(),
});

export type Empresa = z.infer<typeof Empresa>;
export type Centro = z.infer<typeof Centro>;
export type Empleado = z.infer<typeof Empleado>;
export type Grupo = z.infer<typeof Grupo>;
export type Turno = z.infer<typeof Turno>;
export type Fichaje = z.infer<typeof Fichaje>;

export type TipoIncidencia =
  | "sin_fichaje"
  | "sin_entrada"
  | "sin_salida"
  | "retraso"
  | "salida_anticipada"
  | "horas_extra"
  | "fuera_de_ubicacion"
  | "fichaje_sin_turno";

export type Gravedad = "alta" | "media" | "info";

export interface Incidencia {
  /** Estable entre ejecuciones: sirve para no avisar dos veces de lo mismo. */
  id: string;
  tipo: TipoIncidencia;
  gravedad: Gravedad;
  empleado: string;
  /** Fecha del turno (o del fichaje, si no había turno), en hora de Madrid. */
  fecha: string;
  detalle: string;
  minutos?: number;
  distancia_m?: number;
}

/** Un registro que no se ha podido usar, con el motivo. */
export interface Descartado {
  registro: unknown;
  motivo: string;
}
