import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    open: true,
    // Send /api requests to the backend
    proxy: {
      "/api": { target: "http://localhost:5001", changeOrigin: true },
    },
  },
});
