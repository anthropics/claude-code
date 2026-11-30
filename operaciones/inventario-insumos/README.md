# Automatización · Inventario de Insumos ↔ Rutas Completadas

Grupo Portátil · Operaciones (MTY / QRO)

Descuento automático de insumos (desinfectantes, papel, gel/jabón, equipo de
limpieza) al cierre de cada jornada, sincronizado con el registro de rutas
completadas. Stack: **Supabase** (datos + lógica) · **n8n** (orquestación) ·
**AppSheet** (captura del operador) · **Gmail** (alertas de reorden).

> **Estado:** 01-05 DESPLEGADOS en Supabase `gp-inventario` (ref `dflfvqiwvwvpzspspjfd`).
> **06 (sincronización con SimpliRoute) ESCRITO, PENDIENTE DE APLICAR**: el proyecto
> de Supabase está pausado. Workflow n8n `ukdlxyeB035LbS7q` creado, inactivo.

## Hallazgo (2026-11): el inventario nunca se descontó
Las rutas completadas viven en **SimpliRoute**. El puente `gp-simpliroute-sync`
ya promovió ~7,400 servicios (≈6,500 completados, 18-ago → nov) a `servicios`,
pero **sin `ruta_id`**, y `rutas` estaba vacía. Como el descuento funciona por
ruta, **no se había descontado un solo insumo**. `06_sync_rutas_simpliroute.sql`
cierra ese hueco: crea las rutas desde SimpliRoute, liga los servicios y
descuenta al cerrar cada ruta, cada hora vía pg_cron.

```
SimpliRoute ─(n8n :10)─► visitas_raw ─(pg_cron :20)─► servicios ─(pg_cron :25)─► rutas + descuento
                                                                     └─ 20:30 n8n: respaldo + email de reorden
```

---

## OBJETIVO OPERATIVO
Que el inventario refleje el consumo real de cada jornada sin captura manual, para
eliminar faltantes en campo y compras reactivas. Indicador: **% de rutas con
inventario actualizado el mismo día** (meta 100%) y **cero compras de emergencia**.

## PROCESO / FLUJO
```
Operador cierra ruta en AppSheet ─► Webhook n8n ─► procesar_cierre_ruta(ruta_id) en Supabase
        │                                                   ├─ descuenta insumos (salida en ledger)
        │                                                   ├─ marca servicios/ruta como procesados
        │                                                   └─ registra costo_insumos de la ruta
        ▼                                                   ▼
  (respaldo 20:30 procesa lo no cerrado)      alerta de reorden (tabla alertas + email a Eduardo)
```
- **Consumo real declarado** por el operador manda sobre el **estimado por BOM**.
- Si no declara nada, se usa el estimado (cero fricción).

## MODELO DE DATOS (real en `gp-inventario`)
- Una **ruta** (`rutas`) = la jornada de un operador (sucursal, fecha, estado).
- Cada parada es un **servicio** (`servicios`, uno por unidad; `completado`, `tipo`).
- `movimientos_insumo` — **ledger** (fuente de verdad); el saldo por sucursal
  (`insumo_existencias`) lo mantiene un trigger.
- `consumo_estandar` — receta (BOM) por `tipo` de servicio (LIMPIEZA/ENTREGA/RETIRO/EXTRA).
- `consumo_declarado` — override del operador, por ruta.

## IMPLEMENTACIÓN
| Componente | Herramienta | Archivo |
|---|---|---|
| Esquema, RLS y trigger | Supabase | `sql/01_schema.sql` |
| Funciones (`procesar_cierre_ruta`, `_dia`, `registrar_entrada`, `revisar_stock_minimo`) | Supabase | `sql/02_funciones_triggers.sql` |
| Vistas y KPIs | Supabase | `sql/03_vistas_kpi.sql` |
| Catálogo + existencias MTY + BOM | Supabase | `sql/04_datos_semilla.sql` |
| Endurecimiento de seguridad | Supabase | `sql/05_hardening.sql` |
| **Rutas SimpliRoute → inventario** (cron horario, cierre 20:30, complemento, corte, conteo físico) | Supabase + pg_cron | `sql/06_sync_rutas_simpliroute.sql` |
| Orquestación (webhook + respaldo 20:30 + alerta) | n8n | `n8n/workflow-cierre-ruta.md` |
| Cierre de ruta y consumo real | AppSheet | `appsheet/cierre-ruta.md` |
| Procedimiento operativo | — | `docs/SOP-cierre-jornada-insumos.md` |

### Orden de despliegue en Supabase
```
01_schema → 02_funciones_triggers → 03_vistas_kpi → 04_datos_semilla → 05_hardening → 06_sync_rutas_simpliroute
```
Requisitos previos: tablas `sucursales`, `operadores`, `rutas`, `servicios` (ya existen en GP).

## VERIFICACIÓN (hecha)
Probado end-to-end contra el Supabase real (transacción auto-revertida, sin residuo):
- Descuento por BOM: papel 600→593 (2 LIMPIEZA + 1 ENTREGA), 8 insumos, costo ruta $166.95.
- Override por consumo declarado: usó lo declarado, no el estimado.
- Idempotencia: 2ª corrida = 0 líneas, stock sin cambio.
- `v_rutas_sin_procesar` vacía; alerta de reorden al caer bajo mínimo.
- Advisor de Supabase limpio para todos los objetos de este módulo.

## RIESGOS OPERATIVOS
- **Doble descuento** → función idempotente + índice único ruta/insumo + banderas.
- **Operador no cierra la ruta** → respaldo 20:30.
- **BOM desviado** → override declarado + inventario físico mensual (`ajuste`).
- **Stock negativo** → semáforo `AGOTADO` en `v_inventario_actual` + alerta.

## MÉTRICAS DE ÉXITO
- `v_rutas_sin_procesar` vacía al cierre de cada día.
- Reducción de faltantes en campo y de compras de emergencia.
- Costo de insumos por ruta visible en `rutas.costo_insumos`.

## SIGUIENTE ACCIÓN (Eduardo)
1. **Reactivar el proyecto Supabase `gp-inventario`** (está pausado: también
   detiene la ingesta de SimpliRoute y el dashboard de operadores).
2. Aplicar `sql/06_sync_rutas_simpliroute.sql` y ajustar `insumos_config.fecha_corte`
   al día del primer conteo físico.
3. Ese día, **contar el almacén** y capturarlo con `registrar_conteo_fisico(1, '{...}')`.
4. Revisar `v_insumos_parametros_sugeridos` y actualizar `stock_minimo` /
   `stock_reorden` (los sembrados en agosto cubren pocos días al ritmo real).
5. En n8n (`ukdlxyeB035LbS7q`): cambiar el nodo de 20:30 a
   `rpc/sincronizar_inventario_rutas`, zona horaria America/Monterrey, y activar.
6. QRO: cuando entre al puente de SimpliRoute, sembrar sus existencias.
