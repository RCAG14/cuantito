# Cuantito (página + app instalable)

Cloudflare Pages + D1 (cuentas, pagos, live). Los archivos (datos de cada cuenta, comprobantes, QR) también se guardan en D1, sin R2.

## Publicar (Windows, desde esta carpeta)
```
npm install
npx wrangler login
npx wrangler d1 create cuantito            # ya hecho: el database_id está en wrangler.toml
npx wrangler pages project create cuantito --production-branch main
npm run deploy
```
La primera cuenta que se registre con el WhatsApp de ADMIN_WA (wrangler.toml) es la del dueño y ve el Panel del dueño (/admin).

IA opcional: `npx wrangler pages secret put ANTHROPIC_API_KEY --project-name cuantito`. Sin ella la app funciona en "Modo ejemplo" y todo lo demás anda.

## Lector del live
Carpeta `extension/` (también se descarga desde la página: /cuantito-live.zip). En Brave: brave://extensions › Modo desarrollador › Cargar descomprimida › elegir la carpeta `extension`.

`tools/build.py` arma `public/index.html` desde `../cuantito/app/index.html`. El zip ya trae `public/index.html` armado: `npm run deploy` publica tal cual.

## GitHub (se publica solo)
- Rama `main` → https://cuantito.pages.dev (la de los clientes).
- Rama `pruebas` → https://pruebas.cuantito.pages.dev (copia para probar, con base de datos aparte `cuantito-pruebas`).
Cada cambio que se guarda en GitHub se publica solo con `.github/workflows/publicar.yml`. Necesita en GitHub › Settings › Secrets and variables › Actions: `CLOUDFLARE_API_TOKEN` (la cuenta de Cloudflare ya está en el archivo).
`app/` es el código de la app; `npm run build` arma `public/index.html` desde ahí.

## Pruebas (IA simulada, no gasta saldo)
`bash tests/correr.sh` (o `npm test`) levanta bases locales nuevas, una IA simulada y dos servidores (uno normal y otro con
anti-robots y aprobación manual activados), y corre:
- `tests/api.test.mjs`: seguridad, pagos, cupos, presupuesto, catálogo, idempotencia.
- `tests/mejora-etiqueta.test.mjs`: pedir la etiqueta en vez de gastar, mejorar la misma cotización sin descontar otra, Gratis cuenta errores, otro producto, tope por caso.
- `tests/reauditoria.test.mjs`: inventario atómico, cotización con cortes y cancelación, presupuesto, pagos y reversión, contraseña, 2 pasos, anti-robots, piloto.
- `tests/navegador.cjs`, `tests/navegador-r2.cjs`, `tests/navegador-mas.cjs`, `tests/navegador-motor.cjs` y `tests/navegador-etiqueta.cjs`: flujos en el navegador (cliente en celular, panel del dueño, cambio de cuenta, recargar a la mitad, registro desde /app y /negocio, botón «+» con cotización rápida y profunda, pasar del cotizador rápido al inventario, menú ☰ y barra del plan, resultado preliminar del motor 1.2, aviso y mejora con la etiqueta). `SOLO_NAV=tests/archivo.cjs` corre solo uno. Con `CAPTURAS=carpeta` guarda capturas.
- `bash tests/ensayo-migracion.sh`: la versión publicada crea datos (con repetidos), la nueva se detiene sin borrar nada, el dueño resuelve, migra, y se vuelve atrás.
En GitHub corren solas en cada PR y antes de publicar: si una falla, no se publica.

## Variables y secretos en Cloudflare (nunca en el código)
| Nombre | Para qué | Obligatorio |
|---|---|---|
| `ANTHROPIC_API_KEY` | Cotizar con IA. Sin ella, la app ofrece cotizar por WhatsApp. | Para cotizar |
| `CODIGO_DUENO` | Código secreto (12+ caracteres) para crear o activar la cuenta del dueño. Después de usarlo, se puede borrar. | Una vez |
| `PRESUPUESTO_DIARIO_USD` | Tope de gasto de IA por día (2 por defecto). | No |
| `PRESUPUESTO_TOTAL_USD` | Lo que cargaste EN TOTAL en Anthropic (4 por defecto). Súbelo solo cuando recargues saldo. | No |
| `TOPE_DIARIO` | Máximo de cotizaciones por día en todo el sitio (60 por defecto). | No |
| `TURNSTILE_SITE` y `TURNSTILE_SECRET` | Casilla «No soy un robot» de Cloudflare (gratis) en el registro. Van las DOS: con una sola no se activa y el panel avisa en amarillo. | Recomendado |
| `PILOTO_APROBACION` | Pon `1` para que las cuentas gratis nuevas no coticen hasta que tú las apruebes en el panel (botón «Aprobar»). Las que pagan se aprueban solas. | Recomendado al inicio |
| `PBKDF2_ITER` | Vueltas para guardar contraseñas (100000 por defecto). Súbelo solo después de «Medir» en el panel (ver abajo). | No |
| `SAL_LIMITES` | Sal para las huellas de IP de los límites anti-abuso. | No |
Pruebas (Preview) y en vivo (Production) tienen cada una sus propios valores y su propia base de datos.
`PRUEBA_FALLOS`, `IA_URL_PRUEBA`, `TURNSTILE_URL_PRUEBA` y `LEASE_COTIZAR_MS` son SOLO para las pruebas en la computadora: nunca los pongas en Cloudflare.

## Seguridad de la cuenta del dueño
- Contraseña de 12 caracteres o más. Cámbiala en «Mi cuenta › Cambiar contraseña»: se cierran todos los demás aparatos y se desconecta el lector del live.
- Activa la verificación en 2 pasos en el panel (sección «Seguridad de tu cuenta») con Google Authenticator u otra app gratis. Guarda en PAPEL los 8 códigos de recuperación: cada uno sirve una vez si pierdes el celular.
- Si alguien ocupó tu número antes de que crearas tu cuenta: entra a `/app?dueno` con tu `CODIGO_DUENO`. Se pone una contraseña nueva y se cierran todas las sesiones anteriores de esa cuenta. Revisa el correo que te muestra.
- Contraseñas (PBKDF2): hoy 100 mil vueltas. Es menos de lo que se recomienda hoy (600 mil) y queda como excepción documentada: en el plan gratis de Cloudflare cada pedido tiene poco tiempo de CPU y todavía no se midió en el servidor real. En el panel, «Medir en este servidor» dice cuánto tarda. Si subes `PBKDF2_ITER`, cada persona pasa al número nuevo cuando vuelve a entrar. **Cuidado:** si después vuelves a una versión anterior del código, quienes ya pasaron al número nuevo no podrán entrar (la versión anterior no entiende ese formato). Antes de volver atrás, deja `PBKDF2_ITER` sin poner y usa «Clave temporal» para esas cuentas.

## Si un cliente olvidó su contraseña
No hay recuperación automática por correo todavía. Procedimiento:
1. Que te escriba desde el WhatsApp de su cuenta (no de otro número).
2. Pídele el correo con el que se registró y, si pagó, el número de operación de su depósito. Compáralos con el panel.
3. Si todo coincide, toca «Clave temporal» en su fila: se cierran sus sesiones y se muestra una clave UNA sola vez. Mándasela por ese WhatsApp y pídele que la cambie en «Mi cuenta».
4. Si algo no coincide, no la des.

## Pagos
- Aprueba solo con lo que ves en TU banco (no en la captura): banco, número de operación, monto y fecha. Banco + número de operación no se pueden usar dos veces. Si llegó menos que el precio del plan, no se puede activar: recházalo.
- Para probar el cobro: paga el precio completo del plan (por ejemplo 49 Bs) a tu propio QR y apruébalo. Nunca pruebes con 1 Bs: el sistema no lo deja activar.
- «Revertir» (devolución o depósito que no llegó) deja la cuenta como estaba y anula la comisión si no la pagaste. La devolución de dinero la haces tú desde tu banco.

## Presupuesto de IA
El panel muestra lo gastado hoy, lo gastado en total y lo que queda (calculado con los precios públicos). Cada cotización en curso
reserva US$ 0,10; si una se corta sin saber cuánto costó, se deja reservada (no se cuenta como 0).
**Presupuesto escalonado:** si en la primera vuelta hay menos de 2 fuentes del modelo exacto, ningún precio en Bolivia, ninguna fuente
del modelo o precios contradictorios (más del doble), esa cotización amplía su reserva hasta US$ 0,30 y hace una segunda búsqueda
(hasta 5 búsquedas más). Ampliar nunca usa el último 15 % del día ni el último 5 % del saldo, y los gratis solo dentro de su cupo.
Sin ninguna fuente verificable no se da precio (sale «no cotizable» y no se descuenta). En el panel, la versión dice «ampliada». Cada tanto, copia el gasto
total que dice console.anthropic.com en «Igualar con la consola». Los gratis tienen su propio cupo (60 % del día); los pagados
tienen prioridad, pero si se acaba el tope del día o el saldo, también se pausan hasta el día siguiente o hasta que recargues.

## Motor de cotización (1.2)
1. Identifica marca, modelo y variante (rápido, sin internet). Si ese modelo ya se investigó en los últimos 7 días (misma ciudad y dólar), sale del catálogo en segundos.
2. Si no, lanza **tres búsquedas a la vez**: precio de origen (1 búsqueda), mismo modelo en Bolivia (2) y parecidos en Bolivia (1).
   Si la foto no deja leer marca ni modelo: origen 1, Bolivia 1 y parecidos 1.
   Apenas hay un precio del **mismo modelo** con fuente, la app muestra un **resultado preliminar** (rango, sin decir si comprar o no).
3. Una revisión final corta (sin internet) junta todo y decide; el resultado final reemplaza solo al preliminar.
4. Solo si faltan fuentes o se contradicen **y el modelo es seguro**: segunda vuelta dirigida (también en paralelo), que nunca pasa de US$ 0,12 por cotización.
   Si el modelo NO es seguro, no gasta en una segunda vuelta: entrega lo que hay y **pide la foto de la etiqueta**.

## Mejorar con la etiqueta (30-nov-2026)
- Debajo de cada resultado que no es «alta» (y siempre que falta el modelo) sale «¿Quieres mayor precisión?»: foto de la etiqueta o marca y modelo escritos.
- Es la **misma cotización** (columna `caso`): la primera mejora dentro de 24 h no descuenta otra. Si la primera no dio precio, se permiten 2 intentos.
- Si la etiqueta es de otro producto, avisa (409 `otro_producto`) y no descuenta; para ese producto hay que hacer una cotización nueva.
- Tope por cotización completa (foto + etiqueta): US$ 0,30. Umbral de precaución: US$ 0,12. Meta: US$ 0,06 por resultado útil (el panel marca ámbar arriba de 0,06 y rojo arriba de 0,08).
- Sin fuentes verificables no se inventa precio: sale «Falta un dato para darte el precio» y se pide la etiqueta, conservando la cotización.
- **Plan Gratis: 3 por semana y cada intento cuenta, también los errores** (cancelar no cuenta, mejorar no cuenta otra). **Planes pagados: los errores no cuentan.**
- El panel tiene «Por cotización completa (foto + etiqueta)»: costo por caso, por resultado útil, cuántas pidieron etiqueta y cuántas se mejoraron.
- Volver atrás: publicar el commit anterior en `pruebas`. La migración 9 solo agrega columnas (`caso`, `datos`, `refinando`, `cobro`, `intentos.cupo`); el código anterior las ignora.
- La investigación sigue en el servidor aunque el celular cambie de pantalla o se desconecte; al volver, el resultado se recupera. Cuenta como una sola cotización.
- Con confianza «baja», la app no dice BARATO/CARO: avisa que falta información.
- Cada cotización guarda cuánto tardó cada paso y cuánto costó; el panel compara motor 1.1 vs 1.2 con datos reales y tiene «Comparar motores» (cotiza un producto con los dos a la vez).
- Volver al motor anterior sin tocar código: variable `MOTOR=1.1` en Cloudflare.
- `bash tests/banco-motores.sh` compara la forma de los dos motores con la IA simulada y tiempos simulados (no mide precisión real).

## Base de datos
Los cambios de la base son migraciones numeradas en `functions/api/[[path]].js` (`MIGRACIONES`): solo agregan columnas, tablas e índices, nunca borran.
Antes de publicar en vivo: respaldo con `npx wrangler d1 export cuantito --remote --output respaldo.sql`.
Volver atrás: publicar el commit anterior. Las columnas nuevas quedan en la base y el código anterior las ignora.
**No vuelvas a activar cobros ni la IA en una versión anterior a esta**: las anteriores no tienen las protecciones de pagos y presupuesto.
Si una migración falla (por ejemplo, por datos repetidos), Cuantito entra en mantenimiento: se puede entrar y ver todo, pero no
crear cuentas, cotizar ni recibir pagos. Nada se borra. El panel dice qué está repetido; resuélvelo (rechaza el pago que sobra o
«Quitar correo» en la cuenta que no corresponde) y toca «Reintentar».
