"""Reglas para emparejar un cliente de la base maestra con un cliente de Facturama.

Puro Python (sin pandas) para poder probarlo. De más a menos confiable; solo ALTA y
MEDIA se aplican, BAJA queda como candidato para decisión humana:

  ALTA  rfc        el RFC que ya tenía la base existe en Facturama
  ALTA  nombre     nombre normalizado idéntico (cliente, texto entre paréntesis o datos fiscales)
  ALTA  correo     un correo del cliente pertenece a un único RFC en Facturama y el nombre se parece
  MEDIA dominio    dominio corporativo compartido con un único RFC y el nombre se parece
  MEDIA similitud  nombre con similitud >= 0.92 y sin empate entre RFC distintos
  BAJA  -          todo lo demás que se parezca (correo/dominio con nombre distinto, 0.80-0.92, empates)

Un correo compartido entre empresas distintas (p. ej. el de un contador) no basta:
por eso correo y dominio exigen además que el nombre se parezca (>= 0.5).
"""
import difflib
from collections import defaultdict

from normaliza import clave_fiscal, correos

DOMINIOS_GENERICOS = {"gmail.com", "hotmail.com", "outlook.com", "yahoo.com", "yahoo.com.mx", "live.com",
                      "live.com.mx", "icloud.com", "prodigy.net.mx", "hotmail.es", "outlook.es", "msn.com"}
DOMINIO_PROPIO = "gportatil.com"
UMBRAL_PARECIDO = 0.5
UMBRAL_SIMILITUD_MEDIA = 0.92
UMBRAL_SIMILITUD_CANDIDATO = 0.80


def correos_externos(texto):
    return {m for m in correos(texto) if not m.endswith("@" + DOMINIO_PROPIO)}


class IndiceFacturama:
    """Índices por RFC, nombre normalizado, correo y dominio sobre el catálogo de Facturama.

    `registros`: lista de dicts con al menos rfc, razon_social, email, emails_alternos.
    """

    def __init__(self, registros):
        self.reg = [r for r in registros if (r.get("rfc") or "").strip()]
        self.k = [clave_fiscal(r.get("razon_social", "")) for r in self.reg]
        self.por_rfc, self.por_k = {}, defaultdict(set)
        self.por_mail, self.por_dom = defaultdict(set), defaultdict(set)
        for i, r in enumerate(self.reg):
            self.por_rfc[r["rfc"].strip().upper()] = i
            self.por_k[self.k[i]].add(i)
            for m in correos_externos(f"{r.get('email', '')} {r.get('emails_alternos', '')}"):
                self.por_mail[m].add(i)
                dom = m.split("@")[1]
                if dom not in DOMINIOS_GENERICOS:
                    self.por_dom[dom].add(i)
        self.claves = list(self.por_k)

    def _rfcs(self, ids):
        return {self.reg[i]["rfc"] for i in ids}

    def parecido(self, ks, i):
        """Máximo entre Jaccard de palabras y similitud de caracteres."""
        kf = self.k[i]
        tf = set(kf.split())
        best = 0.0
        for k in ks:
            t = set(k.split())
            jac = len(t & tf) / max(1, len(t | tf))
            best = max(best, jac, difflib.SequenceMatcher(None, k, kf).ratio())
        return best

    def _por_contacto(self, ids, ks, etiqueta, confianza):
        """Correo o dominio: único RFC y nombre parecido -> aplicar; si no, candidatos."""
        if not ids:
            return None, []
        unico = next(iter(ids))
        if len(self._rfcs(ids)) == 1 and self.parecido(ks, unico) >= UMBRAL_PARECIDO:
            return (unico, etiqueta, confianza, ""), []
        if len(ids) == 1:
            return None, [(unico, f"{etiqueta} (nombre distinto, parecido {self.parecido(ks, unico):.2f})")]
        return None, [(i, f"{etiqueta} (varios RFC)") for i in ids]

    def emparejar(self, nombres, rfcs_previos=(), mails=()):
        """Devuelve (acierto, candidatos).

        acierto: (indice, metodo, confianza, nota) o None
        candidatos: lista de (indice, motivo) para revisión humana
        """
        ks = {clave_fiscal(n) for n in nombres} - {""}
        mails = {m.lower() for m in mails if not m.lower().endswith("@" + DOMINIO_PROPIO)}
        cands = []

        for r in rfcs_previos:
            if r.strip().upper() in self.por_rfc:
                return (self.por_rfc[r.strip().upper()], "rfc", "ALTA", ""), cands

        ids = set().union(*(self.por_k.get(k, set()) for k in ks)) if ks else set()
        if len(self._rfcs(ids)) == 1:
            return (next(iter(ids)), "nombre", "ALTA", ""), cands
        cands += [(i, "nombre (varios RFC)") for i in ids]

        ids = set().union(*(self.por_mail.get(m, set()) for m in mails)) if mails else set()
        hit, c = self._por_contacto(ids, ks, "correo", "ALTA")
        cands += c
        if hit:
            return hit, cands

        doms = {m.split("@")[1] for m in mails} - DOMINIOS_GENERICOS
        ids = set().union(*(self.por_dom.get(d, set()) for d in doms)) if doms else set()
        hit, c = self._por_contacto(ids, ks, "dominio", "MEDIA")
        cands += c
        if hit:
            return hit, cands

        scores = {}
        for k in ks:
            for kf in difflib.get_close_matches(k, self.claves, n=5, cutoff=UMBRAL_SIMILITUD_CANDIDATO):
                r = difflib.SequenceMatcher(None, k, kf).ratio()
                for i in self.por_k[kf]:
                    scores[i] = max(scores.get(i, 0), r)
        if scores:
            best = max(scores.values())
            top = [i for i, v in scores.items() if v == best]
            if best >= UMBRAL_SIMILITUD_MEDIA and len(self._rfcs(top)) == 1:
                return (top[0], "similitud", "MEDIA", f"{best:.2f}"), cands
            cands += [(i, f"similitud {v:.2f}") for i, v in sorted(scores.items(), key=lambda x: -x[1])[:3]]
        return None, cands
