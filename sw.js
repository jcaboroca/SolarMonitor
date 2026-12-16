// Los ficheros del programa se piden a la red primero para que una versión nueva
// entre sin trucos; las librerías de vendor van desde memoria porque no cambian.

const CACHE = "solar-monitor-v61";
const BASE = [
  "./",
  "./index.html",
  "./styles.css",
  "./redesign.css",
  "./js/cotejo-vista.js",
  "./js/coste-energia.js",
  "./js/contrato-energia.js",
  "./js/costes-vista.js",
  "./js/precios-historicos.js",
  "./js/demo.js",
  "./manifest.webmanifest",
  "./js/app.js",
  "./js/flujos.js",
  "./js/pdf-worker.js",
  "./js/ahora.js",
  "./js/informe.js",
  "./js/mercado-datos.js",
  "./js/asesor/tarifa.js",
  "./js/asesor/habitos.js",
  "./js/asesor/prevision.js",
  "./js/asesor/simulador.js",
  "./js/asesor/motor.js",
  "./js/asesor/aparatos.js",
  "./js/asesor/mercado.js",
  "./js/datos.js",
  "./js/xlsx.js",
  "./js/factura.js",
  "./js/factura-real.js",
  "./js/graficas.js",
  "./js/historico.js",
  "./js/nube.js",
  "./js/datadis.js",
  "./js/iconos.js",
  "./js/arco.js",
  "./js/relato.js",
  "./js/relato-vista.js",
  "./js/lectura.js",
  "./js/anual.js",
  "./vendor/pdf.min.js",
  "./vendor/pdf.worker.min.js",
  "./vendor/fuentes/IBM%20Plex%20Sans%20Var-Roman-Latin1.woff2",
  "./vendor/fuentes/IBM%20Plex%20Sans%20Var-Roman-Pi.woff2",
  "./vendor/fuentes/IBM%20Plex%20Mono%20Var-Roman-Latin1.woff2",
  "./vendor/fuentes/IBM%20Plex%20Mono%20Var-Roman-Pi.woff2",
  "./assets/icono.svg",
  "./assets/icono-maskable.svg",
  "./assets/icono-180.png",
];

self.addEventListener("install", (evento) => {
  evento.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(BASE.map((u) => new Request(u, { cache: "reload" }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (evento) => {
  evento.waitUntil(
    caches
      .keys()
      .then((claves) => Promise.all(claves.filter((c) => /^solar-monitor-v\d+$/.test(c) && c !== CACHE).map((c) => caches.delete(c))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (evento) => {
  const peticion = evento.request;
  if (peticion.method !== "GET") return;
  const url = new URL(peticion.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.includes("/vendor/")) {
    evento.respondWith(caches.match(peticion).then((guardada) => guardada || fetch(peticion)));
    return;
  }

  evento.respondWith(
    fetch(new Request(peticion.url, { cache: "no-store", credentials: "same-origin" }))
      .then((respuesta) => {
        if (respuesta.ok) {
          const copia = respuesta.clone();
          caches.open(CACHE).then((cache) => cache.put(peticion, copia));
        }
        return respuesta;
      })
      .catch(() => caches.match(peticion).then((guardada) => guardada || caches.match("./index.html")))
  );
});

// Notificaciones push del informe diario. El contenido es siempre generico y solo se usa la
// fecha del payload (validada); nunca se abre una URL que venga en el mensaje.
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

self.addEventListener("push", (evento) => {
  let datos = null;
  try {
    datos = evento.data ? evento.data.json() : null;
  } catch {
    datos = null;
  }
  const fecha = datos && datos.tipo === "informe" && typeof datos.fecha === "string" && FECHA.test(datos.fecha) ? datos.fecha : null;
  const prueba = datos && datos.tipo === "prueba";
  // iOS exige mostrar siempre una notificacion: si el mensaje no es valido, se muestra la generica.
  evento.waitUntil(
    self.registration.showNotification("Solar Monitor", {
      body: prueba ? "Notificación de prueba" : "Tu informe solar está disponible",
      tag: fecha ? `informe-${fecha}` : prueba ? "prueba" : "informe",
      data: fecha ? { fecha } : {},
      icon: "./assets/icono-180.png",
    })
  );
});

self.addEventListener("notificationclick", (evento) => {
  evento.notification.close();
  const fecha = evento.notification.data && typeof evento.notification.data.fecha === "string" && FECHA.test(evento.notification.data.fecha) ? evento.notification.data.fecha : null;
  const ambito = self.registration.scope;
  const destino = fecha ? `${ambito}#informe=${fecha}` : ambito;
  evento.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((abiertas) => {
      const propia = abiertas.find((c) => c.url.startsWith(ambito));
      if (!propia) return self.clients.openWindow(destino);
      if (fecha) propia.postMessage({ tipo: "abrir-informe", fecha });
      return propia.focus();
    })
  );
});
