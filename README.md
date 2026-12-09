# Control horario

Cruza los **fichajes** de la plantilla con la **planificación de turnos**, detecta las incidencias de horario y de ubicación, y **avisa al responsable de cada empresa** con un mensaje corto, pensado para leerse en el móvil.

> **Demo con datos inventados.** Está inspirada en un tipo de problema que he resuelto en producción, pero el código está escrito desde cero para este repositorio y las empresas, centros, personas y fichajes son ficticios. No contiene nada de ningún cliente.

---

## El problema

Un grupo con varias empresas usa una herramienta de fichajes, pero los turnos se planifican aparte. Cada semana alguien tiene que comparar las dos cosas a mano: quién llegó tarde, quién se fue antes, quién no fichó, quién fichó desde casa en vez de en su centro…

Automatizarlo parece fácil y tiene trampas:

- **Los fichajes llegan en UTC y los turnos están en hora de Madrid.** Si no conviertes bien, cada cambio de hora da una semana entera de retrasos falsos.
- **Los turnos de noche acaban al día siguiente.** Si agrupas por día del calendario, la salida de las 06:00 cae en otro día y salen dos incidencias falsas.
- **Hay que avisar solo de lo nuevo.** Si el aviso llega dos veces, la gente deja de leerlo.

## Cómo funciona

```mermaid
flowchart LR
    A[API de fichajes<br/>o archivo exportado] --> V{¿Registro válido?}
    V -- no --> D[Descartado<br/>con el motivo]
    V -- sí --> C[Asignar cada fichaje<br/>a su turno]
    P[Planificación<br/>de turnos] --> C
    C --> I[Detectar incidencias<br/>en turnos cerrados]
    I --> N{¿Ya avisada?}
    N -- sí --> F[Solo en el informe]
    N -- no --> W[Un aviso por empresa<br/>archivo o webhook]
    W --> E[Se marca como avisada<br/>solo si el envío fue bien]
```

1. **Lee los fichajes** de una API REST paginada (con token y reintentos) o de un archivo exportado. Cada registro se valida por separado: uno roto se descarta con su motivo y no tumba la revisión.
2. **Asigna cada fichaje a su turno** por ventana de tiempo (de 3 h antes del inicio a 4 h después del fin), no por día del calendario. Así el turno de 22:00 a 06:00 recoge su salida.
3. **Detecta incidencias solo en turnos cerrados.** A alguien que sigue trabajando no se le avisa de que "falta la salida".
4. **Agrupa un aviso por empresa** y lo entrega. Cada incidencia tiene un identificador estable; las que ya se avisaron no se repiten. Si un envío falla, no se marca, y la siguiente ejecución lo reintenta.

### Qué detecta

| Incidencia | Gravedad | Cuándo |
|---|---|---|
| Sin fichar | 🔴 alta | Turno sin ningún fichaje |
| Fuera de ubicación | 🔴 alta | Fichaje más lejos del centro de lo permitido (radio por centro) |
| Retraso | 🟠 media | Entrada más de 5 min tarde |
| Salida anticipada | 🟠 media | Salida más de 5 min antes de tiempo |
| Sin entrada / sin salida | 🟠 media | Falta uno de los dos fichajes |
| Fichaje sin turno | 🟠 media | Fichajes en un día sin turno previsto |
| Horas extra | ⚪ info | Salida más de 30 min después del fin |

Las tolerancias se pueden cambiar (`CONFIG_POR_DEFECTO` en `src/incidencias.ts`). Una doble pulsación al fichar (dos entradas en menos de 2 min) cuenta como un solo fichaje.

## Pruébalo

Necesitas Node.js 22.18 o superior (ejecuta TypeScript directamente, sin compilar).

```bash
npm install
npm run demo
```

Revisa la semana de ejemplo (`ejemplos/`): 5 personas de 3 empresas, 24 turnos y 50 fichajes. La semana cruza a propósito el cambio al horario de invierno, incluye un turno de noche y trae dos registros que hay que descartar:

```text
Revisión del 2026-10-22 al 2026-10-28 · 24 turnos · 48 fichajes

🟠 2026-10-23 E02  Salida a las 16:20 (turno hasta 17:00): 40 min antes.
🟠 2026-10-24 E05  Ha fichado sin turno previsto (entrada 09:02, salida 12:31).
🔴 2026-10-26 E02  Entrada a las 08:59 a 2,5 km de Tienda centro (se aceptan 100 m).
⚪ 2026-10-26 E04  Salida a las 16:10 (turno hasta 15:00): 70 min de más.
🟠 2026-10-27 E01  Entrada a las 06:18 (turno desde 06:00): 18 min tarde.
🟠 2026-10-27 E03  Falta la salida (turno hasta 06:00).
🔴 2026-10-28 E04  No ha fichado en todo el turno (07:00–15:00).
⚠️  Descartado: instante: fecha y hora no válida (se espera ISO 8601)
⚠️  Descartado: empleado desconocido: E99

7 incidencias nuevas · 3 avisos enviados · informe en salida/informe.md
```

Deja en `salida/` el informe (`informe.md` e `incidencias.json`) y un aviso por empresa en `salida/avisos/`. Este es el de la empresa de logística:

```text
Incidencias de horario · Logística Ejemplo S.L. (3 nuevas)

🔴 Pablo Ortega, mié 28/10: No ha fichado en todo el turno (07:00–15:00).
🟠 Nuria Sáez, mar 27/10: Falta la salida (turno hasta 06:00).
⚪ Pablo Ortega, lun 26/10: Salida a las 16:10 (turno hasta 15:00): 70 min de más.
```

Si lo vuelves a lanzar sin `--forzar`, dice `0 incidencias nuevas` y no avisa a nadie.

### Por API

```bash
npm run demo:api
```

Arranca una API de fichajes simulada (`mock/api-fichajes.ts`, paginada, con token) que **falla a propósito una vez** con un 503, y lanza la revisión contra ella. El cliente reintenta y el resultado es el mismo que con el archivo.

Contra una API real que siga ese formato (descrito al principio de `src/fuentes/api.ts`; para otra herramienta solo hay que adaptar ese archivo):

```bash
FICHAJES_TOKEN=... node src/cli.ts --desde 2026-10-22 --hasta 2026-10-28 --api https://tu-api
```

### Mandar los avisos

Con `--webhook URL`, cada aviso se manda por `POST` como JSON (`destino`, `empresa`, `texto` e `incidencias`) en vez de guardarse en un archivo. Lo normal es apuntarlo a un webhook de n8n que lo reenvíe por WhatsApp, Telegram o correo. Si el webhook no responde 2xx, el aviso no se marca y se reintenta en la siguiente ejecución.

## Decisiones

- **Hora local con `Intl`, sin librerías.** La conversión entre UTC y hora de Madrid está en `src/tiempo.ts` y hay pruebas a los dos lados del cambio de hora.
- **Turno por ventana, no por día.** Cada fichaje va al turno cuya ventana lo contiene y cuya hora de referencia (inicio para entradas, fin para salidas) queda más cerca. Por eso la revisión carga también el día anterior y el siguiente al periodo, aunque solo informa de lo que es del periodo.
- **Un registro roto no para nada.** Se valida con zod registro a registro; lo que no sirve sale en el informe con el motivo.
- **Idempotente.** `salida/.avisadas.json` guarda lo avisado, y se escribe después de cada envío correcto, no al final.
- **La fuente y el canal se pueden cambiar.** `FuenteFichajes` y `Notificador` son interfaces pequeñas; añadir otra herramienta de fichajes u otro canal no toca la lógica.

## Pruebas

```bash
npm test         # 20 pruebas
npm run typecheck
```

Cubren las 7 incidencias exactas de la semana de ejemplo, el cambio de hora, el turno de noche (también cuando la revisión empieza justo después de uno), los límites de tolerancia y de distancia, la doble pulsación, el turno aún abierto, la paginación con reintento y el error 401, el webhook, la idempotencia y el reintento de un aviso fallido.

## Estructura

```text
src/
  cli.ts             línea de comandos
  procesar.ts        orquesta una revisión, idempotencia e informe
  incidencias.ts     asigna fichajes a turnos y detecta incidencias
  tiempo.ts          UTC ↔ hora de Madrid
  geo.ts             distancia entre coordenadas
  avisos.ts          redacta un aviso por empresa; archivo o webhook
  fuentes/           archivo exportado o API REST
  tipos.ts           esquemas zod de los datos
mock/api-fichajes.ts API simulada para probar sin cuenta real
scripts/             genera los datos de ejemplo y la demo por API
ejemplos/            la semana de ejemplo
```

## Qué no cubre

Es una demo, no un producto. No incluye pausas dentro de la jornada, turnos partidos ni ausencias justificadas (vacaciones, bajas), que en un caso real vendrían de la misma planificación. La zona horaria es fija (Madrid). Los avisos se agrupan por empresa; en un caso real se podrían agrupar por centro o por encargado.
