import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { crearApiSimulada } from "../mock/api-fichajes.ts";
import { notificadorWebhook, type Aviso, type Notificador } from "../src/avisos.ts";
import { fuenteApi } from "../src/fuentes/api.ts";
import { fuenteArchivo } from "../src/fuentes/archivo.ts";
import { cargarDatos, revisar } from "../src/procesar.ts";

const ruta = (archivo: string) => new URL(`../ejemplos/${archivo}`, import.meta.url).pathname;
const { grupo, turnos } = await cargarDatos(ruta("grupo.json"), ruta("planificacion.json"));
const base = {
  grupo,
  turnos,
  fuente: fuenteArchivo(ruta("fichajes.json")),
  desde: "2026-10-22",
  hasta: "2026-10-28",
  ahora: Date.parse("2026-12-01T00:00:00Z"),
};

function buzon(): Notificador & { recibidos: Aviso[] } {
  const recibidos: Aviso[] = [];
  return { recibidos, enviar: async (a) => void recibidos.push(a) };
}

test("avisa una vez por empresa y no repite en la siguiente ejecución", async () => {
  const carpetaSalida = await mkdtemp(join(tmpdir(), "horario-"));
  const primero = buzon();
  const r1 = await revisar({ ...base, carpetaSalida, notificador: primero });
  assert.equal(r1.nuevas.length, 7);
  assert.deepEqual(primero.recibidos.map((a) => a.destino).sort(), [
    "responsable-clinica",
    "responsable-logistica",
    "responsable-panaderia",
  ]);
  assert.equal(r1.descartados.length, 2);

  const segundo = buzon();
  const r2 = await revisar({ ...base, carpetaSalida, notificador: segundo });
  assert.equal(r2.incidencias.length, 7);
  assert.equal(r2.nuevas.length, 0);
  assert.equal(segundo.recibidos.length, 0);

  const informe = await readFile(join(carpetaSalida, "informe.md"), "utf8");
  assert.match(informe, /Incidencias: 7 \(0 nuevas\)/);
});

test("si un aviso falla, no se marca y se reintenta en la siguiente ejecución", async () => {
  const carpetaSalida = await mkdtemp(join(tmpdir(), "horario-"));
  const caeLogistica: Notificador = {
    enviar: async (a) => {
      if (a.destino === "responsable-logistica") throw new Error("sin conexión");
    },
  };
  const r1 = await revisar({ ...base, carpetaSalida, notificador: caeLogistica });
  assert.equal(r1.avisosEnviados, 2);
  assert.deepEqual(r1.avisosFallidos, [{ destino: "responsable-logistica", error: "sin conexión" }]);

  const segundo = buzon();
  const r2 = await revisar({ ...base, carpetaSalida, notificador: segundo });
  assert.deepEqual(segundo.recibidos.map((a) => a.destino), ["responsable-logistica"]);
  assert.equal(r2.nuevas.length, 3);
});

test("la API paginada da lo mismo que el archivo, aunque falle una vez", async () => {
  const registros = JSON.parse(await readFile(ruta("fichajes.json"), "utf8"));
  const api = crearApiSimulada({ registros, token: "secreto", fallarUnaVez: true, porPagina: 7 });
  await new Promise<void>((ok) => api.listen(0, "127.0.0.1", ok));
  const url = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
  try {
    const desdeArchivo = await fuenteArchivo(ruta("fichajes.json")).leer("2026-10-22", "2026-10-29");
    const desdeApi = await fuenteApi({ url, token: "secreto", esperaBaseMs: 1 }).leer("2026-10-22", "2026-10-29");
    assert.deepEqual(desdeApi.fichajes, desdeArchivo.fichajes);
    assert.equal(desdeApi.descartados.length, 1);

    await assert.rejects(fuenteApi({ url, token: "otro", esperaBaseMs: 1 }).leer("2026-10-22", "2026-10-29"), /respondió 401/);
  } finally {
    api.close();
  }
});

test("el webhook recibe el aviso como JSON y un error del webhook se nota", async () => {
  const recibidos: unknown[] = [];
  let estado = 200;
  const servidor = createServer((req, res) => {
    let cuerpo = "";
    req.on("data", (t) => (cuerpo += t));
    req.on("end", () => {
      recibidos.push(JSON.parse(cuerpo));
      res.writeHead(estado).end();
    });
  });
  await new Promise<void>((ok) => servidor.listen(0, "127.0.0.1", ok));
  const url = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}/aviso`;
  try {
    const aviso: Aviso = { destino: "d", empresa: "E", texto: "hola", incidencias: ["x"] };
    await notificadorWebhook(url).enviar(aviso);
    assert.deepEqual(recibidos, [aviso]);
    estado = 500;
    await assert.rejects(notificadorWebhook(url).enviar(aviso), /respondió 500/);
  } finally {
    servidor.close();
  }
});

test("empezar la revisión el día después de un turno de noche no da un fichaje sin turno falso", async () => {
  const carpetaSalida = await mkdtemp(join(tmpdir(), "horario-"));
  // El turno de noche del 22 acaba a las 06:00 del 23, que es el primer día revisado.
  const r = await revisar({ ...base, desde: "2026-10-23", carpetaSalida, notificador: buzon() });
  assert.ok(!r.incidencias.some((i) => i.tipo === "fichaje_sin_turno" && i.empleado === "E03"));
  assert.equal(r.incidencias.length, 7);
});

test("rechaza una planificación que apunta a una persona que no existe", async () => {
  const { writeFile } = await import("node:fs/promises");
  const carpeta = await mkdtemp(join(tmpdir(), "horario-"));
  const plan = join(carpeta, "plan.json");
  await writeFile(plan, JSON.stringify([{ empleado: "E77", fecha: "2026-10-22", inicio: "08:00", fin: "15:00", centro: "clinica" }]));
  await assert.rejects(cargarDatos(ruta("grupo.json"), plan), /empleado desconocido E77/);
});
