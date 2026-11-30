import { spawn, spawnSync } from "node:child_process";
import { closeSync, existsSync, mkdtempSync, openSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";

const windows = process.platform === "win32";
const wrangler = "node_modules/wrangler/bin/wrangler.js";
const puertos = [8788, 8787, 8799];
const procesos = [];
const python = windows ? "python" : "python3";
const bases = mkdtempSync(join(process.env.CQ_TEST_TMP || tmpdir(), "cuantito-"));
const env = {
  ...process.env, PERSIST: join(bases, "a"), PERSIST_B: join(bases, "b"), LEASE_COTIZAR_MS: "10000",
  XDG_CONFIG_HOME: join(bases, "config"), WRANGLER_LOG_PATH: join(bases, "wrangler-debug.log"), WRANGLER_SEND_METRICS: "false",
};
const bindings = [
  "ANTHROPIC_API_KEY=clave-falsa-de-prueba", "IA_URL_PRUEBA=http://127.0.0.1:8799",
  "CODIGO_DUENO=codigo-de-prueba-local-123", "PRUEBA_FALLOS=1", "LEASE_COTIZAR_MS=" + env.LEASE_COTIZAR_MS,
];
const piloto = [
  "TURNSTILE_SECRET=secreto-turnstile-prueba", "TURNSTILE_SITE=sitio-turnstile-prueba", "TURNSTILE_URL_PRUEBA=http://127.0.0.1:8799", "PILOTO_APROBACION=1",
];
const puertoListo = async (p) => {
  try {
    const r = await fetch("http://127.0.0.1:" + p + (p === 8799 ? "/llamadas" : "/api/config"), { signal: AbortSignal.timeout(2000) });
    return r.ok;
  } catch { return false; }
};
function servicio(nombre, args) {
  const log = openSync(join(bases, nombre + ".log"), "w");
  try {
    const p = spawn(process.execPath, args, { env, detached: !windows, stdio: ["ignore", log, log] });
    procesos.push(p);
    return p;
  } finally { closeSync(log); }
}
function lanzarWorker(p, inspector, base, vars) {
  return servicio("wrangler-" + p, [wrangler, "pages", "dev", "public", "--port", String(p), "--ip", "127.0.0.1",
    "--inspector-port", String(inspector), "--persist-to", base, ...vars.flatMap((b) => ["--binding", b])]);
}
function comando(programa, args) {
  const r = spawnSync(programa, args, { stdio: "inherit", env });
  if (r.error || r.status !== 0) throw r.error || new Error(programa + " " + args.join(" ") + " terminó con código " + r.status);
}
try {
  if (existsSync(".dev.vars") && /sk-ant/.test(readFileSync(".dev.vars", "utf8"))) throw new Error("Quita la clave real de .dev.vars antes de las pruebas locales.");
  if ((await Promise.all(puertos.map(puertoListo))).some(Boolean)) throw new Error("Los puertos 8787, 8788 y 8799 deben estar libres.");
  comando(python, ["tools/build.py"]);
  servicio("mock", ["tests/mock-ia.mjs"]);
  lanzarWorker(8788, 9231, env.PERSIST, bindings);
  lanzarWorker(8787, 9232, env.PERSIST_B, [...bindings, ...piloto]);
  let listos = false;
  for (let i = 0; !listos && i < 90; i++) {
    listos = (await Promise.all(puertos.map(puertoListo))).every(Boolean);
    if (procesos.some((p) => p.exitCode !== null)) break;
    if (!listos) await esperar(1000);
  }
  if (!listos) throw new Error("No arrancaron todos los servicios de prueba.");
  console.log("Bases y registros de pruebas en " + bases);
  const api = ["api.test.mjs", "reauditoria.test.mjs", "presupuesto-escalonado.test.mjs", "mejora-etiqueta.test.mjs", "dos-fotos.test.mjs"].map((f) => "tests/" + f);
  if (env.SIN_API !== "1") comando(process.execPath, ["--test", "--test-concurrency=1", ...(env.SOLO ? env.SOLO.trim().split(/\s+/) : api)]);
  if (env.SIN_NAVEGADOR !== "1") {
    const nav = ["navegador.cjs", "navegador-r2.cjs", "navegador-mas.cjs", "navegador-motor.cjs", "navegador-etiqueta.cjs", "navegador-dos-fotos.cjs"].map((f) => "tests/" + f);
    const solo = env.SOLO_NAV && resolve(env.SOLO_NAV);
    for (const f of solo && existsSync(solo) ? [solo] : solo ? nav.slice(1) : nav) comando(process.execPath, [f]);
  }
} catch (e) {
  console.error(e.message + " Registros en " + bases);
  process.exitCode = 1;
} finally {
  for (const p of procesos) {
    try {
      if (windows) {
        const cierre = spawnSync("taskkill.exe", ["/PID", String(p.pid), "/T", "/F"], { stdio: "ignore", timeout: 4000 });
        if (cierre.status !== 0) p.kill();
      } else process.kill(-p.pid, "SIGTERM");
    } catch { /* El proceso ya terminó. */ }
    p.unref();
  }
}
