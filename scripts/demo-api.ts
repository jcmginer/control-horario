// Demo completa por API: arranca la API simulada (con un fallo puntual para
// que se vea el reintento) y lanza la revisión contra ella en otro proceso.
//
// Uso: node scripts/demo-api.ts

import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { crearApiSimulada } from "../mock/api-fichajes.ts";

const registros = JSON.parse(readFileSync("ejemplos/fichajes.json", "utf8"));
const api = crearApiSimulada({ registros, token: "demo", fallarUnaVez: true });
await new Promise<void>((listo) => api.listen(0, "127.0.0.1", listo));
const { port } = api.address() as AddressInfo;

const argumentos = ["src/cli.ts", "--desde", "2026-10-22", "--hasta", "2026-10-28"];
argumentos.push("--api", `http://127.0.0.1:${port}`, "--salida", "salida-api", "--forzar");

const codigo = await new Promise<number>((fin) => {
  spawn(process.execPath, argumentos, { stdio: "inherit", env: { ...process.env, FICHAJES_TOKEN: "demo" } }).on(
    "exit",
    (c) => fin(c ?? 1),
  );
});

api.close();
process.exit(codigo);
