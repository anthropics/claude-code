"""Completa RFC y datos fiscales de la base maestra con el catálogo de clientes de Facturama.

Requiere haber corrido extraer.py (lee clientes.csv y ubicaciones_contratos.csv de --salida).
Reglas de emparejamiento: ver emparejar.py.

Uso:
  python3 cruce_facturama.py --facturama "Clientes Grupo Portatil - Facturama.xlsx" --salida salida/

--facturama: .xlsx con hoja "Clientes" o .csv, con columnas
  cliente_id, rfc, razon_social, tipo_persona, email, emails_alternos, codigo_postal
"""
import argparse
import os
import re
from collections import defaultdict

import pandas as pd

from emparejar import IndiceFacturama, correos_externos
from normaliza import dar_formato, rfcs

COLS_CRUCE = ["id_cliente", "cliente", "estatus", "confianza", "metodo", "rfc_facturama", "razon_social_facturama",
              "cp_fiscal", "email_facturama", "tipo_persona", "id_facturama", "rfc_previo", "aplicado"]
COLS_NUEVAS = ["rfc_origen", "cp_fiscal", "tipo_persona", "email_facturacion", "id_facturama", "match_facturama"]


def leer_facturama(path):
    if path.lower().endswith(".csv"):
        fx = pd.read_csv(path, dtype=str)
    else:
        fx = pd.read_excel(path, sheet_name="Clientes", dtype=str)
    fx = fx.fillna("")
    for col in ("cliente_id", "rfc", "razon_social", "tipo_persona", "email", "emails_alternos", "codigo_postal"):
        if col not in fx:
            fx[col] = ""
    return fx.to_dict("records")


def variantes_por_cliente(ubi):
    """Nombres, RFC y correos de cada cliente según todos sus renglones de origen."""
    nombres, rfc_cli, mails = defaultdict(set), defaultdict(set), defaultdict(set)
    for _, u in ubi.iterrows():
        cid = u["id_cliente"]
        nombres[cid].add(u["cliente"])
        nombres[cid].update(re.findall(r"\(([^)]+)\)", u["cliente"]))
        fiscales = u["datos_fiscales"]
        if fiscales and not re.match(r"^(FACTURA|REMISION|REMISIÓN)", fiscales.upper()):
            nombres[cid].add(re.split(r"R\.?F\.?C|RFC|\n", fiscales)[0])
        rfc_cli[cid].update(rfcs(fiscales))
        mails[cid].update(correos_externos(u["correos"]))
    return nombres, rfc_cli, mails


def fila(c, f, confianza, metodo, rfcs_previos, aplicado):
    return {"id_cliente": c["id_cliente"], "cliente": c["cliente"], "estatus": c["estatus"],
            "confianza": confianza, "metodo": metodo, "rfc_facturama": f["rfc"],
            "razon_social_facturama": f["razon_social"], "cp_fiscal": f["codigo_postal"],
            "email_facturama": f["email"], "tipo_persona": f["tipo_persona"], "id_facturama": f["cliente_id"],
            "rfc_previo": ", ".join(sorted(rfcs_previos)), "aplicado": aplicado}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--facturama", required=True, help="catálogo de clientes exportado de Facturama")
    ap.add_argument("--salida", required=True, help="carpeta de salida de extraer.py")
    a = ap.parse_args()

    registros = leer_facturama(a.facturama)
    indice = IndiceFacturama(registros)
    cli = pd.read_csv(os.path.join(a.salida, "clientes.csv"), dtype=str).fillna("")
    ubi = pd.read_csv(os.path.join(a.salida, "ubicaciones_contratos.csv"), dtype=str).fillna("")
    cli = cli.drop(columns=[c for c in COLS_NUEVAS if c in cli])  # permite volver a correr el cruce
    nombres, rfc_cli, mails = variantes_por_cliente(ubi)

    res = []
    for _, c in cli.iterrows():
        cid = c["id_cliente"]
        previos = rfc_cli[cid] | ({c["rfc"]} if c["rfc"] else set())
        hit, cands = indice.emparejar(nombres[cid] | {c["cliente"]}, previos,
                                      mails[cid] | correos_externos(c["correos"]))
        if hit:
            i, metodo, conf, nota = hit
            res.append(fila(c, indice.reg[i], conf, metodo + (f" {nota}" if nota else ""), previos, "SÍ"))
        for i, motivo in dict.fromkeys(cands):
            res.append(fila(c, indice.reg[i], "BAJA", motivo, previos, "NO (candidato)"))

    cruce = pd.DataFrame(res, columns=COLS_CRUCE)
    apl = cruce[cruce["aplicado"] == "SÍ"].set_index("id_cliente")
    distinto = apl[(apl["rfc_previo"] != "") & ~apl.apply(lambda r: r["rfc_facturama"] in r["rfc_previo"], axis=1)]

    # Solo se llena el RFC donde no había; un RFC previo distinto se deja y se reporta.
    cli["rfc_origen"] = cli["rfc"].map(lambda r: "rutas/base" if r else "")
    for cid, r in apl.iterrows():
        m = cli["id_cliente"] == cid
        if not cli.loc[m, "rfc"].iloc[0]:
            cli.loc[m, "rfc"] = r["rfc_facturama"]
            cli.loc[m, "rfc_origen"] = f"Facturama ({r['confianza']})"
        if not cli.loc[m, "razon_social"].iloc[0]:
            cli.loc[m, "razon_social"] = r["razon_social_facturama"]
    for col, src in [("cp_fiscal", "cp_fiscal"), ("email_facturacion", "email_facturama"),
                     ("tipo_persona", "tipo_persona"), ("id_facturama", "id_facturama"),
                     ("match_facturama", "confianza")]:
        cli[col] = cli["id_cliente"].map(apl[src]).fillna("")
    cols = [c for c in cli.columns if c not in COLS_NUEVAS]
    pos = cols.index("rfc") + 1
    cli = cli[cols[:pos] + COLS_NUEVAS + cols[pos:]]

    act = cli["estatus"].str.startswith("ACTIVO")
    fact = act & (cli["tipo_documento"] == "FACTURA")
    con_rfc = cli["rfc"] != ""
    resumen = pd.DataFrame([
        ("Clientes en base maestra", len(cli)),
        ("Clientes en catálogo Facturama", len(indice.reg)),
        ("Clientes con RFC (antes del cruce)", int((cli["rfc_origen"] == "rutas/base").sum())),
        ("Clientes con RFC (después del cruce)", int(con_rfc.sum())),
        ("  · por RFC/nombre/correo (ALTA)", int((cli["match_facturama"] == "ALTA").sum())),
        ("  · por dominio/similitud (MEDIA)", int((cli["match_facturama"] == "MEDIA").sum())),
        ("Activos con RFC", f"{int((act & con_rfc).sum())} de {int(act.sum())}"),
        ("Activos que facturan con RFC", f"{int((fact & con_rfc).sum())} de {int(fact.sum())}"),
        ("Activos que facturan SIN RFC (capturar)", int((fact & ~con_rfc).sum())),
        ("Candidatos dudosos (no aplicados)", int((cruce["aplicado"] != "SÍ").sum())),
        ("RFC previo distinto al de Facturama (revisar)", len(distinto)),
    ], columns=["indicador", "valor"])
    pendientes = cli[act & ~con_rfc][["id_cliente", "cliente", "estatus", "tipo_documento", "plazas", "correos",
                                      "contacto_oficina"]]
    cruce = cruce.sort_values(["aplicado", "confianza", "id_cliente"], ascending=[False, True, True])

    cruce.to_csv(os.path.join(a.salida, "cruce_facturama.csv"), index=False)
    cli.to_csv(os.path.join(a.salida, "clientes.csv"), index=False)
    libro = os.path.join(a.salida, "BASE_MAESTRA_CLIENTES_GP.xlsx")
    xl = pd.ExcelFile(libro)
    previas = {h: xl.parse(h, dtype=str) for h in xl.sheet_names}
    with pd.ExcelWriter(libro, engine="openpyxl") as w:
        previas["RESUMEN"].to_excel(w, sheet_name="RESUMEN", index=False)
        resumen.to_excel(w, sheet_name="RESUMEN_RFC", index=False)
        cli.drop(columns=["clave_cliente"], errors="ignore").to_excel(w, sheet_name="CLIENTES", index=False)
        for h in ("UBICACIONES_CONTRATOS", "REVISION"):
            previas[h].to_excel(w, sheet_name=h, index=False)
        cruce.to_excel(w, sheet_name="CRUCE_FACTURAMA", index=False)
        pendientes.to_excel(w, sheet_name="RFC_PENDIENTES", index=False)
        previas["FUENTES"].to_excel(w, sheet_name="FUENTES", index=False)
    dar_formato(libro)
    print(resumen.to_string(index=False))


if __name__ == "__main__":
    main()
