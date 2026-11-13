---
description: Verificar, unir la rama actual a main y publicarla en Railway
---
Publicá en producción (Railway) lo que está en la rama actual. Seguí este orden y frená
ante cualquier falla, explicándome qué pasó en lenguaje llano.

## 1. Antes de empezar
- Corré `git status`. Si hay cambios sin commitear, mostrámelos y preguntame si los
  incluyo (en un commit) o si los dejo afuera. No los descartes nunca.
- Anotá la rama actual. Si ya estás en `main` y no hay commits nuevos para subir, decímelo
  y terminá.
- Corré `git fetch origin`. Si `origin/main` tiene commits que la rama no tiene,
  traelos con un merge (nunca rebase ni force push) y resolvé conflictos solo si son
  triviales; si no, frená y preguntame.

## 2. Verificar
Corré, en este orden, y frená si algo falla (mostrame el error):
1. `npx tsc --noEmit`
2. `npm run lint`
3. `npm test`
4. `npm run build`

## 3. Revisar secretos
Verificá que ningún commit que se va a subir contenga los valores de `PRIVY_APP_SECRET`,
`TREASURY_PRIVATE_KEY`, `COINFLOW_API_KEY` ni `COINFLOW_WEBHOOK_KEY` de `.env.local`.
Compará sin imprimir nunca los valores (por ejemplo, contando coincidencias con
`git grep -c -F -f <archivo temporal>` sobre `git rev-list origin/main..HEAD` y borrando
el archivo temporal). Si hay alguna coincidencia, frená y avisame sin mostrar el valor.

## 4. Publicar
- Si la rama no es `main`: `git switch main`, `git merge --no-ff <rama>` con un mensaje
  que resuma lo que se publica, y subí también la rama (`git push origin <rama>`).
- `git push origin main`. Nunca `--force`.
- Los commits llevan la atribución de Claude que indique el sistema.

## 5. Confirmar que está online
Railway publica solo cada push a `main` (tarda 2 a 4 minutos y aplica las migraciones de
`db/migrations/` al arrancar). Esperá en segundo plano, sin preguntarme, hasta que:
- `https://usdcwallet-testnet.up.railway.app/` responda `200`, y
- `POST https://usdcwallet-testnet.up.railway.app/api/purchases/quote` sin sesión responda `401`.

Si después de 10 minutos no responde así, decime que revise **Deployments → View logs**
en Railway y qué buscar.

## 6. Resumen
Terminá con un resumen corto: qué se publicó (en lenguaje de producto, no de código),
el commit de `main`, la URL y si quedó algo pendiente (por ejemplo, una variable nueva
que haya que cargar en Railway o un cambio a hacer en Privy o Coinflow).
