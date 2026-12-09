# GP · Base maestra de clientes

Une en un solo libro los archivos donde hoy vive la información de clientes de
Grupo Portátil y completa el RFC con el catálogo de Facturama.

> **Este directorio solo tiene código.** Ningún dato de clientes se guarda aquí:
> `.gitignore` bloquea `datos/`, `salida/`, `*.xlsx` y `*.csv`.

## Fuentes

| Parámetro | Archivo (Drive) | Qué aporta |
|---|---|---|
| `--rutas-mty` | **RUTAS WC 01 AL 31 \<MES\>** | Clientes activos de MTY por unidad: contrato, obra, coordenadas, contactos, precio, factura/remisión, crédito/contado. Hojas de bajas. |
| `--rutas-qro` | **RUTAS WC Y BAJAS QRO** | Lo mismo para Querétaro. Las hojas ESTEBAN / JAVIER son de 2019-2020 y se marcan como histórico. |
| `--rutas-fosas` | **RUTAS FOSAS \<MES\>** | Clientes de fosas. |
| `--base-clientes` | **Base de clientes** (Sheet, exportar a .xlsx) | Padrón Activos / Inactivos con datos fiscales. |
| `--listado-fosas` | **LISTADO DE CLIENTES** | Fosas DS: tarifas y ficha fiscal (RFC, domicilio). |
| `--facturama` | Catálogo de clientes de Facturama (.xlsx hoja `Clientes`, o .csv) | RFC, razón social, CP fiscal, correo de facturación. |

Solo `--rutas-mty` es obligatorio; los demás se agregan si están disponibles.

## Uso

```bash
pip install -r gp-base-clientes/requirements.txt
cd gp-base-clientes
mkdir -p datos   # copiar aquí los archivos descargados de Drive

python3 extraer.py \
  --rutas-mty "datos/RUTAS WC  01 AL 31 DICIEMBRE 2026.xlsx" \
  --rutas-qro "datos/RUTAS WC Y BAJAS QRO..xlsx" \
  --rutas-fosas "datos/RUTAS FOSAS 01 AL 31 DE OCTUBRE  2026.xlsx" \
  --base-clientes "datos/Base de clientes.xlsx" \
  --listado-fosas "datos/LISTADO DE CLIENTES.xlsx" \
  --salida salida/

python3 cruce_facturama.py \
  --facturama "datos/Clientes Grupo Portatil - Facturama.xlsx" \
  --salida salida/
```

Resultado: `salida/BASE_MAESTRA_CLIENTES_GP.xlsx` (más los CSV de cada tabla).
Para publicarlo, subir el .xlsx a Drive como Google Sheet.

## Qué produce

| Pestaña | Contenido |
|---|---|
| `RESUMEN` / `RESUMEN_RFC` | Conteos por estatus y avance de RFC. |
| `CLIENTES` | Una fila por cliente (`GP-C####`): estatus, plazas, líneas, unidades activas, factura/remisión, crédito/contado, contactos, correos, RFC (+ origen), CP fiscal, contratos, rutas. |
| `UBICACIONES_CONTRATOS` | Una fila por renglón de origen (unidad / obra / contrato) con archivo y fila de origen. |
| `REVISION` | Posibles duplicados, datos faltantes en activos, sin coordenadas. |
| `CRUCE_FACTURAMA` | Cada emparejamiento con su método y confianza, y los candidatos dudosos no aplicados. |
| `RFC_PENDIENTES` | Activos que siguen sin RFC. |
| `FUENTES` | Renglones extraídos por archivo y hoja. |

### Estatus del cliente

`ACTIVO` (tiene unidades en ruta) · `ACTIVO (UNIDAD SIN SERVICIO)` · `ACTIVO FOSAS DS` ·
`SUSPENDIDO` · `SIN UNIDADES EN RUTA (REVISAR)` (activo en la Base de clientes pero ya no
aparece en rutas) · `BAJA RECIENTE` · `INACTIVO`.

## Criterios

- **Nada se fusiona por parecido.** Dos nombres casi iguales quedan como `POSIBLE DUPLICADO`
  en `REVISION`; decide una persona.
- **TOTAL C/IVA no se suma**: mezcla eventos y totales repetidos por renglón. Solo se
  conserva el precio de cada renglón.
- **Fechas** capturadas a mano (`1/13/2020`, `10-oct.-19`) se normalizan; las que no se pueden
  interpretar (`julio`) quedan vacías y el texto original se conserva en `fecha_contrato_original`.
- **Cruce con Facturama** (`emparejar.py`): RFC → nombre exacto → correo → dominio corporativo
  → similitud. Correo y dominio exigen además que el nombre se parezca, porque hay correos
  compartidos entre empresas distintas. Solo se aplica confianza ALTA y MEDIA; lo demás queda
  como candidato. Un RFC previo distinto al de Facturama no se sobrescribe: se reporta.

## Pruebas

```bash
python3 -m pytest gp-base-clientes/tests
```

Usan datos inventados y no requieren pandas ni openpyxl.
