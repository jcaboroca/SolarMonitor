import { inicioDiaMadrid } from "./coste-energia.js";
import { leerMercado, leerPvpc, urlMercadoFechas } from "./mercado-datos.js";

export const diaMadrid = new Intl.DateTimeFormat("sv-SE", { timeZone:"Europe/Madrid", year:"numeric",month:"2-digit",day:"2-digit" });

export function diasMadrid(desde, hasta) {
  if (!Number.isFinite(+desde) || !Number.isFinite(+hasta) || +hasta <= +desde) return [];
  const primer = Date.parse(`${diaMadrid.format(desde)}T00:00:00Z`);
  const ultimo = Date.parse(`${diaMadrid.format(new Date(+hasta - 1))}T00:00:00Z`);
  if (ultimo - primer > 366 * 86400000) throw new RangeError("Selecciona un intervalo de hasta un año.");
  const dias = [];
  for (let t = primer; t <= ultimo; t += 86400000) dias.push(new Date(t).toISOString().slice(0,10));
  return dias;
}

export function mercadoFicticio(desde, hasta) {
  const precios = new Map();
  for (let t=+desde,i=0;t<+hasta;t+=3600000,i++) precios.set(t, [.07,.085,.116,.147,.21,.122,.109][i%7]);
  return precios;
}

// Envía a REE exclusivamente fechas, nunca registros de consumo.
export function crearLectorMercado(pedir = globalThis.fetch, { regulado = false } = {}) {
  const cache = new Map();
  const enCurso = new Map();
  const limpiarCache = () => {
    while (cache.size > 400) cache.delete(cache.keys().next().value);
  };
  return async (desde, hasta) => {
    const dias = diasMadrid(desde,hasta);
    const pendientes = dias.filter((d) => !cache.has(d) && !enCurso.has(d));
    const grupos = [];
    // Nunca se consulta más de una semana en una petición.
    for (const d of pendientes) {
      const actual = grupos.at(-1), ultimo = actual?.at(-1);
      const anterior = ultimo && Date.parse(ultimo) + 86400000 === Date.parse(d);
      if (anterior && actual.length < 7) actual.push(d); else grupos.push([d]);
    }
    const lanzar = async (grupo) => {
      try {
        const r = await pedir(urlMercadoFechas(grupo[0], grupo.at(-1)), {signal:AbortSignal.timeout(9000)});
        if (!r.ok) return;
        const datos = await r.json();
        const disponibles = regulado ? leerPvpc(datos) : leerMercado(datos, {completo:true});
        const data = new Map(grupo.map((d) => [d,new Map()]));
        for (const [t,n] of disponibles) data.get(diaMadrid.format(new Date(t)))?.set(t,n);
        // Guarda solo días completamente publicados. Los incompletos también sirven
        // para valorar compras observadas, pero se vuelven a consultar la próxima vez.
        return data;
      } catch {
        return null;
      } finally {
        limpiarCache();
      }
    };
    // Como máximo tres consultas por tanda. Se comparte el lote si el usuario cambia de vista.
    let espera = Promise.resolve();
    for(let i=0;i<grupos.length;i+=3) {
      const lote = grupos.slice(i,i+3);
      const trabajos = lote.map((grupo) => {
        const p = espera.then(() => lanzar(grupo));
        for (const d of grupo) enCurso.set(d, p.then((m) => {
          const dato = m?.get(d) ?? new Map();
          const siguiente = new Date(Date.parse(d)+86400000).toISOString().slice(0,10);
          const esperado = (+inicioDiaMadrid(siguiente) - +inicioDiaMadrid(d)) / 3600000;
          if (dato.size === esperado) cache.set(d,dato);
          enCurso.delete(d);
          return dato;
        }));
        return p;
      });
      espera = Promise.all(trabajos);
    }
    const lecturas = await Promise.all(dias.map((dia) => cache.get(dia) ?? enCurso.get(dia) ?? new Map()));
    return new Map(lecturas.flatMap((m) => [...m]).filter(([t]) => t >= +desde && t < +hasta));
  };
}
