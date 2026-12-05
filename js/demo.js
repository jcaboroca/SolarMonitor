import { coberturaPeriodo, resumenPorDia, resumirContador, claveDia } from "./datos.js";
import { crearHabitos } from "./asesor/habitos.js";
import { crearTarifa } from "./asesor/tarifa.js";
import { construirHorizonte } from "./asesor/motor.js";

const H = 3600000;
const solarHora = (h) => Math.max(0, Math.sin(Math.PI * (h - 8) / 10));
export const MODO_DEMO = typeof location !== "undefined" && new URLSearchParams(location.search).get("demo") === "1";

export function datosEjemplo() {
  const comienzo = new Date(2026, 10, 1);
  const fin = new Date(2026, 11, 6);
  const facturaDesde = new Date(2026, 10, 20);
  const facturaHasta = new Date(2026, 11, 5);
  const curva = [], registros = [];
  for (let t = +comienzo; t < +fin; t += H) {
    const instante = new Date(t);
    const h = instante.getHours(), d = instante.getDate();
    const luz = solarHora(h);
    const consumo = 0.29 + (h >= 18 && h <= 22 ? 0.37 : 0) + (h === 12 ? 0.8 : 0) + (d % 5) * 0.022;
    const produccion = luz * (1.3 + (d % 7) * 0.28);
    const autoconsumo = Math.min(consumo, produccion + (h >= 18 && h <= 21 ? 0.32 : 0));
    const redCasa = Math.max(0, consumo - autoconsumo);
    const importada = redCasa + (h === 3 ? 0.38 : 0);
    const exportada = Math.max(0, produccion - consumo - 0.35);
    const soc = 19 + 58 * (h >= 9 && h < 17 ? (h - 9) / 8 : h >= 17 ? (24-h) / 7 : 0.13);
    registros.push({ instante, horas:1, produccion, consumo, importada, exportada, soc, autoconsumo, redCasa,
      carga: Math.min(Math.max(0, produccion - consumo), 0.35), descarga: Math.max(0, autoconsumo - produccion) });
    curva.push({ instante, consumo:importada + .003, vertido:exportada, real:true });
  }
  const unidadesRol = Object.fromEntries(["consumo","importada","exportada","produccion","autoconsumo","redCasa","carga","descarga"].map((r) => [r,"kWh"]));
  unidadesRol.soc = "%";
  const serie = { registros, unidadesRol, pasoMinutos:60 };
  const comparacion = resumirContador(curva, new Set(), { desde:facturaDesde, hasta:facturaHasta });
  const decimal = (n) => +n.toFixed(2);
  const factura = { desde:facturaDesde, hasta:facturaHasta, comercializadora:"Octopus",
    consumoTotal:decimal(comparacion.total), excedentes:decimal(comparacion.vertido),
    consumo:{P1:decimal(comparacion.P1),P2:decimal(comparacion.P2),P3:decimal(comparacion.P3)},
    precio:{}, importeEnergia:{P1:4.60,P2:2.99,P3:10.30},
    texto:"Factura ficticia de ejemplo. No contiene datos personales." };
  const meses = [10,11].map((mes) => {
    const desde = new Date(2026,mes,1), hasta = new Date(2026,mes+1,1);
    const filtrados = registros.filter((r) => r.instante >= desde && r.instante < hasta);
    const dias = resumenPorDia(filtrados, unidadesRol);
    const sum = (campo) => dias.reduce((n,d) => n + d[campo], 0);
    return { mes:claveDia(desde).slice(0,7), dias:dias.length, cobertura:coberturaPeriodo(filtrados,desde,hasta),
      medido:{ consumo:sum("consumo"), total:sum("importada"), produccion:sum("produccion"), excedentes:sum("exportada") },
      contador:resumirContador(curva,new Set(),{desde,hasta}),
      detalle:dias.map((d) => [d.clave,d.produccion,d.consumo,d.importada,d.exportada]) };
  });
  const facturas = [{ comercializadora:"Octopus", desde:new Date(2026,10,1),hasta:new Date(2026,11,1),
    importeEnergia:{P1:10.20,P2:7.20,P3:19.90},precio:{P1:.351,P2:.272,P3:.224},
    importeExcedentes:-7.92,precioExcedentes:.04,energiaNeta:29.38,totalAPagar:50.54,
    diasFacturados:30,importePotencia:{P1:5.8,P2:1.6},
    otros:{gestion:2.7,bonoSocial:.13,alquiler:.28},tipoImpuesto:5.11,baseImpuesto:36.78,
    impuestoElectricidad:1.88,baseImponible:41.77,tipoIva:21 }];
  return { serie, curva, factura, meses, facturas };
}

export function contextoEjemplo(c) {
  const ahora = new Date(2026, 11, 5, 9, 15);
  const vivo = { instante:new Date(+ahora - 120000), solarW:290, casaW:410, soc:23 };
  const solar = Array.from({length:42},(_,i) => {
    const inicio = new Date(2026, 11, 5, 9+i);
    return { inicio, kwh:solarHora(inicio.getHours()) * 2.8, origen:"prevision", confianza:"media" };
  });
  const horas = Array.from({length:24*12},(_,i) => {
    const inicio = new Date(2026,10,23,i);
    return { inicio, casaKwh:.33 + (inicio.getHours() > 18 ? .31 : 0), solarKwh:solarHora(inicio.getHours()) * 2.2,socFin:38,cobertura:1 };
  });
  const habitos = crearHabitos(horas,{ahora});
  const tarifa = crearTarifa({ energia:{P1:.22,P2:.15,P3:.1},excedentes:.04 });
  return { c, ahora, vivo, fresco:vivo, solar, habitos, calibracion:{confianza:"media"}, socPct:vivo.soc,
    horasPorFuente:{local:horas,archivo:[],worker:[]}, previsionTraida:vivo.instante, slots:construirHorizonte({ahora,vivo,solar,habitos,tarifa}) };
}
