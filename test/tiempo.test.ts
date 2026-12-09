import assert from "node:assert/strict";
import { test } from "node:test";
import { distanciaMetros } from "../src/geo.ts";
import { diaCorto, fechaLocal, horaLocal, localAInstante, sumarDias } from "../src/tiempo.ts";

test("las 08:00 de Madrid son las 06:00 UTC en verano y las 07:00 UTC en invierno", () => {
  assert.equal(localAInstante("2026-10-23", "08:00"), Date.parse("2026-10-23T06:00:00Z"));
  assert.equal(localAInstante("2026-10-26", "08:00"), Date.parse("2026-10-26T07:00:00Z"));
});

test("convierte un instante a fecha y hora de Madrid, también cerca de medianoche", () => {
  const ms = Date.parse("2026-10-26T23:30:00Z"); // 00:30 del 27 en Madrid
  assert.equal(fechaLocal(ms), "2026-10-27");
  assert.equal(horaLocal(ms), "00:30");
});

test("sumarDias cruza meses y años", () => {
  assert.equal(sumarDias("2026-10-31", 1), "2026-11-01");
  assert.equal(sumarDias("2026-12-31", 1), "2027-01-01");
});

test("diaCorto pone el día de la semana", () => {
  assert.equal(diaCorto("2026-10-24"), "sáb 24/10");
});

test("distanciaMetros da 0 en el mismo punto y unos 111 km por grado de latitud", () => {
  assert.equal(distanciaMetros({ lat: 40, lon: -3 }, { lat: 40, lon: -3 }), 0);
  const grado = distanciaMetros({ lat: 40, lon: -3 }, { lat: 41, lon: -3 });
  assert.ok(Math.abs(grado - 111_195) < 50, `salió ${grado}`);
});
