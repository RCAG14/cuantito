const path = require("node:path");

const FRENTE = path.join(__dirname, "../app/img/ej-reloj-1.jpg");
const ETIQUETA = path.join(__dirname, "../app/img/ej-reloj-2.jpg");
const GALERIA = '[data-guia="galeria"]';

async function cargarDosFotos(guia, capturar = async () => {}) {
  const guardar = () => guia.getByRole("button", { name: "Usar esta foto" }).click();
  await guia.getByRole("heading", { name: "Fotografía el frente" }).waitFor();
  await capturar("01-frente");
  await guia.locator(GALERIA).setInputFiles(FRENTE);
  await guia.getByRole("heading", { name: "Revisa la foto" }).waitFor();
  await capturar("02-revision");
  await guardar();
  await guia.getByRole("heading", { name: "Dale la vuelta" }).waitFor();
  await capturar("03-giro");
  await guia.getByRole("button", { name: "Continuar" }).click();
  await guia.getByRole("heading", { name: "Fotografía la etiqueta" }).waitFor();
  await capturar("04-etiqueta");
  await guia.locator(GALERIA).setInputFiles(ETIQUETA);
  await guardar();
  await guia.getByRole("heading", { name: "Confirma las dos fotos" }).waitFor();
  await capturar("05-confirmacion");
}

module.exports = { cargarDosFotos, FRENTE, ETIQUETA, GALERIA };
