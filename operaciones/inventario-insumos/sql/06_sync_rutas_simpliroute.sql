-- ============================================================
-- Grupo Portátil · Inventario de insumos
-- 06_sync_rutas_simpliroute.sql — Inventario ↔ rutas completadas (SimpliRoute)
-- ============================================================
-- Problema que resuelve:
--   El descuento de insumos (02) funciona POR RUTA, pero `rutas` estaba vacía.
--   Las rutas completadas viven en SimpliRoute y el puente
--   (gp-simpliroute-sync) solo llena `servicios`, sin `ruta_id`.
--   Resultado: miles de servicios completados y cero insumos descontados.
--
-- Qué hace:
--   1. Crea/actualiza una fila en `rutas` por cada ruta de SimpliRoute
--      (rutas.simpliroute_id) y liga `servicios.ruta_id`.
--   2. Cierra la ruta cuando ya no tiene visitas pendientes, o a la hora de
--      cierre del día (20:30 MTY), o si su fecha ya pasó.
--   3. Al cerrar, descuenta insumos con procesar_cierre_ruta() (02).
--   4. Si un servicio se marca completado DESPUÉS del cierre, lo descuenta
--      como complemento (sin duplicar lo ya descontado).
--   5. Respeta una FECHA DE CORTE: lo anterior no se descuenta (el stock
--      sembrado nunca se contó; restar meses de historia no tiene sentido).
--
-- Disparo: pg_cron cada hora al minuto :25, 5 min después de que
-- `sr-promover-cada-hora` (:20) promueve las visitas a `servicios`.
-- n8n (20:30) lo vuelve a llamar como respaldo y manda la alerta de reorden.
--
-- Requiere: 01-05 de este paquete y gp-simpliroute-sync 0001-0004.
-- ============================================================

-- ------------------------------------------------------------
-- 1. Configuración (editable sin migración)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS insumos_config (
  clave  TEXT PRIMARY KEY,
  valor  TEXT NOT NULL,
  notas  TEXT
);
ALTER TABLE insumos_config ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS staff_full_access ON insumos_config;
CREATE POLICY staff_full_access ON insumos_config FOR ALL TO authenticated USING (true) WITH CHECK (true);
REVOKE ALL ON insumos_config FROM anon;

INSERT INTO insumos_config (clave, valor, notas) VALUES
  ('fecha_corte',      '2026-11-26', 'Rutas con fecha anterior NO descuentan inventario (antes del primer conteo físico).'),
  ('sucursal_default', '1',          'Sucursal de las rutas cuyo operador no tiene sucursal_id (hoy todo MTY; QRO no se promueve).'),
  ('hora_cierre_dia',  '20:30',      'Hora MTY a la que se cierran las rutas del día aunque tengan visitas pendientes.'),
  ('dias_atras_sync',  '3',          'Ventana de días que revisa la sincronización horaria (cubre visitas tardías).'),
  ('dias_cobertura_minimo',  '7',    'Para v_insumos_parametros_sugeridos: stock mínimo = N días de consumo.'),
  ('dias_cobertura_reorden', '14',   'Para v_insumos_parametros_sugeridos: cantidad a pedir = N días de consumo.')
ON CONFLICT (clave) DO NOTHING;

CREATE OR REPLACE FUNCTION insumos_cfg(p_clave TEXT)
RETURNS TEXT LANGUAGE sql STABLE AS $$
  SELECT valor FROM insumos_config WHERE clave = p_clave;
$$;

-- Hoy en Monterrey (la BD corre en UTC).
CREATE OR REPLACE FUNCTION gp_hoy_mty()
RETURNS DATE LANGUAGE sql STABLE AS $$
  SELECT (now() AT TIME ZONE 'America/Monterrey')::date;
$$;

-- ------------------------------------------------------------
-- 2. Nuevo origen de movimiento: complemento de ruta ya cerrada
-- ------------------------------------------------------------
ALTER TABLE movimientos_insumo DROP CONSTRAINT IF EXISTS movimientos_insumo_origen_check;
ALTER TABLE movimientos_insumo ADD CONSTRAINT movimientos_insumo_origen_check
  CHECK (origen IN ('cierre_ruta','cierre_jornada','complemento_ruta','compra',
                    'ajuste_manual','merma','inventario_fisico'));

CREATE INDEX IF NOT EXISTS idx_servicios_ruta      ON servicios (ruta_id);
CREATE INDEX IF NOT EXISTS idx_servicios_fecha     ON servicios (fecha_servicio);

-- ------------------------------------------------------------
-- 3. Registro de rutas desde SimpliRoute
-- ------------------------------------------------------------
-- Una fila de `rutas` por ruta de SimpliRoute. Las visitas sin ruta en
-- SimpliRoute (pocas) se agrupan por día + operador con una clave sintética.
CREATE OR REPLACE FUNCTION sincronizar_rutas_simpliroute(p_desde DATE DEFAULT NULL)
RETURNS TABLE (rutas_upsert INT, servicios_ligados INT)
LANGUAGE plpgsql AS $$
DECLARE
  v_hoy     DATE := gp_hoy_mty();
  v_cierre  TIME := COALESCE(insumos_cfg('hora_cierre_dia'), '20:30')::time;
  v_ahora   TIME := (now() AT TIME ZONE 'America/Monterrey')::time;
  v_suc     INT  := COALESCE(insumos_cfg('sucursal_default'), '1')::int;
  v_upsert  INT;
  v_ligados INT;
BEGIN
  CREATE TEMP TABLE IF NOT EXISTS _sr_serv (
    servicio_id INT, clave TEXT, fecha DATE, operador_id INT,
    completado BOOLEAN, pendiente BOOLEAN
  ) ON COMMIT DROP;
  TRUNCATE _sr_serv;

  INSERT INTO _sr_serv
  SELECT s.id,
         COALESCE(v.ruta_id,
                  'SINRUTA:' || s.fecha_servicio || ':' ||
                  COALESCE(s.operador_id::text, 'SR' || (v.payload ->> 'driver'), '?')),
         s.fecha_servicio,
         COALESCE(s.operador_id, m.operador_id),
         s.completado,
         lower(COALESCE(v.payload ->> 'status', '')) = 'pending'
    FROM servicios s
    LEFT JOIN simpliroute_visitas_ultima v ON v.visita_id = s.simpliroute_visit_id
    LEFT JOIN simpliroute_operadores m     ON m.driver_id = v.payload ->> 'driver'
   WHERE s.source = 'simpliroute'
     AND (p_desde IS NULL OR s.fecha_servicio >= p_desde);

  WITH agg AS (
    SELECT x.clave,
           min(x.fecha)                                  AS fecha,
           -- una ruta de SR = un driver; mode() por si acaso
           mode() WITHIN GROUP (ORDER BY x.operador_id)  AS operador_id,
           count(*)                                      AS total,
           count(*) FILTER (WHERE x.completado)          AS completadas,
           count(*) FILTER (WHERE x.pendiente)           AS pendientes
      FROM _sr_serv x
     GROUP BY x.clave
  ),
  up AS (
    INSERT INTO rutas (sucursal_id, operador_id, fecha, estado, total_paradas,
                       paradas_completadas, simpliroute_id, notas)
    SELECT COALESCE(o.sucursal_id, v_suc), a.operador_id, a.fecha,
           CASE
             WHEN a.pendientes = 0
               OR a.fecha < v_hoy
               OR (a.fecha = v_hoy AND v_ahora >= v_cierre) THEN 'completada'
             WHEN a.completadas > 0 THEN 'en_curso'
             ELSE 'pendiente'
           END,
           a.total, a.completadas, a.clave,
           'Sincronizada desde SimpliRoute'
      FROM agg a
      LEFT JOIN operadores o ON o.id = a.operador_id
    ON CONFLICT (simpliroute_id) WHERE simpliroute_id IS NOT NULL DO UPDATE SET
      operador_id         = COALESCE(EXCLUDED.operador_id, rutas.operador_id),
      total_paradas       = EXCLUDED.total_paradas,
      paradas_completadas = EXCLUDED.paradas_completadas,
      -- una ruta ya cerrada o cancelada no se reabre
      estado = CASE WHEN rutas.estado IN ('completada','cancelada') THEN rutas.estado
                    ELSE EXCLUDED.estado END,
      updated_at = now()
    RETURNING 1
  )
  SELECT count(*) INTO v_upsert FROM up;

  UPDATE servicios s
     SET ruta_id = r.id
    FROM _sr_serv x
    JOIN rutas r ON r.simpliroute_id = x.clave
   WHERE s.id = x.servicio_id
     AND s.ruta_id IS DISTINCT FROM r.id;
  GET DIAGNOSTICS v_ligados = ROW_COUNT;

  RETURN QUERY SELECT v_upsert, v_ligados;
END;
$$;

-- ------------------------------------------------------------
-- 4. Complemento: servicios completados después del cierre
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION procesar_complemento_ruta(p_ruta_id INT)
RETURNS INT
LANGUAGE plpgsql AS $$
DECLARE
  v_sucursal INT; v_operador INT; v_fecha DATE; v_n INT; v_lineas INT := 0;
BEGIN
  SELECT sucursal_id, operador_id, fecha INTO v_sucursal, v_operador, v_fecha
    FROM rutas WHERE id = p_ruta_id AND insumos_procesados FOR UPDATE;
  IF NOT FOUND THEN RETURN 0; END IF;

  SELECT count(*) INTO v_n FROM servicios
   WHERE ruta_id = p_ruta_id AND completado AND NOT insumos_descontados;
  IF v_n = 0 THEN RETURN 0; END IF;

  -- Si el operador declaró consumo real, eso ya cubre la jornada completa.
  IF NOT EXISTS (SELECT 1 FROM consumo_declarado WHERE ruta_id = p_ruta_id) THEN
    INSERT INTO movimientos_insumo
      (insumo_id, sucursal_id, tipo, cantidad, origen, ruta_id, operador_id,
       fecha_jornada, servicios_contados, costo_total, nota)
    SELECT ce.insumo_id, v_sucursal, 'salida', SUM(ce.cantidad_por_servicio),
           'complemento_ruta', p_ruta_id, v_operador, v_fecha, v_n,
           ROUND(SUM(ce.cantidad_por_servicio) * i.costo_unitario, 2),
           'Servicios completados después del cierre de la ruta'
      FROM servicios s
      JOIN consumo_estandar ce ON ce.tipo_servicio = upper(s.tipo)
      JOIN insumos i ON i.id = ce.insumo_id
     WHERE s.ruta_id = p_ruta_id AND s.completado AND NOT s.insumos_descontados
     GROUP BY ce.insumo_id, i.costo_unitario
    HAVING SUM(ce.cantidad_por_servicio) > 0;
    GET DIAGNOSTICS v_lineas = ROW_COUNT;
  END IF;

  UPDATE servicios SET insumos_descontados = TRUE
   WHERE ruta_id = p_ruta_id AND completado AND NOT insumos_descontados;

  UPDATE rutas
     SET costo_insumos = (SELECT COALESCE(SUM(costo_total), 0) FROM movimientos_insumo
                           WHERE ruta_id = p_ruta_id
                             AND origen IN ('cierre_ruta','complemento_ruta')),
         procesado_en = now()
   WHERE id = p_ruta_id;

  PERFORM revisar_stock_minimo(v_sucursal);
  RETURN v_lineas;
END;
$$;

-- ------------------------------------------------------------
-- 5. Orquestador: lo que corre cada hora
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION sincronizar_inventario_rutas(p_desde DATE DEFAULT NULL)
RETURNS TABLE (rutas_upsert INT, servicios_ligados INT, rutas_descontadas INT,
               rutas_previas_al_corte INT, rutas_complementadas INT)
LANGUAGE plpgsql AS $$
DECLARE
  v_desde DATE := COALESCE(p_desde,
                   gp_hoy_mty() - COALESCE(insumos_cfg('dias_atras_sync'), '3')::int);
  v_corte DATE := insumos_cfg('fecha_corte')::date;
  v_up INT; v_lig INT; v_desc INT := 0; v_hist INT := 0; v_comp INT := 0;
  r RECORD;
BEGIN
  SELECT * INTO v_up, v_lig FROM sincronizar_rutas_simpliroute(v_desde);

  -- Rutas cerradas antes del corte: se marcan como revisadas, sin descontar.
  UPDATE rutas
     SET insumos_procesados = TRUE, procesado_en = now(),
         notas = 'Antes del corte de inventario (' || v_corte || '): sin descuento'
   WHERE estado = 'completada' AND NOT insumos_procesados
     AND v_corte IS NOT NULL AND fecha < v_corte;
  GET DIAGNOSTICS v_hist = ROW_COUNT;

  -- Rutas cerradas desde el corte: descuento real.
  FOR r IN
    SELECT id FROM rutas
     WHERE estado = 'completada' AND NOT insumos_procesados
       AND (v_corte IS NULL OR fecha >= v_corte)
     ORDER BY fecha, id
  LOOP
    PERFORM procesar_cierre_ruta(r.id);
    v_desc := v_desc + 1;
  END LOOP;

  -- Servicios que llegaron tarde a rutas ya descontadas.
  FOR r IN
    SELECT DISTINCT ru.id
      FROM rutas ru JOIN servicios s ON s.ruta_id = ru.id
     WHERE ru.insumos_procesados
       AND (v_corte IS NULL OR ru.fecha >= v_corte)
       AND s.completado AND NOT s.insumos_descontados
  LOOP
    PERFORM procesar_complemento_ruta(r.id);
    v_comp := v_comp + 1;
  END LOOP;

  RETURN QUERY SELECT v_up, v_lig, v_desc, v_hist, v_comp;
END;
$$;

-- ------------------------------------------------------------
-- 6. Conteo físico: deja el stock igual a lo contado (ajuste en el ledger)
-- ------------------------------------------------------------
-- SELECT * FROM registrar_conteo_fisico(1, '{"PAPEL-HIG-ROLLO": 850, "DES-CLORO-L": 64}');
CREATE OR REPLACE FUNCTION registrar_conteo_fisico(p_sucursal INT, p_conteo JSONB,
                                                   p_nota TEXT DEFAULT NULL)
RETURNS TABLE (sku TEXT, stock_antes NUMERIC, contado NUMERIC, ajuste NUMERIC)
LANGUAGE plpgsql AS $$
#variable_conflict use_column
BEGIN
  RETURN QUERY
  WITH c AS (
    SELECT i.id AS insumo_id, i.sku, (j.value)::numeric AS contado
      FROM jsonb_each_text(p_conteo) j
      JOIN insumos i ON i.sku = j.key
  ),
  d AS (
    SELECT c.*, COALESCE(e.stock_actual, 0) AS antes,
           c.contado - COALESCE(e.stock_actual, 0) AS delta
      FROM c LEFT JOIN insumo_existencias e
        ON e.insumo_id = c.insumo_id AND e.sucursal_id = p_sucursal
  ),
  ins AS (
    INSERT INTO movimientos_insumo (insumo_id, sucursal_id, tipo, cantidad, origen, nota)
    SELECT d.insumo_id, p_sucursal, 'ajuste', d.delta, 'inventario_fisico',
           COALESCE(p_nota, 'Conteo físico')
      FROM d WHERE d.delta <> 0
    RETURNING 1
  )
  SELECT d.sku, d.antes, d.contado, d.delta FROM d ORDER BY d.sku;

  IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_conteo) k
              WHERE NOT EXISTS (SELECT 1 FROM insumos WHERE insumos.sku = k)) THEN
    RAISE WARNING 'Conteo con SKUs que no existen en insumos: %',
      (SELECT string_agg(k, ', ') FROM jsonb_object_keys(p_conteo) k
        WHERE NOT EXISTS (SELECT 1 FROM insumos WHERE insumos.sku = k));
  END IF;

  PERFORM revisar_stock_minimo(p_sucursal);
END;
$$;

-- ------------------------------------------------------------
-- 7. Vistas
-- ------------------------------------------------------------
-- ¿Está sincronizado el inventario con las rutas? Una fila por día.
CREATE OR REPLACE VIEW v_conciliacion_rutas_insumos AS
SELECT s.fecha_servicio                                             AS fecha,
       count(DISTINCT s.ruta_id)                                     AS rutas,
       count(DISTINCT s.ruta_id) FILTER (WHERE r.estado = 'completada') AS rutas_cerradas,
       count(DISTINCT s.ruta_id) FILTER (WHERE r.insumos_procesados)    AS rutas_procesadas,
       count(*) FILTER (WHERE s.completado)                          AS servicios_completados,
       count(*) FILTER (WHERE s.completado AND s.insumos_descontados) AS servicios_descontados,
       count(*) FILTER (WHERE s.ruta_id IS NULL)                     AS servicios_sin_ruta,
       COALESCE((SELECT SUM(m.costo_total) FROM movimientos_insumo m
                  WHERE m.fecha_jornada = s.fecha_servicio
                    AND m.origen IN ('cierre_ruta','complemento_ruta')), 0) AS costo_insumos,
       CASE
         WHEN s.fecha_servicio < insumos_cfg('fecha_corte')::date THEN 'antes del corte'
         WHEN count(*) FILTER (WHERE s.completado AND NOT s.insumos_descontados
                                 AND r.estado = 'completada') > 0 THEN 'PENDIENTE'
         WHEN count(DISTINCT s.ruta_id) FILTER (WHERE r.estado <> 'completada') > 0 THEN 'rutas abiertas'
         ELSE 'OK'
       END AS estado
  FROM servicios s
  LEFT JOIN rutas r ON r.id = s.ruta_id
 WHERE s.source = 'simpliroute'
 GROUP BY s.fecha_servicio
 ORDER BY s.fecha_servicio DESC;

-- Consumo estimado por BOM sobre TODOS los servicios completados (incluye
-- historia previa al corte). Sirve para calibrar mínimos y compras.
CREATE OR REPLACE VIEW v_consumo_estimado_diario AS
SELECT s.fecha_servicio AS fecha, i.sku, i.nombre, i.unidad_medida,
       SUM(ce.cantidad_por_servicio)                     AS cantidad,
       ROUND(SUM(ce.cantidad_por_servicio) * i.costo_unitario, 2) AS costo
  FROM servicios s
  JOIN consumo_estandar ce ON ce.tipo_servicio = upper(s.tipo)
  JOIN insumos i ON i.id = ce.insumo_id
 WHERE s.completado AND s.source = 'simpliroute'
 GROUP BY s.fecha_servicio, i.sku, i.nombre, i.unidad_medida, i.costo_unitario;

-- Mínimo y reorden sugeridos con el consumo real de las últimas 4 semanas.
CREATE OR REPLACE VIEW v_insumos_parametros_sugeridos AS
WITH prom AS (
  SELECT sku, SUM(cantidad) / 28.0 AS consumo_diario
    FROM v_consumo_estimado_diario
   WHERE fecha >= gp_hoy_mty() - 28 AND fecha < gp_hoy_mty()
   GROUP BY sku
)
SELECT su.clave AS sucursal, i.sku, i.nombre, i.unidad_medida,
       ROUND(p.consumo_diario, 2)                                   AS consumo_diario,
       e.stock_actual,
       CASE WHEN p.consumo_diario > 0
            THEN ROUND(e.stock_actual / p.consumo_diario, 1) END     AS dias_de_cobertura,
       e.stock_minimo                                               AS minimo_actual,
       CEIL(p.consumo_diario * insumos_cfg('dias_cobertura_minimo')::int)  AS minimo_sugerido,
       e.stock_reorden                                              AS reorden_actual,
       CEIL(p.consumo_diario * insumos_cfg('dias_cobertura_reorden')::int) AS reorden_sugerido
  FROM insumo_existencias e
  JOIN insumos i     ON i.id = e.insumo_id
  JOIN sucursales su ON su.id = e.sucursal_id
  LEFT JOIN prom p   ON p.sku = i.sku
 WHERE i.activo
 ORDER BY dias_de_cobertura NULLS LAST;

-- ------------------------------------------------------------
-- 8. Seguridad (mismo criterio que 05_hardening)
-- ------------------------------------------------------------
ALTER VIEW v_conciliacion_rutas_insumos    SET (security_invoker = true);
ALTER VIEW v_consumo_estimado_diario       SET (security_invoker = true);
ALTER VIEW v_insumos_parametros_sugeridos  SET (security_invoker = true);
REVOKE ALL ON v_conciliacion_rutas_insumos, v_consumo_estimado_diario,
              v_insumos_parametros_sugeridos FROM anon;

ALTER FUNCTION insumos_cfg(TEXT)                             SET search_path = public, pg_temp;
ALTER FUNCTION gp_hoy_mty()                                  SET search_path = public, pg_temp;
ALTER FUNCTION sincronizar_rutas_simpliroute(DATE)           SET search_path = public, pg_temp;
ALTER FUNCTION procesar_complemento_ruta(INT)                SET search_path = public, pg_temp;
ALTER FUNCTION sincronizar_inventario_rutas(DATE)            SET search_path = public, pg_temp;
ALTER FUNCTION registrar_conteo_fisico(INT, JSONB, TEXT)     SET search_path = public, pg_temp;

REVOKE EXECUTE ON FUNCTION sincronizar_rutas_simpliroute(DATE),
                           procesar_complemento_ruta(INT),
                           sincronizar_inventario_rutas(DATE),
                           registrar_conteo_fisico(INT, JSONB, TEXT)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION sincronizar_inventario_rutas(DATE),
                          registrar_conteo_fisico(INT, JSONB, TEXT)
  TO authenticated, service_role;

-- ------------------------------------------------------------
-- 9. Programación: cada hora, 5 min después de la promoción de SimpliRoute
-- ------------------------------------------------------------
SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'insumos-sincronizar-cada-hora';
SELECT cron.schedule('insumos-sincronizar-cada-hora', '25 * * * *',
                     $$select * from public.sincronizar_inventario_rutas()$$);

-- ------------------------------------------------------------
-- Operación
-- ------------------------------------------------------------
--   SELECT * FROM v_conciliacion_rutas_insumos LIMIT 7;   -- ¿todo OK?
--   SELECT * FROM v_inventario_actual;                      -- stock por insumo
--   SELECT * FROM v_insumos_parametros_sugeridos;           -- días de cobertura
--   SELECT * FROM sincronizar_inventario_rutas();           -- forzar ahora
--   SELECT * FROM registrar_conteo_fisico(1, '{"PAPEL-HIG-ROLLO": 850}');
--   UPDATE insumos_config SET valor = '2026-12-01' WHERE clave = 'fecha_corte';
