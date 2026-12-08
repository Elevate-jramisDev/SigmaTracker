# SigmaTracker

SigmaTracker es una aplicación web para seguir y analizar operaciones de una wallet en Polymarket. Combina trades de la Data API con trades manuales definidos en el repositorio y calcula métricas de rendimiento por mercado, token y ventana temporal.

## Características

- Dashboard de P&L bruto, fees, P&L neto, retorno, winrate, profit factor, racha, inversión y balance.
- Agrupación de trades por mercado con detalle expandible y log individual de operaciones.
- Resumen colapsable de P&L por token detectado en el título del mercado.
- Filtros por resultado, token, rango de fechas y ventanas relativas de 1h a 30d.
- Selector de tracker entre Polymarket y OKX; Polymarket permite cambiar entre las cuentas TST y PRO.
- Tracker OKX con historial de órdenes, órdenes pendientes, posiciones abiertas y cerradas, además de bots grid spot/contratos.
- Resumen de P&L realizado y no realizado por moneda de liquidación, con rentabilidad porcentual.
- Carga de trades manuales desde `public/manual-trades.json`, filtrados por `proxyWallet`, sin controles manuales visibles en el header.
- Valoración de mercados cerrados con el P&L realizado de las posiciones `CLOSED` de la Data API v2.
- Proxy local/Vercel para la Polymarket Data API bajo `/api/polymarket/*`.
- Endpoint local/Vercel firmado para consultar los bots de OKX sin enviar sus credenciales al navegador.

## Optimización actual

- Los cálculos pesados del dashboard están memoizados con `useMemo`.
- El resumen global se calcula en una sola pasada sobre los mercados filtrados.
- Los mercados se agrupan con `Map` y se normalizan los valores numéricos antes de calcular P&L.
- Cada mercado guarda su `crypto`, `firstBuy`, `hasManual` y `sortedTrades` durante la agrupación para evitar búsquedas y ordenaciones repetidas en render.
- Los trades manuales del repositorio se cachean tras la primera lectura y se filtran por wallet antes de fusionarlos con la API.
- La carga inicial evita setters síncronos dentro de `useEffect`, aborta peticiones obsoletas al cambiar de wallet y muestra progreso durante la paginación.
- Las posiciones cerradas se paginan por wallet, se filtran localmente por `conditionId` y se fusionan con los mercados antes de calcular P&L.

## API utilizada

SigmaTracker consume la Polymarket Data API v2:

```text
GET https://data-api.polymarket.com/v2/trades?user={wallet}&limit=500&start=1&cursor={next_cursor}
```

En la app se llama mediante:

```text
/api/polymarket/v2/trades?user={wallet}&limit=500&start=1&cursor={next_cursor}
/api/polymarket/v2/positions?user={wallet}&status=CLOSED&limit=500&cursor={next_cursor}
```

La app sigue `pagination.next_cursor` hasta completar el historial; la vista diaria pide solo trades desde el inicio del día local. Para resultados consulta `/v2/positions` con `status=CLOSED` y usa su P&L realizado. En desarrollo, Vite y en Vercel, la función serverless de `api/polymarket/[...path].js` actúan como proxy.

## Trades manuales

Los trades manuales viven en:

```text
public/manual-trades.json
```

Cada entrada debe incluir `proxyWallet`. SigmaTracker solo mezcla manuales cuyo `proxyWallet` coincide con la wallet elegida en el selector, separando asi los registros TST y PRO. Los manuales se aplican en segundo plano y siguen marcados dentro del detalle de cada mercado cuando correspondan.

## Instalación

```bash
npm install
```

## Uso local

```bash
npm run dev
```

Abre [http://localhost:5173](http://localhost:5173).

La integración de OKX lee `OKX_API_KEY`, `OKX_SECRET_KEY`, `OKX_PASSPHRASE`, `OKX_ENV` y opcionalmente `OKX_REGION` desde `.env.local` o el entorno del servidor. Usa `OKX_ENV=demo` para una cuenta demo; cualquier otro valor usa producción. `OKX_REGION` admite `eea` (predeterminado), `global`, `us` o `tr`, y debe coincidir con la región donde se creó la clave. En Vercel, vuelve a desplegar después de cambiar variables de entorno.

El tracker de OKX consulta el historial de órdenes, las órdenes pendientes, las posiciones actuales y el historial de posiciones. La API de OKX conserva estos históricos hasta tres meses; el botón de paginación recorre ese periodo. El P&L se muestra separado por moneda de liquidación para no sumar importes de monedas distintas.

## Scripts

| Comando | Descripción |
| --- | --- |
| `npm run dev` | Inicia Vite con HMR. |
| `npm run build` | Genera el build de producción. |
| `npm run preview` | Sirve el build generado. |
| `npm run lint` | Ejecuta ESLint sobre frontend y funciones API. |

En Windows con PowerShell restringido, usa `npm.cmd run lint` o `npm.cmd run build`.

## Estructura

```text
SigmaTracker/
├── api/
│   ├── manual-trades.js
│   ├── polymarket.js
│   └── polymarket/
│       ├── [...path].js
│       └── v2/
│           ├── positions.js
│           └── trades.js
├── public/
│   ├── favicon.svg
│   ├── icons.svg
│   ├── manual-trades.json
│   └── routes.json
├── src/
│   ├── App.css
│   ├── App.jsx
│   ├── index.css
│   └── main.jsx
├── eslint.config.js
├── package.json
├── vercel.json
└── vite.config.js
```

## Verificación

```bash
npm.cmd run lint
npm.cmd run build
```

Ambos comandos deben terminar sin errores antes de desplegar.

## Despliegue

El proyecto está preparado para Vercel:

```bash
vercel deploy
```

La función serverless del proxy se ejecuta automáticamente en producción.

## Licencia

MIT
