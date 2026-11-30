# SOP · Cierre de jornada y actualización de inventario de insumos

**Área:** Operaciones · **Plazas:** MTY (activa) / QRO (se lleva aparte; no entra al puente de SimpliRoute)
**Responsables:** operadores + Eduardo · **Frecuencia:** automático cada hora; revisión diaria.

## Objetivo
Que el inventario de insumos (desinfectantes, papel, gel/jabón, equipo de limpieza)
se actualice solo al terminar cada jornada, a partir de las rutas que los
operadores ya cierran en **SimpliRoute**, sin captura adicional.

## De dónde sale el registro de rutas completadas
```
SimpliRoute ─(n8n, cada hora :10)─► simpliroute_visitas_raw
            ─(pg_cron :20)────────► servicios           (una fila por unidad servida)
            ─(pg_cron :25)────────► rutas + inventario  (sincronizar_inventario_rutas)
```
- Una **ruta** de SimpliRoute = una fila de `rutas` (`rutas.simpliroute_id`).
- Cada unidad servida = un `servicio` ligado a su ruta (`servicios.ruta_id`).
- El consumo se descuenta por ruta y queda en el ledger `movimientos_insumo`.

## Procedimiento diario

### Operador (Alberto / Emmanuel / Meñito / Juan Pablo / Mario / Christian)
1. Hacer check-out de cada visita en SimpliRoute (como hoy). **Nada más.**
2. Opcional (AppSheet "Cerrar ruta"): declarar consumo real si fue muy distinto
   al estándar. Debe hacerse **antes** de terminar la última visita; si llega
   después, se registra como ajuste.

### Sistema — automático
3. Cada hora (:25) `sincronizar_inventario_rutas()`:
   - crea/actualiza las rutas del día y liga sus servicios;
   - **cierra** una ruta cuando ya no tiene visitas pendientes, o a las **20:30**
     (hora MTY) aunque tenga pendientes;
   - al cerrarla descuenta insumos: consumo declarado, o estimado por receta (BOM)
     según el tipo de cada servicio completado (LIMPIEZA / ENTREGA / RETIRO);
   - si una visita se completa **después** del cierre, la descuenta como
     `complemento_ruta` (sin duplicar);
   - si un insumo queda en o bajo el mínimo → fila en `alertas`.
4. 20:30 (n8n): fuerza la sincronización y manda **un** email a Eduardo con los
   insumos en punto de reorden.

## Verificación (Eduardo, 2 min al día)
```sql
select * from v_conciliacion_rutas_insumos limit 7;   -- estado = OK
select * from v_inventario_actual;                     -- stock por insumo
select * from v_insumos_parametros_sugeridos;          -- días de cobertura
```
- `estado = 'PENDIENTE'` en la conciliación → rutas cerradas con servicios sin
  descontar. Forzar: `select * from sincronizar_inventario_rutas();`

## Compras y conteo físico
- Compra recibida: `select registrar_entrada(<insumo_id>, 1, <cantidad>, 'Factura X');`
- Conteo físico (mensual, y **obligatorio el día del corte**):
  ```sql
  select * from registrar_conteo_fisico(1, '{"PAPEL-HIG-ROLLO": 850, "DES-CLORO-L": 64}');
  ```
  Deja el stock igual a lo contado y guarda la diferencia como ajuste
  (`origen='inventario_fisico'`). La diferencia sistemática por insumo indica que
  la receta (BOM) está desviada.

## Fecha de corte
El stock sembrado en agosto nunca se contó. Las rutas anteriores a
`insumos_config.fecha_corte` se ligan pero **no descuentan** (restar meses de
historia contra un stock ficticio daría números sin sentido). El consumo
histórico sí está disponible, estimado, en `v_consumo_estimado_diario`.

## Riesgos y controles
| Riesgo | Control |
|---|---|
| Doble descuento por reintento | Bandera por ruta y por servicio + índice único ruta/insumo |
| Operador no termina la ruta en SimpliRoute | Cierre forzado 20:30 + complemento si se completa después |
| Visita de SimpliRoute sin amarre a contrato | No llega a `servicios` ni descuenta; ver `simpliroute_sin_amarre` (~10%) |
| BOM desviado de la realidad | Consumo declarado + conteo físico mensual |
| Stock en negativo | Semáforo AGOTADO en `v_inventario_actual` + alerta |
| Fosas (Alberto) | Fuera de alcance: el puente no las promueve y no tienen receta |

## Métricas de éxito
- `v_conciliacion_rutas_insumos.estado = 'OK'` todos los días.
- Cero compras de emergencia; días de cobertura > mínimo sugerido.
- Costo de insumos por ruta visible en `rutas.costo_insumos`.
