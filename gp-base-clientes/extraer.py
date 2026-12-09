"""Base maestra de clientes · Grupo Portátil.

Une los archivos operativos de clientes en un solo libro:
  CLIENTES               una fila por cliente (ID GP-C####)
  UBICACIONES_CONTRATOS  una fila por renglón de origen (unidad / obra / contrato)
  REVISION               posibles duplicados y datos faltantes, para decisión humana
  RESUMEN, FUENTES       conteos y trazabilidad por archivo y hoja

Uso (ver README.md):
  python3 extraer.py --rutas-mty RUTAS_WC_DIC.xlsx --rutas-qro RUTAS_QRO.xlsx \
      --rutas-fosas RUTAS_FOSAS.xlsx --base-clientes "Base de clientes.xlsx" \
      --listado-fosas "LISTADO DE CLIENTES.xlsx" --salida salida/
"""
import argparse
import difflib
import os
import re
from collections import Counter

import openpyxl
import pandas as pd

from normaliza import (RX_MAIL, clave, cond_pago, coords, correos, dar_formato, fecha, hnorm, rfcs, s,
                       sin_acentos, tipo_doc)

HOJAS_IGNORAR = {"VICENTE GZZ MJS", "SUSPENDIDO PAGO", "HOJA1"}
HOJAS_ESTATUS = {
    "BAJAS ACTUALIZADAS": "BAJA",
    "BAÑOS SIN SERVICIO EN CAMPO": "SIN SERVICIO EN CAMPO",
    "BAJAS JULIO": "BAJA HISTÓRICA",
    # QRO: rutas de 2019-2020 (unidades M###, bajas de 2019) que siguen en el archivo
    "ESTEBAN LMV": "INACTIVO HISTÓRICO",
    "ESTEBAN MJS": "INACTIVO HISTÓRICO",
    "JAVIER LMV": "INACTIVO HISTÓRICO",
}
# Hojas plantilla que se repiten en todos los archivos: solo se leen del de MTY.
HOJAS_SOLO_MTY = {"BAJAS JULIO"}

CAMPOS = [  # (campo, regex sobre el encabezado normalizado); gana el primero que aplique
    ("fecha_baja", r"^FECHA DE BAJA|^FECHA BAJA"),
    ("contrato", r"^CONTRATOS?$"),
    ("fecha_contrato", r"^FECHA CTO|^FECHA$|^FECHA DE CONTRATO"),
    ("cliente", r"^CLIENTE"),
    ("datos_fiscales", r"^DATOS FISCALES"),
    ("direccion_obra", r"^DIRECCION"),
    ("municipio", r"^MUNICIPIO"),
    ("coordenadas", r"^C(O)?ORDENADAS"),
    ("ubicacion_url", r"^UBICACION"),
    ("unidad", r"^NUM(ERO)?( SANIT| FOSA|$)"),
    ("color", r"^COLOR"),
    ("tipo_unidad", r"^TIPO (SANIT|BANO)|^MARCA SANITARIO"),
    ("contacto_oficina", r"^CONTACTO (DE )?OFICINA$"),
    ("correo", r"^CORREO$"),
    ("contacto_obra", r"^CONTACTO OBRA$"),
    ("frecuencia", r"^TIPO DE SERVICIO"),
    ("precio_unidad_siva", r"^PRECIO (SANITARIO|FOSA)"),
    ("precio_lavamanos_siva", r"^PRECIO (LAVAMANOS|KIT)"),
    ("total_civa", r"^TOTAL C/IVA|^TOTAL$"),
    ("fact_rem", r"^FACT"),
    ("observaciones", r"^OBSERVACIONES|^MOTIVO"),
    ("cant_lavamanos", r"^LAVAMANOS$|^CTD LAVAMANOS"),
    ("cant_ejecutivo", r"^EJECUTIVO"),
    ("cant_unidades", r"^TOTAL DE FOSAS|^CANTIDAD BANOS|^ESTANDAR"),
]
BASURA = re.compile(r"^(INICIO DE GASOLINA|ESTACION DE GAS|TOTAL|SUSPENDIDO|#REF!|0)$", re.I)

PRIORIDAD = {"ACTIVO": 0, "SUSPENDIDO": 1, "SIN SERVICIO EN CAMPO": 2, "LISTADO FOSAS": 3, "BAJA": 4,
             "PADRÓN ACTIVO (MAR-2026)": 5, "BAJA HISTÓRICA": 6, "INACTIVO HISTÓRICO": 7}
ESTATUS_CLIENTE = {0: "ACTIVO", 1: "SUSPENDIDO", 2: "ACTIVO (UNIDAD SIN SERVICIO)", 3: "ACTIVO FOSAS DS",
                   4: "BAJA RECIENTE", 5: "SIN UNIDADES EN RUTA (REVISAR)", 6: "INACTIVO", 7: "INACTIVO"}
ORDEN_ESTATUS = ["ACTIVO", "ACTIVO (UNIDAD SIN SERVICIO)", "ACTIVO FOSAS DS", "SUSPENDIDO",
                 "SIN UNIDADES EN RUTA (REVISAR)", "BAJA RECIENTE", "INACTIVO"]

COLS_UBICACION = [
    "id_cliente", "cliente", "estatus_fila", "plaza", "linea", "ruta_hoja", "contrato", "fecha_contrato",
    "fecha_contrato_original", "fecha_baja", "unidad", "cant_unidades", "cant_lavamanos", "cant_ejecutivo",
    "tipo_unidad", "color", "frecuencia", "precio_unidad_siva", "precio_lavamanos_siva", "total_civa",
    "tipo_documento", "condicion_pago", "direccion_obra", "municipio", "lat", "lng", "ubicacion_url",
    "contacto_oficina", "correos", "contacto_obra", "datos_fiscales", "rfc", "nota_estado", "observaciones",
    "fuente", "fila_origen"]


def mapear(header):
    """Índice de columna -> campo estándar."""
    m, usados = {}, set()
    for i, h in enumerate(header):
        hn = hnorm(h)
        if not hn:
            continue
        for campo, rx in CAMPOS:
            if campo not in usados and re.search(rx, hn):
                m[i] = campo
                usados.add(campo)
                break
    # la longitud suele venir en la columna sin nombre junto a COORDENADAS
    for i, c in list(m.items()):
        if c == "coordenadas" and i + 1 < len(header):
            sig = hnorm(header[i + 1])
            if not sig or sig.startswith("COLUMN"):
                m[i + 1] = "_lng"
    return m


def leer_hoja(path, hoja, plaza, linea, fuente, estatus_def):
    ws = openpyxl.load_workbook(path, read_only=True, data_only=True)[hoja]
    rows = [list(r) for r in ws.iter_rows(values_only=True)]
    hi = next((i for i, r in enumerate(rows[:6]) if any(hnorm(c).startswith("CLIENTE") for c in r)), None)
    if hi is None:
        return []
    m = mapear(rows[hi])
    primera = min(m) if m else 0
    filas = []
    for k, r in enumerate(rows[hi + 1:], start=hi + 2):
        d = {c: s(r[i]) for i, c in m.items() if i < len(r)}
        cli = d.get("cliente", "")
        if not cli or BASURA.match(cli) or len(cli) < 3:
            continue
        # columnas sin nombre antes de la tabla: notas como "BAJA 02-12-2026" o "SE ACTIVA ..."
        nota = " ".join(s(r[i]) for i in range(primera)
                        if i < len(r) and s(r[i]) and not re.fullmatch(r"[\d.]+", s(r[i])))
        lat, lng = coords(d.pop("coordenadas", ""), d.pop("_lng", ""))
        est = estatus_def
        if est == "ACTIVO" and re.search(r"SUSPEND", sin_acentos(nota + d.get("observaciones", "")).upper()):
            est = "SUSPENDIDO"
        filas.append({**d, "cliente": cli, "lat": lat, "lng": lng, "nota_estado": nota, "plaza": plaza,
                      "linea": linea, "ruta_hoja": hoja.strip(), "estatus_fila": est, "fuente": fuente,
                      "fila_origen": k})
    return filas


def leer_rutas(path, plaza, linea, etiqueta, es_mty, conteo):
    filas = []
    for hoja in openpyxl.load_workbook(path, read_only=True).sheetnames:
        hn = hoja.strip().upper()
        if hn in HOJAS_IGNORAR or (hn in HOJAS_SOLO_MTY and not es_mty):
            continue
        lin = "FOSAS" if (linea == "SANITARIOS" and "MJS CESAR" in hn) else linea  # QRO: ruta de fosas
        nuevas = leer_hoja(path, hoja, plaza, lin, etiqueta, HOJAS_ESTATUS.get(hn, "ACTIVO"))
        conteo[(os.path.basename(path), hoja)] = len(nuevas)
        filas += nuevas
    return filas


def leer_listado_fosas(path, conteo):
    """Listado de clientes DS (tarifas) + ficha fiscal de la Hoja 1."""
    wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
    filas = []
    for r in list(wb["Listado de clientes DS"].iter_rows(values_only=True))[1:]:
        cli = s(r[0]) if r else ""
        if not cli or cli.upper().startswith("CLIENTE"):
            continue
        celda = (lambda j: s(r[j]) if len(r) > j else "")
        filas.append({"cliente": re.sub(r"\((credito|contado)\)", "", cli, flags=re.I).strip(),
                      "contrato": celda(1), "precio_unidad_siva": celda(2), "total_civa": celda(3),
                      "correo": celda(4), "observaciones": "crédito" if "credito" in cli.lower() else "",
                      "plaza": "MTY", "linea": "FOSAS DS", "ruta_hoja": "Listado de clientes DS",
                      "estatus_fila": "LISTADO FOSAS", "fuente": "LISTADO DE CLIENTES (fosas DS)"})
    conteo[(os.path.basename(path), "Listado de clientes DS")] = len(filas)
    fichas = {}
    rows = list(wb["Hoja 1"].iter_rows(values_only=True))
    hi = next((i for i, r in enumerate(rows) if any(s(c).upper().startswith("NOMBRE FISCAL") for c in r)), None)
    for r in (rows[hi + 1:] if hi is not None else []):
        v = [s(c) for c in r] + [""] * 14
        if not v[1]:
            continue
        domicilio = [f"{v[3]} {v[4]}".strip(), v[5], f"CP {v[6]}" if v[6] else "", v[7]]
        fichas[clave(v[2] or v[1])] = {
            "razon_social": v[1], "rfc": v[10], "telefono": v[8], "correo": v[9],
            "domicilio_fiscal": ", ".join(x for x in domicilio if x), "contacto_pago": v[11]}
    return filas, fichas


def primero(serie):
    for v in serie:
        if isinstance(v, str) and v.strip():
            return v.strip()
    return ""


def unir(serie, sep=" | ", maxn=6):
    vals = list(dict.fromkeys(v.strip() for v in serie if isinstance(v, str) and v.strip()))
    extra = f" (+{len(vals) - maxn})" if len(vals) > maxn else ""
    return sep.join(vals[:maxn]) + extra


def construir(filas, fichas):
    df = pd.DataFrame(filas)
    for col in ("fecha_contrato", "fecha_baja", "datos_fiscales", "fact_rem", "observaciones", "correo",
                "contacto_oficina", "contacto_obra", "direccion_obra"):
        if col not in df:
            df[col] = ""
    df["fecha_contrato_original"] = df["fecha_contrato"].fillna("")
    df["fecha_contrato"] = df["fecha_contrato_original"].map(fecha)
    df["fecha_baja"] = df["fecha_baja"].fillna("").map(lambda t: fecha(t) or t)
    df["clave_cliente"] = df["cliente"].map(clave)
    df["rfc"] = df["datos_fiscales"].fillna("").map(lambda t: (rfcs(t) or [""])[0])
    df["tipo_documento"] = [tipo_doc(a, b) for a, b in zip(
        df["fact_rem"].fillna(""), df["datos_fiscales"].fillna(""))]
    df["condicion_pago"] = [cond_pago(a, b, c) for a, b, c in zip(
        df["observaciones"].fillna(""), df["fact_rem"].fillna(""), df["cliente"].fillna(""))]
    df["correos"] = (df["correo"].fillna("") + " " + df["contacto_oficina"].fillna("")).map(
        lambda t: ", ".join(dict.fromkeys(correos(t))))
    df["_p"] = df["estatus_fila"].map(PRIORIDAD)
    df = df.sort_values(["clave_cliente", "_p", "fecha_contrato"], ascending=[True, True, False])

    cli_rows = []
    for k, g in df.groupby("clave_cliente", sort=True):
        act = g[g["_p"] <= 3]
        ficha = fichas.get(k, {})
        fechas = sorted(f for f in g["fecha_contrato"].fillna("") if re.match(r"\d{4}-\d{2}-\d{2}", f))
        mails = [m for t in list(g["correos"]) + [ficha.get("correo", "")] if isinstance(t, str)
                 for m in RX_MAIL.findall(t)]
        cli_rows.append({
            "clave_cliente": k,
            "cliente": primero(g["cliente"]),
            "razon_social": ficha.get("razon_social", ""),
            "rfc": ficha.get("rfc") or primero(g["rfc"]),
            "estatus": ESTATUS_CLIENTE[int(g["_p"].min())],
            "plazas": ", ".join(sorted(set(p for p in g["plaza"] if isinstance(p, str) and p))),
            "lineas": ", ".join(sorted(set(g["linea"]))),
            "unidades_activas": len(act[act["linea"] != "FOSAS DS"]),
            "obras_activas": act["direccion_obra"].fillna("").replace("", None).nunique(),
            "tipo_documento": primero(g["tipo_documento"]),
            "condicion_pago": primero(g["condicion_pago"]),
            "contacto_oficina": primero(g["contacto_oficina"]) or ficha.get("contacto_pago", ""),
            "correos": ", ".join(dict.fromkeys(m.lower() for m in mails)),
            "telefono_fiscal": ficha.get("telefono", ""),
            "contacto_obra": primero(g["contacto_obra"]),
            "datos_fiscales": primero(g["datos_fiscales"]) or ficha.get("domicilio_fiscal", ""),
            "contratos": unir(g["contrato"], ", ", 12),
            "primer_contrato": fechas[0] if fechas else "",
            "ultimo_contrato": fechas[-1] if fechas else "",
            "rutas": unir(act["ruta_hoja"], ", "),
            "fuentes": unir(g["fuente"], " | "),
        })
    orden = {e: i for i, e in enumerate(ORDEN_ESTATUS)}
    cli = pd.DataFrame(cli_rows).sort_values(
        ["estatus", "cliente"], key=lambda c: c.map(orden) if c.name == "estatus" else c).reset_index(drop=True)
    cli.insert(0, "id_cliente", [f"GP-C{n:04d}" for n in range(1, len(cli) + 1)])
    df = df.merge(cli[["clave_cliente", "id_cliente"]], on="clave_cliente")
    return df, cli


def revisar(df, cli):
    rev = []
    nom = dict(zip(cli["clave_cliente"], cli["id_cliente"]))
    claves = list(cli["clave_cliente"])
    for i, a in enumerate(claves):
        for b in claves[i + 1:]:
            r = difflib.SequenceMatcher(None, a, b).ratio()
            if r >= 0.86 or (len(a) > 6 and len(b) > 6 and (a in b or b in a)):
                rev.append({"tipo": "POSIBLE DUPLICADO", "id_cliente": nom[a],
                            "detalle": f"«{a}» ~ «{b}» ({nom[b]}) similitud {r:.2f}"})
    for k, g in df.groupby("clave_cliente"):
        distintos = set(x for x in g["rfc"] if x)
        if len(distintos) > 1:
            rev.append({"tipo": "VARIOS RFC", "id_cliente": nom[k], "detalle": ", ".join(sorted(distintos))})
    for _, c in cli[cli["estatus"].str.startswith("ACTIVO")].iterrows():
        datos = [("RFC", c["rfc"] if c["tipo_documento"] == "FACTURA" else "n/a"), ("correo", c["correos"]),
                 ("contacto oficina", c["contacto_oficina"]), ("condición de pago", c["condicion_pago"])]
        falt = [n for n, v in datos if not v]
        if falt:
            rev.append({"tipo": "DATOS FALTANTES", "id_cliente": c["id_cliente"],
                        "detalle": f"{c['cliente']}: falta " + ", ".join(falt)})
    for _, f in df[(df["_p"] <= 2) & (df["lat"].isna())].iterrows():
        rev.append({"tipo": "SIN COORDENADAS", "id_cliente": f["id_cliente"],
                    "detalle": f"{f['cliente']} · {f['ruta_hoja']} fila {f['fila_origen']} · unidad {f.get('unidad', '')}"})
    rev = pd.DataFrame(rev, columns=["tipo", "id_cliente", "detalle"])
    return rev.merge(cli[["id_cliente", "cliente"]], on="id_cliente", how="left")[
        ["tipo", "id_cliente", "cliente", "detalle"]]


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--rutas-mty", required=True, help="RUTAS WC del mes (Monterrey)")
    ap.add_argument("--rutas-qro", help="RUTAS WC Y BAJAS QRO")
    ap.add_argument("--rutas-fosas", help="RUTAS FOSAS del mes")
    ap.add_argument("--base-clientes", help="'Base de clientes' (hojas Activos / Inactivos), exportada a .xlsx")
    ap.add_argument("--listado-fosas", help="LISTADO DE CLIENTES (fosas DS)")
    ap.add_argument("--salida", required=True, help="carpeta de salida")
    a = ap.parse_args()
    os.makedirs(a.salida, exist_ok=True)

    conteo = Counter()
    filas = leer_rutas(a.rutas_mty, "MTY", "SANITARIOS", os.path.basename(a.rutas_mty), True, conteo)
    if a.rutas_qro:
        filas += leer_rutas(a.rutas_qro, "QRO", "SANITARIOS", os.path.basename(a.rutas_qro), False, conteo)
    if a.rutas_fosas:
        filas += leer_rutas(a.rutas_fosas, "MTY", "FOSAS", os.path.basename(a.rutas_fosas), False, conteo)
    if a.base_clientes:
        for hoja, est in [("Activos ", "PADRÓN ACTIVO (MAR-2026)"), ("Inactivos", "INACTIVO HISTÓRICO")]:
            nuevas = leer_hoja(a.base_clientes, hoja, "", "SANITARIOS", "Base de clientes", est)
            conteo[(os.path.basename(a.base_clientes), hoja)] = len(nuevas)
            filas += nuevas
    fichas = {}
    if a.listado_fosas:
        nuevas, fichas = leer_listado_fosas(a.listado_fosas, conteo)
        filas += nuevas

    df, cli = construir(filas, fichas)
    rev = revisar(df, cli)
    ubi = df.sort_values(["id_cliente", "_p", "plaza", "ruta_hoja"])[[c for c in COLS_UBICACION if c in df]]

    resumen = pd.DataFrame([
        ("Clientes únicos", len(cli)),
        *[(f"Clientes · {e}", n) for e, n in cli["estatus"].value_counts().items()],
        ("Renglones de ubicación/contrato", len(ubi)),
        ("Renglones activos en ruta (MTY+QRO, sanitarios y fosas)", int((df["_p"] <= 2).sum())),
        ("Pendientes de revisión", len(rev)),
        *[(f"Revisión · {t}", n) for t, n in rev["tipo"].value_counts().items()],
    ], columns=["indicador", "valor"])
    fuentes = pd.DataFrame([{"archivo": f, "hoja": h, "renglones_extraidos": n} for (f, h), n in conteo.items()])

    libro = os.path.join(a.salida, "BASE_MAESTRA_CLIENTES_GP.xlsx")
    with pd.ExcelWriter(libro, engine="openpyxl") as w:
        resumen.to_excel(w, sheet_name="RESUMEN", index=False)
        cli.drop(columns=["clave_cliente"]).to_excel(w, sheet_name="CLIENTES", index=False)
        ubi.to_excel(w, sheet_name="UBICACIONES_CONTRATOS", index=False)
        rev.to_excel(w, sheet_name="REVISION", index=False)
        fuentes.to_excel(w, sheet_name="FUENTES", index=False)
    dar_formato(libro)
    cli.to_csv(os.path.join(a.salida, "clientes.csv"), index=False)
    ubi.to_csv(os.path.join(a.salida, "ubicaciones_contratos.csv"), index=False)
    rev.to_csv(os.path.join(a.salida, "revision.csv"), index=False)
    print(resumen.to_string(index=False))
    print(fuentes.to_string(index=False))


if __name__ == "__main__":
    main()
