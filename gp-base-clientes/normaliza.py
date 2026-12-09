"""Funciones de normalización compartidas por extraer.py y cruce_facturama.py.

Sin dependencias externas (solo la biblioteca estándar) para que las pruebas
corran en el CI del repo, que no instala pandas ni openpyxl.
"""
import datetime as dt
import re
import unicodedata

RX_RFC = re.compile(r"\b([A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3})\b")
RX_MAIL = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
RX_COORD = re.compile(r"(-?\d{1,3}\.\d{3,})")

MESES = {"ENE": 1, "FEB": 2, "MAR": 3, "ABR": 4, "MAY": 5, "JUN": 6, "JUL": 7, "AGO": 8,
         "SEP": 9, "SEPT": 9, "OCT": 10, "NOV": 11, "DIC": 12}

# Sufijos societarios que se ignoran al comparar nombres.
SUFIJOS = (r"\b(S\s*A\s*P\s*I|S\s*A\s*B|S\s*A|S\s*DE\s*R\s*L|S\s*R\s*L|S\s*C|DE\s*C\s*V|C\s*V"
           r"|S\s*DE\s*RL\s*DE\s*CV)\b")
SUFIJOS_FISCAL = (r"\b(S\s*A\s*P\s*I|S\s*A\s*B|S\s*A|S\s*DE\s*R\s*L|S\s*R\s*L|S\s*C|DE\s*C\s*V|C\s*V"
                  r"|DE\s*RL|DE\s*R\s*L|SOCIEDAD ANONIMA|PROMOTORA DE INVERSION|DE CAPITAL VARIABLE"
                  r"|SAPI|SAB|SA|CV|RL)\b")


def s(v):
    """Valor de celda a texto limpio (enteros sin .0, fechas ISO, espacios colapsados)."""
    if v is None:
        return ""
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    if isinstance(v, (dt.datetime, dt.date)):
        return v.strftime("%Y-%m-%d")
    return re.sub(r"\s+", " ", str(v).replace("\xa0", " ")).strip()


def sin_acentos(t):
    return "".join(c for c in unicodedata.normalize("NFD", t) if unicodedata.category(c) != "Mn")


def hnorm(h):
    """Encabezado de columna normalizado: mayúsculas, sin acentos ni signos."""
    return re.sub(r"[^A-Z0-9/ ]", "", sin_acentos(s(h).upper())).strip()


def fecha(t):
    """Normaliza una fecha capturada a mano a AAAA-MM-DD; '' si no es interpretable."""
    t = (t or "").strip()
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", t):
        return t
    m = re.fullmatch(r"(\d{1,2})/(\d{1,2})/(\d{4})", t)  # m/d/aaaa (export de Sheets)
    if m:
        mm, dd, yy = map(int, m.groups())
        if mm > 12:
            mm, dd = dd, mm
        if 2000 <= yy <= 2030:
            try:
                return dt.date(yy, mm, dd).isoformat()
            except ValueError:
                return ""
    m = re.fullmatch(r"(\d{1,2})[-/ ]([A-Za-z]{3,4})\.?[-/ ]?(\d{2,4})?", sin_acentos(t))
    if m and m.group(2).upper() in MESES and m.group(3):
        yy = int(m.group(3))
        yy += 2000 if yy < 100 else 0
        try:
            return dt.date(yy, MESES[m.group(2).upper()], int(m.group(1))).isoformat()
        except ValueError:
            return ""
    return ""


def coords(a, b=""):
    """(lat, lng) desde texto libre; la longitud de MX se fuerza a negativa."""
    nums = [float(x) for x in RX_COORD.findall(f"{a} {b}")]
    lat = next((n for n in nums if 14 < abs(n) < 33), None)
    lng = next((n for n in nums if 86 < abs(n) < 118), None)
    if lng is not None and lng > 0:
        lng = -lng
    return lat, lng


def clave(nombre):
    """Clave para agrupar renglones del mismo cliente en la base maestra."""
    t = sin_acentos(str(nombre or "").upper())
    t = re.sub(r"\((CREDITO|CONTADO)\)", " ", t)
    t = re.sub(r"[.,]", " ", t)
    t = re.sub(SUFIJOS, " ", t)
    t = re.sub(r"[^A-Z0-9&]+", " ", t)
    return re.sub(r"\s+", " ", t).strip()


def clave_fiscal(nombre):
    """Clave más agresiva para cruzar contra razones sociales (Facturama)."""
    t = sin_acentos(str(nombre or "").upper())
    t = re.sub(r"\((NUEVO|NUEVA|CREDITO|CONTADO)\)", " ", t)
    t = re.sub(r"^(ARQ|ING|LIC|C P)\.?\s+", " ", t)
    t = re.sub(r"[.,]", " ", t)
    t = re.sub(SUFIJOS_FISCAL, " ", t)
    t = re.sub(r"\bDE\s*$", " ", re.sub(r"[^A-Z0-9&]+", " ", t))
    return re.sub(r"\s+", " ", t).strip()


def rfcs(texto):
    return RX_RFC.findall(sin_acentos(str(texto or "").upper()))


def correos(texto):
    return [m.lower() for m in RX_MAIL.findall(str(texto or ""))]


def cond_pago(*txt):
    t = sin_acentos(" ".join(txt).upper())
    if "CREDITO" in t:
        return "CRÉDITO"
    if "CONTADO" in t:
        return "CONTADO"
    return ""


def tipo_doc(*txt):
    t = sin_acentos(" ".join(txt).upper())
    if "FACTURA" in t:
        return "FACTURA"
    if "REMISION" in t:
        return "REMISIÓN"
    return ""


def dar_formato(path, congelar=("CLIENTES", "UBICACIONES_CONTRATOS", "CRUCE_FACTURAMA", "RFC_PENDIENTES")):
    """Encabezados con color, filtros, paneles congelados y anchos de columna."""
    import openpyxl
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.utils import get_column_letter

    wb = openpyxl.load_workbook(path)
    relleno = PatternFill("solid", fgColor="1F4E78")
    for ws in wb.worksheets:
        for c in ws[1]:
            c.font = Font(bold=True, color="FFFFFF")
            c.fill = relleno
            c.alignment = Alignment(wrap_text=True, vertical="center")
        ws.freeze_panes = "C2" if ws.title in congelar else "A2"
        ws.auto_filter.ref = ws.dimensions
        for i, col in enumerate(ws.iter_cols(min_row=1, max_row=min(ws.max_row, 200)), 1):
            ancho = max(len(str(c.value or "")) for c in col) + 2
            ws.column_dimensions[get_column_letter(i)].width = min(max(10, ancho), 45)
    wb.save(path)
