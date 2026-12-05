import { cotejarFactura } from "./factura.js";

export const CAMPOS = [
  ["total", "compra total"], ["P1", "punta"], ["P2", "llano"],
  ["P3", "valle"], ["excedentes", "vertido"],
];
const fmt = new Intl.NumberFormat("es-ES", { maximumFractionDigits: 2 });
const kwh = (n) => `${fmt.format(n)} kWh`;
const delta = (n) => `${n > 0 ? "+" : ""}${kwh(n)}`;

export function resumenCotejo(factura, facturado, serie, curva, festivos) {
  const cotejo = cotejarFactura(factura, serie, curva, festivos);
  const c = cotejo.contador;
  const s = cotejo.solarman;
  const cs = cotejo.coberturaSolarman;
  const lista = CAMPOS.filter(([clave]) => Number.isFinite(facturado[clave]));
  let cobro;
  if (!factura) cobro = ["regular", "Carga un PDF o introduce sus cifras a mano."];
  else if (!cotejo.periodoConocido) cobro = ["regular", "Faltan las fechas exactas de la factura. Revísalas antes de comparar."];
  else if (!lista.length) cobro = ["regular", "No se han detectado los kWh de la factura. Puedes introducirlos a mano."];
  else if (!c?.cobertura?.completa) cobro = ["regular", c?.horas
    ? `Datadis cubre ${fmt.format(c.cobertura.horas)} de ${fmt.format(c.cobertura.esperadas)} horas. Aún no se pueden verificar los kWh.`
    : "Faltan las lecturas de Datadis para estas fechas. El inversor por sí solo no valida la factura."];
  else if (c.estimadas) cobro = ["regular", `Datadis tiene ${c.estimadas} horas estimadas. El cotejo queda pendiente de lecturas reales.`];
  else {
    const diferencias = lista.filter(([clave]) => Math.abs(facturado[clave] - c[clave === "excedentes" ? "vertido" : clave]) > 0.011);
    const faltan = CAMPOS.filter(([clave]) => !Number.isFinite(facturado[clave])).map(([, etiqueta]) => etiqueta);
    const nota = faltan.length ? ` Sin verificar: ${faltan.join(", ")}.` : "";
    cobro = diferencias.length
      ? ["regular", `Hay diferencias en ${diferencias.map(([, etiqueta]) => etiqueta).join(", ")}. Revisa las cifras y los redondeos del PDF.${nota}`]
      : ["bien", `Coinciden los kWh de ${lista.map(([, etiqueta]) => etiqueta).join(", ")} con Datadis.${nota}`];
  }
  let instalacion;
  if (!cotejo.periodoConocido) instalacion = ["regular", "Elige un periodo de factura para comparar las dos mediciones de red."];
  else if (!s || !cs?.completa || !c?.cobertura?.completa || c.estimadas) instalacion = ["regular",
    `Sin comparación completa. SolarMAN: ${cs?.horas ? `${fmt.format(cs.porcentaje)} % del periodo` : "sin datos"} · Datadis: ${c?.horas ? `${fmt.format(c.cobertura.porcentaje)} %${c.estimadas ? ", con estimaciones" : ""}` : "sin datos"}.`];
  else instalacion = ["informativo", `SolarMAN frente al contador: ${delta(s.total - c.total)} en compra y ${delta(s.excedentes - c.vertido)} en vertido. Miden en puntos distintos.`];
  return { cotejo, cobro, instalacion };
}
