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
`bash tests/correr.sh` (o `npm test`) levanta una base local nueva, una IA simulada y el servidor, y corre:
- `tests/api.test.mjs`: seguridad, pagos, cupos, presupuesto, catálogo, idempotencia (27 pruebas).
- `tests/navegador.cjs`: flujos en el navegador (cliente en celular y panel del dueño). Con `CAPTURAS=carpeta` guarda capturas.
En GitHub corren solas en cada PR y antes de publicar: si una falla, no se publica.

## Variables y secretos en Cloudflare (nunca en el código)
| Nombre | Para qué | Obligatorio |
|---|---|---|
| `ANTHROPIC_API_KEY` | Cotizar con IA. Sin ella, la app ofrece cotizar por WhatsApp. | Para cotizar |
| `CODIGO_DUENO` | Código secreto (12+ caracteres) para crear o activar la cuenta del dueño. Después de usarlo, se puede borrar. | Una vez |
| `PRESUPUESTO_DIARIO_USD` | Tope de gasto de IA por día (1 por defecto). | No |
| `PRESUPUESTO_TOTAL_USD` | Tope de gasto total (4 por defecto). Súbelo solo cuando recargues saldo en Anthropic. | No |
| `TOPE_DIARIO` | Máximo de cotizaciones por día en todo el sitio (60 por defecto). | No |
| `TURNSTILE_SITE` y `TURNSTILE_SECRET` | Casilla «No soy un robot» de Cloudflare (gratis) en el registro. | No |
| `SAL_LIMITES` | Sal para las huellas de IP de los límites anti-abuso. | No |
Pruebas (Preview) y en vivo (Production) tienen cada una sus propios valores y su propia base de datos.

## Base de datos
Los cambios de la base son migraciones numeradas en `functions/api/[[path]].js` (`MIGRACIONES`): solo agregan columnas, tablas e índices, nunca borran.
Antes de publicar en vivo: respaldo con `npx wrangler d1 export cuantito --remote --output respaldo.sql`.
Volver atrás: publicar el commit anterior. Las columnas nuevas quedan en la base y el código anterior las ignora.
Si una migración falla, el panel del dueño lo muestra en rojo.
