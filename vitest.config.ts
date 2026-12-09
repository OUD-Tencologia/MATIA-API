import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    globals: true, // Permite usar describe/it sem importar em cada arquivo
    environment: 'node', // Define o ambiente como Node.js
    // Spec 005: segredos fixos dos testes (o AuthService não tem mais valor padrão; vence o .env local)
    env: { JWT_SECRET: 'test-secret-key', JWT_REFRESH_SECRET: 'test-refresh-secret-key' },
    coverage: {
      provider: 'v8', // Usa c8 para relatório de cobertura
      enabled: true,
      include: ['src/**/*.ts'],
      exclude: ['node_modules', 'dist', '**/*.d.ts', 'tests', 'scripts', 'migrations'],
    },
  },
})
