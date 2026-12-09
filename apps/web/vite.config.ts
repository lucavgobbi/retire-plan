import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  base: "/retire-plan/",
  plugins: [react()],
  test: {
    environment: "jsdom",
    // theme.test.tsx reads theme.css as text (?raw); vitest otherwise blanks every CSS module.
    css: { include: [/theme\.css/] },
    include: ["src/**/*.test.{ts,tsx}"],
    setupFiles: ["./src/testSetup.ts"],
  },
});
