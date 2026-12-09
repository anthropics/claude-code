"""Pruebas de normaliza.py y emparejar.py (sin pandas ni openpyxl; datos inventados)."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from emparejar import IndiceFacturama  # noqa: E402
from normaliza import clave, clave_fiscal, cond_pago, coords, fecha, rfcs, tipo_doc  # noqa: E402


def test_fecha_formatos_mezclados():
    assert fecha("2025-10-08") == "2025-10-08"
    assert fecha("1/13/2020") == "2020-01-13"      # m/d/aaaa del export de Sheets
    assert fecha("13/1/2020") == "2020-01-13"      # d/m/aaaa
    assert fecha("10-oct.-19") == "2019-10-10"
    assert fecha("9-may.-19") == "2019-05-09"
    assert fecha("julio") == ""
    assert fecha("12/5/0206") == ""                # año con error de captura


def test_coords_columna_partida_y_sin_signo():
    assert coords("25.639814", "-100.384712") == (25.639814, -100.384712)
    assert coords("25.713440, -100.168595") == (25.71344, -100.168595)
    assert coords("25.645122°N          100.3842°W") == (25.645122, -100.3842)
    assert coords("") == (None, None)


def test_clave_agrupa_variantes_de_razon_social():
    assert clave("EJEMPLO CONSTRUCTORA, S.A. DE C.V.") == clave("Ejemplo Constructora SA de CV")
    assert clave("GRUPO DEMO (credito)") == "GRUPO DEMO"


def test_clave_fiscal_quita_marcas_operativas():
    assert clave_fiscal("SERVICIOS DEMO SA DE CV (NUEVO)") == "SERVICIOS DEMO"
    assert clave_fiscal("ARQ. JUAN PRUEBA PEREZ") == "JUAN PRUEBA PEREZ"


def test_extraccion_rfc_y_banderas():
    assert rfcs("R.F.C.: XAXX010101AB1 Uso CFDI: G03") == ["XAXX010101AB1"]
    assert rfcs("REMISION SIN DATOS") == []
    assert cond_pago("", "FACTURA", "CRÉDITO") == "CRÉDITO"
    assert tipo_doc("REMISION") == "REMISIÓN"


CATALOGO = [
    {"cliente_id": "F1", "rfc": "DEM010101AA1", "razon_social": "DEMO CONSTRUCCIONES SA DE CV",
     "email": "compras@democonstrucciones.mx", "emails_alternos": ""},
    {"cliente_id": "F2", "rfc": "PRU020202BB2", "razon_social": "PRUEBAS INDUSTRIALES",
     "email": "contador.compartido@gmail.com", "emails_alternos": ""},
    {"cliente_id": "F3", "rfc": "OTR030303CC3", "razon_social": "OTRA EMPRESA DISTINTA",
     "email": "contador.compartido@gmail.com", "emails_alternos": ""},
    {"cliente_id": "F4", "rfc": "SIM040404DD4", "razon_social": "LAREDO DESARROLLOS",
     "email": "", "emails_alternos": ""},
]


def test_empareja_por_rfc_y_por_nombre():
    ix = IndiceFacturama(CATALOGO)
    hit, _ = ix.emparejar({"CUALQUIER NOMBRE"}, rfcs_previos={"DEM010101AA1"})
    assert ix.reg[hit[0]]["cliente_id"] == "F1" and hit[1:3] == ("rfc", "ALTA")
    hit, _ = ix.emparejar({"Demo Construcciones, S.A. de C.V. (NUEVO)"})
    assert ix.reg[hit[0]]["cliente_id"] == "F1" and hit[1] == "nombre"


def test_correo_compartido_no_se_aplica_si_el_nombre_no_se_parece():
    ix = IndiceFacturama(CATALOGO)
    hit, cands = ix.emparejar({"TALLER SIN RELACION"}, mails={"contador.compartido@gmail.com"})
    assert hit is None
    assert {ix.reg[i]["cliente_id"] for i, _ in cands} == {"F2", "F3"}


def test_dominio_corporativo_y_similitud_son_confianza_media():
    ix = IndiceFacturama(CATALOGO)
    hit, _ = ix.emparejar({"DEMO CONSTRUCCION"}, mails={"obra@democonstrucciones.mx"})
    assert ix.reg[hit[0]]["cliente_id"] == "F1" and hit[1:3] == ("dominio", "MEDIA")
    hit, _ = ix.emparejar({"LAREDO DESARROLLO"})
    assert ix.reg[hit[0]]["cliente_id"] == "F4" and hit[1:3] == ("similitud", "MEDIA")


def test_correos_propios_de_gp_se_ignoran():
    ix = IndiceFacturama(CATALOGO + [{"cliente_id": "F5", "rfc": "GPX050505EE5", "razon_social": "X",
                                      "email": "facturacion@gportatil.com", "emails_alternos": ""}])
    hit, cands = ix.emparejar({"NADA QUE VER"}, mails={"facturacion@gportatil.com"})
    assert hit is None and cands == []
