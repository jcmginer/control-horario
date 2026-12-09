// Genera los datos de ejemplo de ejemplos/: un grupo ficticio de tres
// empresas, una semana de turnos y sus fichajes.
//
// La semana elegida cruza el cambio al horario de invierno (domingo 25 de
// octubre de 2026), y los fichajes se guardan en UTC, como los daría una API.
// Lleva estas trampas a propósito:
//   - entrada justo en el límite de la tolerancia (no es incidencia)
//   - una doble pulsación al fichar (no es incidencia)
//   - un turno de noche que acaba al día siguiente
//   - un registro con la hora mal escrita y otro de una persona desconocida
//
// Uso: node scripts/generar-ejemplo.ts

import { mkdirSync, writeFileSync } from "node:fs";
import { localAInstante, sumarDias } from "../src/tiempo.ts";
import type { Fichaje, Grupo, Turno } from "../src/tipos.ts";

const grupo: Grupo = {
  empresas: [
    { id: "panaderia", nombre: "Panadería Ejemplo S.L.", responsable: "responsable-panaderia" },
    { id: "logistica", nombre: "Logística Ejemplo S.L.", responsable: "responsable-logistica" },
    { id: "clinica", nombre: "Clínica Ejemplo S.L.", responsable: "responsable-clinica" },
  ],
  centros: [
    { id: "obrador", nombre: "Obrador", lat: 40.4251, lon: -3.6912, radio_m: 150 },
    { id: "tienda", nombre: "Tienda centro", lat: 40.4189, lon: -3.7024, radio_m: 100 },
    { id: "almacen", nombre: "Almacén", lat: 40.3712, lon: -3.6523, radio_m: 300 },
    { id: "clinica", nombre: "Clínica", lat: 40.4372, lon: -3.6795, radio_m: 100 },
  ],
  empleados: [
    { id: "E01", nombre: "Lucía Ferrer", empresa: "panaderia" },
    { id: "E02", nombre: "Marcos Vidal", empresa: "panaderia" },
    { id: "E03", nombre: "Nuria Sáez", empresa: "logistica" },
    { id: "E04", nombre: "Pablo Ortega", empresa: "logistica" },
    { id: "E05", nombre: "Irene Campos", empresa: "clinica" },
  ],
};

// Horario de cada persona y los días que trabaja (laborables de la semana).
const LABORABLES = ["2026-10-22", "2026-10-23", "2026-10-26", "2026-10-27", "2026-10-28"];
const horarios = [
  { empleado: "E01", centro: "obrador", inicio: "06:00", fin: "14:00", dias: LABORABLES },
  { empleado: "E02", centro: "tienda", inicio: "09:00", fin: "17:00", dias: LABORABLES },
  { empleado: "E03", centro: "almacen", inicio: "22:00", fin: "06:00", dias: ["2026-10-22", "2026-10-23", "2026-10-26", "2026-10-27"] },
  { empleado: "E04", centro: "almacen", inicio: "07:00", fin: "15:00", dias: LABORABLES },
  { empleado: "E05", centro: "clinica", inicio: "08:00", fin: "15:00", dias: LABORABLES },
];

// Lo que pasó de verdad, cuando no fue lo normal. null = no fichó.
type Real = { entrada?: string | null; salida?: string | null; lejos?: boolean; dobleEntrada?: boolean };
const excepciones: Record<string, Real> = {
  "E01 2026-10-22": { entrada: "06:05" }, // justo en el límite: no es retraso
  "E01 2026-10-27": { entrada: "06:18" }, // retraso
  "E02 2026-10-23": { salida: "16:20" }, // salida anticipada
  "E02 2026-10-26": { lejos: true }, // ficha la entrada lejos de la tienda
  "E03 2026-10-27": { salida: null }, // turno de noche sin salida
  "E04 2026-10-26": { salida: "16:10" }, // horas extra
  "E04 2026-10-28": { entrada: null, salida: null }, // no viene
  "E05 2026-10-22": { entrada: "07:58", dobleEntrada: true }, // doble pulsación
};

const turnos: Turno[] = [];
const fichajes: (Fichaje | Record<string, unknown>)[] = [];
let n = 0;
const id = () => `F${String(++n).padStart(4, "0")}`;

// Pequeñas variaciones deterministas para que no fichen todos al segundo.
const variacion = (i: number) => [-4, -2, -6, -1, -3][i % 5];
const cerca = (c: { lat: number; lon: number }, i: number) => ({
  lat: +(c.lat + ((i % 3) - 1) * 0.0002).toFixed(6),
  lon: +(c.lon + ((i % 2) - 0.5) * 0.0003).toFixed(6),
});

function fichar(empleado: string, fecha: string, hora: string, tipo: "entrada" | "salida", donde: { lat: number; lon: number }) {
  fichajes.push({ id: id(), empleado, instante: new Date(localAInstante(fecha, hora)).toISOString(), tipo, ...donde });
}

function mover(hora: string, minutos: number): string {
  const [h, m] = hora.split(":").map(Number);
  const total = (h * 60 + m + minutos + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

for (const [k, h] of horarios.entries()) {
  const centro = grupo.centros.find((c) => c.id === h.centro)!;
  for (const [i, fecha] of h.dias.entries()) {
    turnos.push({ empleado: h.empleado, fecha, inicio: h.inicio, fin: h.fin, centro: h.centro });
    const real = excepciones[`${h.empleado} ${fecha}`] ?? {};
    const entrada = real.entrada === undefined ? mover(h.inicio, variacion(i + k)) : real.entrada;
    const salida = real.salida === undefined ? mover(h.fin, 3 + (i % 3)) : real.salida;
    const fechaSalida = h.fin <= h.inicio ? sumarDias(fecha, 1) : fecha;

    if (entrada) {
      const donde = real.lejos ? { lat: 40.4005, lon: -3.7201 } : cerca(centro, i);
      fichar(h.empleado, fecha, entrada, "entrada", donde);
      if (real.dobleEntrada) fichar(h.empleado, fecha, mover(entrada, 1), "entrada", donde);
    }
    if (salida) fichar(h.empleado, fechaSalida, salida, "salida", cerca(centro, i + 1));
  }
}

// Irene ficha el sábado, que no tiene turno.
const clinica = grupo.centros.find((c) => c.id === "clinica")!;
fichar("E05", "2026-10-24", "09:02", "entrada", cerca(clinica, 0));
fichar("E05", "2026-10-24", "12:31", "salida", cerca(clinica, 1));

// Dos registros que hay que descartar.
fichajes.push({ id: id(), empleado: "E02", instante: "2026-10-27 25:00", tipo: "entrada" });
fichajes.push({ id: id(), empleado: "E99", instante: new Date(localAInstante("2026-10-27", "08:00")).toISOString(), tipo: "entrada" });

fichajes.sort((a, b) => String(a.instante).localeCompare(String(b.instante)));

mkdirSync("ejemplos", { recursive: true });
writeFileSync("ejemplos/grupo.json", `${JSON.stringify(grupo, null, 2)}\n`);
writeFileSync("ejemplos/planificacion.json", `${JSON.stringify(turnos, null, 2)}\n`);
writeFileSync("ejemplos/fichajes.json", `${JSON.stringify(fichajes, null, 2)}\n`);
console.log(`ejemplos/: ${grupo.empleados.length} personas, ${turnos.length} turnos, ${fichajes.length} fichajes`);
