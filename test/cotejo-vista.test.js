process.env.TZ = "Europe/Madrid";
import { test } from "node:test";
import assert from "node:assert/strict";
import { datosEjemplo, contextoEjemplo } from "../js/demo.js";
import { resumenCotejo } from "../js/cotejo-vista.js";
import { decidir, BATERIA_POR_DEFECTO } from "../js/asesor/motor.js";
import { APARATOS_POR_DEFECTO } from "../js/asesor/aparatos.js";

const d = datosEjemplo();
const valores = { ...d.factura.consumo, total:d.factura.consumoTotal, excedentes:d.factura.excedentes };
const resumen = (v, s = null, curva = d.curva, f = d.factura) => resumenCotejo(f,v,s,curva,new Set());
test("coteja dos meses con Datadis aunque no exista SolarMAN", () => {
  const r = resumen(valores);
  assert.equal(r.cotejo.contador.horas, 360);
  assert.equal(r.cobro[0], "bien");
  assert.match(r.instalacion[1], /SolarMAN: sin datos/);
});
test("el contraste del inversor no es el veredicto de la factura", () => {
  const r = resumen(valores,d.serie);
  assert.equal(r.cobro[0], "bien");
  assert.equal(r.instalacion[0], "informativo");
  assert.match(r.instalacion[1], /-1,08 kWh/);
});
test("cobertura incompleta, estimada y discrepancia se diferencian", () => {
  const i = d.curva.findIndex((x) => +x.instante === +d.factura.desde);
  const omitida = d.curva.filter((_, n) => n !== i);
  const estimada = d.curva.map((x,n) => n === i ? {...x, real:false} : x);
  assert.match(resumen(valores,null,omitida).cobro[1], /359 de 360/);
  assert.match(resumen(valores,null,estimada).cobro[1], /1 horas estimadas/);
  assert.match(resumen({...valores,total:0}).cobro[1], /diferencias en compra total/);
});
test("un total correcto por sí solo no confirma tramos ni excedentes", () => {
  assert.match(resumen({total:valores.total}).cobro[1], /Sin verificar: punta, llano, valle, vertido/);
});
test("faltan las fechas o el PDF sin inventar cobertura", () => {
  assert.match(resumen(valores,null,d.curva,{}).cobro[1], /fechas exactas/);
  assert.match(resumen({},null,[],null).cobro[1], /Carga un PDF/);
});
test("el ejemplo ofrece recomendaciones distintas por electrodoméstico", () => {
  const ctx = contextoEjemplo({ bateria:BATERIA_POR_DEFECTO, potenciaContratadaKw:3.1 });
  const evaluar = (id) => decidir({ ...ctx,bateria:BATERIA_POR_DEFECTO,carga:APARATOS_POR_DEFECTO.find((a) => a.id === id) });
  assert.equal(evaluar("lavadora").ahorro,0);
  assert.ok(evaluar("secadora").ahorro > 0.05);
});

test("el aviso del Worker abre exactamente la fecha del informe", async (t) => {
  const { iniciarInforme } = await import("../js/informe.js");
  const items = new Map(), escuchas = new Map();
  const fake = (id) => {
    if (!items.has(id)) items.set(id,{ addEventListener(){}, setAttribute(){}, removeAttribute(){}, querySelectorAll(){return [];} });
    return items.get(id);
  };
  const nav = Object.getOwnPropertyDescriptor(globalThis,"navigator");
  t.after(() => Object.defineProperty(globalThis,"navigator",nav));
  Object.defineProperty(globalThis,"navigator",{configurable:true,value:{userAgent:"QA",serviceWorker:{addEventListener:(e,fn) => escuchas.set(e,fn)}}});
  const globals = { location:{ hash:"#informe=2026-11-07" }, window:{ isSecureContext:true }, matchMedia:() => ({matches:false}) };
  for (const [k,v] of Object.entries(globals)) {
    const before = Object.getOwnPropertyDescriptor(globalThis,k);
    Object.defineProperty(globalThis,k,{configurable:true,value:v});
    t.after(() => before ? Object.defineProperty(globalThis,k,before) : delete globalThis[k]);
  }
  const llamadas = [];
  let yaCargado;
  let controlador;
  const pedirNube = async (ruta) => {
    llamadas.push(ruta);
    const estado = "completo";
    if (ruta === "/informe/config") return Response.json({config:{activo:true},vapid:{disponible:false}});
    if (!ruta.includes("?")) return Response.json({informes:[{fecha:"2026-11-08",estado},{fecha:"2026-11-07",estado}]});
    return Response.json({fecha:ruta.split("=")[1],estado});
  };
  controlador = iniciarInforme({ $:fake,pedirNube,hayNube:() => true,abrirPestana:(ruta) => {
    globals.location.hash = "#" + ruta;
    yaCargado = controlador.cargar();
  }});
  await controlador.cargar();
  assert.ok(llamadas.includes("/informe/ver?fecha=2026-11-07"),llamadas.join(","));
  llamadas.length = 0;
  globals.location.hash = "#ahora";
  escuchas.get("message")({data:{tipo:"abrir-informe",fecha:"2026-11-07"}});
  await yaCargado;
  assert.equal(globals.location.hash,"#informe=2026-11-07");
  assert.ok(llamadas.includes("/informe/ver?fecha=2026-11-07"),llamadas.join(","));
  assert.ok(!llamadas.includes("/informe/ver?fecha=2026-11-08"));
});
