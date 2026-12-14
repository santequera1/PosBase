import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import "./index.css";

// Si una pantalla no carga porque el sistema se actualizó mientras estaba abierto, se recarga sola
// (una vez por minuto como máximo, para no quedar recargando en bucle si el problema es otro).
window.addEventListener("vite:preloadError", (event) => {
  const last = Number(sessionStorage.getItem("recargaPorVersion") || 0);
  if (Date.now() - last < 60_000) return;
  sessionStorage.setItem("recargaPorVersion", String(Date.now()));
  event.preventDefault();
  window.location.reload();
});

createRoot(document.getElementById("root")!).render(<App />);
