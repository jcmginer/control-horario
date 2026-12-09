import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { validarFichajes } from "../src/fuentes/fuente.ts";
import { detectarIncidencias } from "../src/incidencias.ts";
import { localAInstante } from "../src/tiempo.ts";
import type { Fichaje, Grupo, Turno } from "../src/tipos.ts";

const leer = (ruta: string) => JSON.parse(readFileSync(new URL(`../ejemplos/${ruta}`, import.meta.url), "utf8"));
const grupo: Grupo = leer("grupo.json");
const turnos: Turno[] = leer("planificacion.json");
// Como hace revisar(): fuera los registros de personas que no son del grupo.
const conocidos = new Set(grupo.empleados.map((e) => e.id));
const fichajes = validarFichajes(leer("fichajes.json")).fichajes.filter((f) => conocidos.has(f.empleado));
const DESPUES = Date.parse("2026-12-01T00:00:00Z");

test("en la semana de ejemplo salen exactamente las 7 incidencias preparadas", () => {
  const ids = detectarIncidencias({ grupo, turnos, fichajes, ahora: DESPUES }).map((i) => i.id);
  assert.deepEqual(ids, [
    "salida_anticipada:E02:2026-10-23",
    "fichaje_sin_turno:E05:2026-10-24",
    "fuera_de_ubicacion:E02:2026-10-26",
    "horas_extra:E04:2026-10-26",
    "retraso:E01:2026-10-27",
    "sin_salida:E03:2026-10-27",
    "sin_fichaje:E04:2026-10-28",
  ]);
});

test("el cambio de hora no provoca retrasos falsos", () => {
  // Los turnos del jueves 22 y el viernes 23 van en horario de verano y los
  // del lunes 26 en adelante en el de invierno; ninguno normal sale como retraso.
  const retrasos = detectarIncidencias({ grupo, turnos, fichajes, ahora: DESPUES }).filter((i) => i.tipo === "retraso");
  assert.deepEqual(retrasos.map((i) => i.id), ["retraso:E01:2026-10-27"]);
});

test("el turno de noche recoge la salida del día siguiente", () => {
  const nuria = detectarIncidencias({ grupo, turnos, fichajes, ahora: DESPUES }).filter((i) => i.empleado === "E03");
  assert.deepEqual(nuria.map((i) => i.tipo), ["sin_salida"]); // solo el día que de verdad faltó
});

// Casos sueltos con un grupo mínimo.
const mini: Grupo = {
  empresas: [{ id: "x", nombre: "X", responsable: "r" }],
  centros: [{ id: "c", nombre: "Centro", lat: 40, lon: -3, radio_m: 100 }],
  empleados: [{ id: "A", nombre: "Ana", empresa: "x" }],
};
const turno: Turno = { empleado: "A", fecha: "2026-11-10", inicio: "09:00", fin: "17:00", centro: "c" };
const f = (hora: string, tipo: "entrada" | "salida", donde = { lat: 40, lon: -3 }): Fichaje => ({
  id: `${tipo}-${hora}`,
  empleado: "A",
  instante: new Date(localAInstante("2026-11-10", hora)).toISOString(),
  tipo,
  ...donde,
});
const revisarMini = (fs: Fichaje[], ahora = DESPUES) =>
  detectarIncidencias({ grupo: mini, turnos: [turno], fichajes: fs, ahora }).map((i) => i.tipo);

test("cinco minutos tarde entra en la tolerancia; seis ya no", () => {
  assert.deepEqual(revisarMini([f("09:05", "entrada"), f("17:00", "salida")]), []);
  assert.deepEqual(revisarMini([f("09:06", "entrada"), f("17:00", "salida")]), ["retraso"]);
});

test("una doble pulsación no cuenta como dos fichajes", () => {
  assert.deepEqual(revisarMini([f("08:58", "entrada"), f("08:59", "entrada"), f("17:01", "salida")]), []);
});

test("un turno que aún no ha cerrado no da 'falta la salida'", () => {
  const aMediaTarde = localAInstante("2026-11-10", "16:00");
  assert.deepEqual(revisarMini([f("09:00", "entrada")], aMediaTarde), []);
  assert.deepEqual(revisarMini([f("09:00", "entrada")]), ["sin_salida"]);
});

test("salida sin entrada", () => {
  assert.deepEqual(revisarMini([f("17:00", "salida")]), ["sin_entrada"]);
});

test("fichar a 90 m del centro está bien; a 500 m, no", () => {
  const a90m = { lat: 40.00081, lon: -3 };
  const a500m = { lat: 40.0045, lon: -3 };
  assert.deepEqual(revisarMini([f("09:00", "entrada", a90m), f("17:00", "salida")]), []);
  assert.deepEqual(revisarMini([f("09:00", "entrada", a500m), f("17:00", "salida")]), ["fuera_de_ubicacion"]);
});

test("un fichaje sin coordenadas no se da por fuera de ubicación", () => {
  const sinGps: Fichaje = { ...f("09:00", "entrada"), lat: undefined, lon: undefined };
  assert.deepEqual(revisarMini([sinGps, f("17:00", "salida")]), []);
});
