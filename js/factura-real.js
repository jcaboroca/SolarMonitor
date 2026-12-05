import { periodoFactura } from "./factura.js";

const TRAMOS = ["P1","P2","P3"];
const valido = Number.isFinite;
const cifra = (n) => valido(n) ? n : null;
const redondear = (n) => Math.round(n*100)/100;

export function importesFacturaPdf(f) {
  if (f?.comercializadora !== "Octopus" || f.periodoEditado || !periodoFactura(f)) return null;
  // Estos valores salen de las líneas del PDF, nunca del modelo ni de multiplicar
  // por un precio unitario impreso, que puede estar redondeado.
  const snapshot = f.importesPdf;
  const importesTramo = Object.fromEntries(TRAMOS.map((k) => [
    k,
    cifra(snapshot?.importesTramo?.[k] ?? f.importeEnergia?.[k])
  ]));
  if (!TRAMOS.every((k)=>valido(importesTramo[k]))) return null;
  const desdePdf = snapshot?.desde ?? new Date(f.desde).toISOString();
  const hastaPdf = snapshot?.hasta ?? new Date(f.hasta).toISOString();
  if (+new Date(desdePdf) !== +new Date(f.desde) || +new Date(hastaPdf) !== +new Date(f.hasta)) return null;
  const fuente = snapshot ?? f;
  const total = cifra(snapshot ? snapshot.total : f.totalAPagar ?? (!f.restaurada ? f.total : f.importe));
  const preciosTramo = Object.fromEntries(TRAMOS.map((k)=>[k,cifra(snapshot?.preciosTramo?.[k] ?? f.precio?.[k])]));
  return {
    desde:desdePdf, hasta:hastaPdf, importesTramo, preciosTramo, total,
    compra: redondear(TRAMOS.reduce((a,k)=>a+importesTramo[k],0)),
    abono: cifra(snapshot ? snapshot.abono : f.importeExcedentes),
    neta:cifra(snapshot ? snapshot.neta : f.energiaNeta),
    kwh:cifra(fuente.kwh ?? (!f.restaurada ? f.consumoTotal : null)),
    precioExcedentes:cifra(fuente.precioExcedentes),
  };
}

// Conversión explícita del calendario del PDF (la app guarda sus fechas como ISO local).
const clave = (d) => [d.getFullYear(), d.getMonth()+1, d.getDate()].map((x,i)=>i===0?String(x):String(x).padStart(2,"0")).join("-");
export function facturaDelMes(activas, mes) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) return null;
  const [a,m] = mes.split("-").map(Number);
  const primer = clave(new Date(a,m-1,1));
  const siguiente = clave(new Date(a,m,1));
  for (const f of activas || []) {
    const p = periodoFactura(f);
    if (!p || clave(p.desde)!==primer || clave(p.hasta)!==siguiente) continue;
    const resumen=importesFacturaPdf(f);
    if (resumen) return resumen;
  }
  return null;
}
